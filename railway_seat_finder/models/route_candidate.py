from dataclasses import dataclass

@dataclass(frozen=True)
class RouteCandidate:
    from_stn: str
    to_stn: str
    journey_date: str
    extra_km: int
    strategy: str  # "direct" | "earlier_boarding" | "extended_dest" | "both"