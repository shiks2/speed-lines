from fastapi.testclient import TestClient

from railway_seat_finder import server
from railway_seat_finder.models import StationStop


def test_health_and_validation_errors():
    client = TestClient(server.app)
    assert client.get("/api/health").json() == {"status": "ok"}

    bad = client.get("/api/trains", params={"src": "", "dest": "MJ", "date": "20270214"})
    assert bad.status_code == 400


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

    def fake_search(train, cfg, on_progress):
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
