from dataclasses import dataclass
from datetime import datetime


@dataclass(frozen=True)
class SearchConfig:
    src: str
    dest: str
    date: str  # YYYYMMDD
    travel_class: str = "SL"
    quota: str = "GN"
    max_prev_stops: int | None = None  # None = all stops back to train origin
    max_next_stops: int | None = None  # None = all stops up to train destination
    request_delay_sec: float = 1.5
    allow_both: bool = False
    allow_later_boarding: bool = False
    max_candidates: int = 20

    def __post_init__(self) -> None:
        for field in ("src", "dest", "travel_class", "quota"):
            val = getattr(self, field).strip().upper()
            if not val:
                raise ValueError(f"{field} must be non-empty.")
            object.__setattr__(self, field, val)
        datetime.strptime(self.date, "%Y%m%d")
        if self.max_prev_stops is not None and self.max_prev_stops < 0:
            raise ValueError("max_prev_stops must be >= 0 or None.")
        if self.max_next_stops is not None and self.max_next_stops < 0:
            raise ValueError("max_next_stops must be >= 0 or None.")
        if self.request_delay_sec < 0:
            raise ValueError("request_delay_sec must be >= 0.")
        if self.max_candidates < 1:
            raise ValueError("max_candidates must be >= 1.")