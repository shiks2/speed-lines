import pytest

from railway_seat_finder.browser_client import BrowserClient, RailwayApiError, RateLimitError
from railway_seat_finder.clock import StandDownError
from railway_seat_finder.models import SearchConfig, StationStop
from railway_seat_finder.railway_api import RailwayApiClient
from railway_seat_finder.route_planner import build_candidates
from railway_seat_finder.seat_finder import SeatFinderService


def _make_stops() -> list[StationStop]:
    return [
        StationStop("A", "Stop A", 0, 1, boarding_disabled=False, active=True),
        StationStop("B", "Stop B", 50, 1, boarding_disabled=True, active=True),
        StationStop("C", "Stop C", 100, 1, boarding_disabled=False, active=True),
        StationStop("D", "Stop D", 150, 1, boarding_disabled=True, active=True),
        StationStop("E", "Stop E", 220, 2, boarding_disabled=False, active=True),
    ]


class _StubApi:
    def __init__(self, responses: dict[tuple[str, str], dict], fail_schedule: bool = False):
        self.responses = responses
        self.fail_schedule = fail_schedule
        self.checked: list[tuple[str, str]] = []

    def get_trains(self, src: str, dest: str, date: str, quota: str):
        return [{"trainNumber": "12901", "trainName": "GUJ MAIL", "avlClasses": ["SL"]}]

    def get_schedule(self, train_no: str, date: str, from_stn: str):
        if self.fail_schedule:
            raise RuntimeError("schedule timeout")
        return _make_stops()

    def check_availability(self, train_no: str, date: str, from_stn: str, to_stn: str, travel_class: str, quota: str):
        self.checked.append((from_stn, to_stn))
        resp = self.responses[(from_stn, to_stn)]
        if isinstance(resp, Exception):
            raise resp
        return resp


def test_search_config_validation():
    cfg = SearchConfig(src=" adi ", dest="mj", date="20270214", travel_class="sl", quota="gn")
    assert cfg.src == "ADI" and cfg.dest == "MJ" and cfg.travel_class == "SL" and cfg.quota == "GN"

    with pytest.raises(ValueError):
        SearchConfig(src="", dest="MJ", date="20270214")
    with pytest.raises(ValueError):
        SearchConfig(src="ADI", dest="MJ", date="2027-02-14")
    with pytest.raises(ValueError):
        SearchConfig(src="ADI", dest="MJ", date="20270214", max_prev_stops=-1)
    with pytest.raises(ValueError):
        SearchConfig(src="ADI", dest="MJ", date="20270214", max_candidates=0)


def test_route_planner_keeps_boarding_disabled_for_destinations_only():
    cands = build_candidates(_make_stops(), "C", "D", "20270214", max_prev=None, max_next=None)
    assert cands[0].strategy == "direct" and cands[0].from_stn == "C" and cands[0].to_stn == "D"
    # Stop B has boarding_disabled=True so earlier_boarding skips B and picks A;
    # Stop D (dest) has boarding_disabled=True and is still kept; Stop E is extended_dest.
    assert [(c.from_stn, c.to_stn, c.strategy) for c in cands] == [
        ("C", "D", "direct"),
        ("C", "E", "extended_dest"),
        ("A", "D", "earlier_boarding"),
    ]


def test_not_available_does_not_match_or_break_early():
    api = _StubApi(
        responses={
            ("C", "D"): {"avlDayList": [{"availablityDate": "14-2-2027", "availablityStatus": "NOT AVAILABLE"}], "totalFare": "315.0"},
            ("C", "E"): {"avlDayList": [{"availablityDate": "14-02-2027", "availablityStatus": "AVAILABLE-0012"}], "totalFare": "410.0"},
        }
    )
    cfg = SearchConfig(src="C", dest="D", date="20270214", request_delay_sec=0)
    results = SeatFinderService(api).find_seats(cfg)
    assert api.checked == [("C", "D"), ("C", "E")]
    assert len(results) == 1
    assert results[0].from_stn == "C" and results[0].to_stn == "E" and results[0].fare == 410


def test_curr_avbl_is_confirmed_and_rac_ranks_below_confirmed():
    api = _StubApi(
        responses={
            ("C", "D"): {"avlDayList": [{"availablityDate": "14-2-2027", "availablityStatus": "RAC 4"}], "totalFare": "200"},
            ("C", "E"): {"avlDayList": [{"availablityDate": "14-2-2027", "availablityStatus": "CURR_AVBL-0005"}], "totalFare": "500"},
        }
    )
    cfg = SearchConfig(src="C", dest="D", date="20270214", request_delay_sec=0)
    results = SeatFinderService(api).find_seats(cfg)
    assert [r.status for r in results] == ["CURR_AVBL-0005", "RAC 4"]


def test_avl_day_list_matches_requested_date():
    api = _StubApi(
        responses={
            ("C", "D"): {
                "avlDayList": [
                    {"availablityDate": "13-2-2027", "availablityStatus": "AVAILABLE-0099"},
                    {"availablityDate": "14-2-2027", "availablityStatus": "WL 12"},
                ],
                "totalFare": "300",
            },
            ("C", "E"): {
                "avlDayList": [{"availablityDate": "14-2-2027", "availablityStatus": "AVAILABLE-0003"}],
                "totalFare": "350",
            },
        }
    )
    cfg = SearchConfig(src="C", dest="D", date="20270214", request_delay_sec=0)
    results = SeatFinderService(api).find_seats(cfg)
    assert len(results) == 1 and results[0].to_stn == "E"


def test_schedule_error_skips_train_and_rate_limit_returns_partial():
    cfg = SearchConfig(src="C", dest="D", date="20270214", request_delay_sec=0)
    assert SeatFinderService(_StubApi({}, fail_schedule=True)).find_seats(cfg) == []

    api_rl = _StubApi(
        responses={
            ("C", "D"): {"avlDayList": [{"availablityDate": "14-2-2027", "availablityStatus": "RAC 3"}], "totalFare": "250"},
            ("C", "E"): RateLimitError("HTTP 429"),
        }
    )
    finder = SeatFinderService(api_rl)
    logs: list[str] = []
    results = finder.find_seats(cfg, on_progress=logs.append)
    assert finder.incomplete is True
    assert len(results) == 1 and results[0].status == "RAC 3"
    assert any("[INCOMPLETE]" in line for line in logs)


def test_consecutive_api_errors_stop_search():
    api = _StubApi(
        responses={
            ("C", "D"): RailwayApiError("Non-JSON response"),
            ("C", "E"): RailwayApiError("Non-JSON response"),
            ("A", "D"): RailwayApiError("Non-JSON response"),
        }
    )
    cfg = SearchConfig(src="C", dest="D", date="20270214", request_delay_sec=0)
    finder = SeatFinderService(api)
    results = finder.find_seats(cfg)
    assert finder.incomplete is True
    assert results == []


def test_skip_reasons_and_single_progress_emit(caplog):
    api = _StubApi(responses={})
    finder = SeatFinderService(api)
    logs: list[str] = []
    cfg = SearchConfig(src="C", dest="D", date="20270214", travel_class="2a", request_delay_sec=0)
    with caplog.at_level("INFO"):
        results = finder.find_seats(cfg, on_progress=logs.append)
    assert results == []
    assert any("class 2A not in" in line for line in logs)
    assert caplog.records == []


def test_stand_down_stops_search_and_marks_incomplete():
    api = _StubApi(responses={})

    def raise_stand_down(*args, **kwargs):
        raise StandDownError("Standing down during the peak booking window.")

    api.check_availability = raise_stand_down  # type: ignore[method-assign]
    cfg = SearchConfig(src="C", dest="D", date="20270214", request_delay_sec=0)
    finder = SeatFinderService(api)
    logs: list[str] = []
    results = finder.find_seats(cfg, on_progress=logs.append)
    assert results == []
    assert finder.incomplete is True
    assert any("[STAND DOWN]" in line for line in logs)


def test_route_planner_allow_both_and_cap():
    cands = build_candidates(
        _make_stops(), "C", "D", "20270214", allow_both=True, max_candidates=3
    )
    assert len(cands) == 3
    all_cands = build_candidates(_make_stops(), "C", "D", "20270214", allow_both=True)
    assert any(c.strategy == "both" and c.from_stn == "A" and c.to_stn == "E" for c in all_cands)


def test_browser_client_refreshes_once_on_non_json_not_on_429(outside_stand_down_clock):
    client = BrowserClient(clock=outside_stand_down_clock)
    refreshes = 0

    def fake_refresh():
        nonlocal refreshes
        refreshes += 1

    client.refresh_session = fake_refresh  # type: ignore[method-assign]
    responses = iter([
        {"ok": True, "status": 200, "text": "<html>block</html>"},
        {"ok": True, "status": 200, "text": '{"ok": true}'},
    ])
    client._eval_fetch = lambda *a, **kw: next(responses)  # type: ignore[method-assign]
    assert client.fetch_json("https://example.com") == {"ok": True}
    assert refreshes == 1

    client._eval_fetch = lambda *a, **kw: {"ok": False, "status": 429, "text": ""}  # type: ignore[method-assign]
    with pytest.raises(RateLimitError):
        client.fetch_json("https://example.com")
    assert refreshes == 1


def test_railway_api_skips_malformed_schedule_stops():
    class _FakeBrowser:
        def fetch_json(self, url, method="GET", payload=None):
            return {
                "stationList": [
                    {"stationCode": "C", "stationName": "C", "distance": "bad", "dayCount": "1", "status": "ACTIVE"},
                    {"stationCode": "D", "stationName": "D", "distance": "150", "dayCount": "1", "status": "ACTIVE"},
                ]
            }

    stops = RailwayApiClient(_FakeBrowser()).get_schedule("12901", "20270214", "C")
    assert len(stops) == 1 and stops[0].code == "D"


def test_build_candidates_later_boarding():
    stops = [
        StationStop(code="BRC", name="Vadodara", distance=0, day_count=1, boarding_disabled=False, active=True),
        StationStop(code="ADI", name="Ahmedabad", distance=100, day_count=1, boarding_disabled=False, active=True),
        StationStop(code="MSH", name="Mahesana", distance=168, day_count=1, boarding_disabled=False, active=True),
        StationStop(code="PNU", name="Palanpur", distance=233, day_count=1, boarding_disabled=False, active=True),
        StationStop(code="MJ", name="Marwar Jn", distance=400, day_count=2, boarding_disabled=False, active=True),
    ]
    cands = build_candidates(
        stops,
        src="ADI",
        dest="MJ",
        date="20270214",
        max_prev=0,
        max_next=0,
        allow_later_boarding=True,
    )
    later = [c for c in cands if c.strategy == "later_boarding"]
    assert [(c.from_stn, c.to_stn, c.extra_km, c.journey_date) for c in later] == [
        ("MSH", "MJ", 68, "20270214"),
        ("PNU", "MJ", 133, "20270214"),
    ]


def test_cancel_event_stops_seat_finder_before_next_request():
    import threading

    cancel_event = threading.Event()
    calls: list[tuple[str, str]] = []

    class _CancelApi:
        def get_schedule(self, train_no, date, from_stn):
            return [
                StationStop(code="PNU", name="PALANPUR", distance=0, day_count=1, boarding_disabled=False, active=True),
                StationStop(code="ADI", name="AHMEDABAD", distance=133, day_count=1, boarding_disabled=False, active=True),
                StationStop(code="MJ", name="MARWAR", distance=433, day_count=1, boarding_disabled=False, active=True),
            ]

        def check_availability(self, train_no, date, from_stn, to_stn, travel_class, quota):
            calls.append((from_stn, to_stn))
            cancel_event.set()
            return {
                "totalFare": "320",
                "avlDayList": [{"availablityDate": "14-02-2027", "availablityStatus": "GNWL10/WL5"}],
            }

    finder = SeatFinderService(_CancelApi())  # type: ignore[arg-type]
    cfg = SearchConfig(src="ADI", dest="MJ", date="20270214", request_delay_sec=0)
    train = {"trainNumber": "12901", "trainName": "TEST", "fromStnCode": "ADI", "toStnCode": "MJ", "avlClasses": ["SL"]}
    results = finder.find_seats_for_train(train, cfg, cancel_event=cancel_event)
    assert results == []
    assert finder.incomplete is True
    assert calls == [("ADI", "MJ")]


def test_later_boarding_ranks_below_direct_and_does_not_break_early():
    class _LaterApi:
        def get_schedule(self, train_no, date, from_stn):
            return [
                StationStop(code="ADI", name="AHMEDABAD", distance=0, day_count=1, boarding_disabled=False, active=True),
                StationStop(code="MSH", name="MAHESANA", distance=68, day_count=1, boarding_disabled=False, active=True),
                StationStop(code="MJ", name="MARWAR", distance=300, day_count=1, boarding_disabled=False, active=True),
                StationStop(code="JP", name="JAIPUR", distance=500, day_count=1, boarding_disabled=False, active=True),
            ]

        def check_availability(self, train_no, date, from_stn, to_stn, travel_class, quota):
            if (from_stn, to_stn) == ("ADI", "MJ"):
                status, fare = "GNWL10/WL5", "320"
            elif (from_stn, to_stn) == ("MSH", "MJ"):
                status, fare = "AVAILABLE-0005", "200"
            else:
                status, fare = "AVAILABLE-0003", "450"
            return {
                "totalFare": fare,
                "avlDayList": [{"availablityDate": "14-02-2027", "availablityStatus": status}],
            }

    finder = SeatFinderService(_LaterApi())  # type: ignore[arg-type]
    cfg = SearchConfig(
        src="ADI",
        dest="MJ",
        date="20270214",
        request_delay_sec=0,
        allow_later_boarding=True,
    )
    train = {"trainNumber": "12901", "trainName": "TEST", "fromStnCode": "ADI", "toStnCode": "MJ", "avlClasses": ["SL"]}
    results = finder.find_seats_for_train(train, cfg)
    assert [(r.from_stn, r.to_stn, r.strategy) for r in results] == [
        ("ADI", "JP", "extended_dest"),
        ("MSH", "MJ", "later_boarding"),
    ]

