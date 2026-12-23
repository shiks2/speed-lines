from datetime import datetime

import pytest

from railway_seat_finder.browser_client import BrowserClient
from railway_seat_finder.clock import IST, StandDownError, is_stand_down


def _ist(hour: int, minute: int) -> datetime:
    return datetime(2027, 2, 14, hour, minute, tzinfo=IST)


def test_stand_down_window_boundaries():
    assert is_stand_down(_ist(9, 45)) is True
    assert is_stand_down(_ist(10, 30)) is True
    assert is_stand_down(_ist(11, 30)) is True
    assert is_stand_down(_ist(9, 44)) is False
    assert is_stand_down(_ist(11, 31)) is False
    assert is_stand_down(_ist(3, 0)) is False


def test_browser_client_refuses_portal_requests_during_stand_down(inside_stand_down_clock):
    client = BrowserClient(clock=inside_stand_down_clock)
    client._eval_fetch = lambda *a, **kw: pytest.fail("portal must not be contacted")  # type: ignore[method-assign]
    with pytest.raises(StandDownError):
        client.fetch_json("https://example.com")


def test_browser_client_queries_portal_outside_stand_down(outside_stand_down_clock):
    client = BrowserClient(clock=outside_stand_down_clock)
    client._eval_fetch = lambda *a, **kw: {"ok": True, "status": 200, "text": "{}"}  # type: ignore[method-assign]
    assert client.fetch_json("https://example.com") == {}
