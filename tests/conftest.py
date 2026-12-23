from datetime import datetime

import pytest

from railway_seat_finder.clock import IST, TrustedClock


class FixedClock(TrustedClock):
    """Clock pinned to a given IST moment so tests never depend on the wall clock."""

    def __init__(self, now: datetime) -> None:
        super().__init__()
        self._now = now

    def now_ist(self) -> datetime:
        return self._now

    def sync(self) -> str:
        return "test"


@pytest.fixture
def outside_stand_down_clock() -> FixedClock:
    return FixedClock(datetime(2027, 2, 14, 12, 0, tzinfo=IST))


@pytest.fixture
def inside_stand_down_clock() -> FixedClock:
    return FixedClock(datetime(2027, 2, 14, 10, 0, tzinfo=IST))
