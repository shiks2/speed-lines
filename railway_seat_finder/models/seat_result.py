from dataclasses import dataclass

@dataclass(frozen=True)
class SeatResult:
    train_number: str
    train_name: str
    from_stn: str
    to_stn: str
    journey_date: str
    status: str
    fare: int
    extra_km: int
    strategy: str