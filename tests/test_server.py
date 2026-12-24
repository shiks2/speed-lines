import pytest
from fastapi.testclient import TestClient
import time

from railway_seat_finder import server
from railway_seat_finder.clock import StandDownError
from railway_seat_finder.models import StationStop


def test_health_and_validation_errors():
    client = TestClient(server.app)
    health = client.get("/api/health").json()
    assert health["status"] == "ok"
    assert isinstance(health["stand_down"], bool)
    assert health["stand_down_window"] == "09:45-11:30 IST"

    bad = client.get("/api/trains", params={"src": "", "dest": "MJ", "date": "20270214"})
    assert bad.status_code == 400


def test_backend_never_starts_a_browser_during_stand_down(inside_stand_down_clock):
    backend = server._AppBackend(clock=inside_stand_down_clock)
    backend.start()
    assert backend._browser is None
    assert backend.stand_down_status()["stand_down"] is True
    with pytest.raises(StandDownError):
        backend.get_trains("ADI", "MJ", "20270214", "GN")
    backend.stop()


def test_watcher_closes_browser_when_the_window_opens(inside_stand_down_clock):
    class _StubBrowser:
        closed = False

        def __exit__(self, *args):
            _StubBrowser.closed = True

    backend = server._AppBackend(clock=inside_stand_down_clock, watch_interval_sec=0.05)
    backend.start()
    backend._browser = _StubBrowser()  # type: ignore[assignment]
    for _ in range(50):
        if _StubBrowser.closed:
            break
        time.sleep(0.05)
    assert _StubBrowser.closed is True
    assert backend._browser is None
    backend.stop()


def test_list_trains_and_stream_seats(monkeypatch):
    sample_train = {
        "trainNumber": "12901",
        "trainName": "GUJ MAIL",
        "fromStnCode": "ADI",
        "toStnCode": "MJ",
        "avlClasses": ["SL", "3A"],
    }
    monkeypatch.setattr(server._backend, "get_trains", lambda *a: [sample_train])
    monkeypatch.setattr(
        server._backend,
        "get_schedule",
        lambda *a: [
            {
                "code": "ADI",
                "name": "AHMEDABAD JN",
                "distance": 0,
                "day_count": 1,
                "boarding_disabled": False,
                "active": True,
            },
            {
                "code": "MJ",
                "name": "MARWAR JN",
                "distance": 300,
                "day_count": 1,
                "boarding_disabled": False,
                "active": True,
            },
        ],
    )
    monkeypatch.setattr(
        server._backend,
        "find_cached_train",
        lambda *a: sample_train,
    )

    def fake_search(train, cfg, on_progress, cancel_event=None):
        on_progress("Checking 12901 GUJ MAIL (ADI -> MJ)...")
        on_progress("  ADI -> MJ (+0 km) | AVAILABLE-0005 | Rs.320")
        return (
            [
                {
                    "train_number": "12901",
                    "train_name": "GUJ MAIL",
                    "from_stn": "ADI",
                    "to_stn": "MJ",
                    "journey_date": "20270214",
                    "status": "AVAILABLE-0005",
                    "fare": 320,
                    "extra_km": 0,
                    "strategy": "direct",
                }
            ],
            False,
        )

    monkeypatch.setattr(server._backend, "search_train_seats", fake_search)

    client = TestClient(server.app)
    res = client.get("/api/trains", params={"src": "adi", "dest": "mj", "date": "20270214"})
    assert res.status_code == 200
    assert res.json()["trains"][0]["trainNumber"] == "12901"

    sched = client.get(
        "/api/trains/12901/schedule",
        params={"date": "20270214", "from_stn": "adi"},
    )
    assert sched.status_code == 200
    assert [s["code"] for s in sched.json()["stops"]] == ["ADI", "MJ"]

    sse = client.get(
        "/api/trains/12901/seats",
        params={"src": "ADI", "dest": "MJ", "date": "20270214", "travel_class": "sl"},
    )
    assert sse.status_code == 200
    assert "event: progress" in sse.text
    assert "event: done" in sse.text
    assert "AVAILABLE-0005" in sse.text
