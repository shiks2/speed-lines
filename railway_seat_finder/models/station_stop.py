from dataclasses import dataclass

@dataclass(frozen=True)
class StationStop:
    code: str
    name: str
    distance: int
    day_count: int
    boarding_disabled: bool
    active: bool