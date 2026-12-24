from datetime import datetime, timedelta
from .models import RouteCandidate, StationStop


def _shift_date(date_str: str, day_diff: int) -> str:
    return (datetime.strptime(date_str, "%Y%m%d") + timedelta(days=day_diff)).strftime("%Y%m%d")


def build_candidates(
    stops: list[StationStop],
    src: str,
    dest: str,
    date: str,
    max_prev: int | None = None,
    max_next: int | None = None,
    allow_both: bool = False,
    allow_later_boarding: bool = False,
    max_candidates: int | None = None,
) -> list[RouteCandidate]:
    """Generate station combinations ordered by extra distance, starting with the direct route."""
    valid_stops = [s for s in stops if s.active]
    codes = [s.code for s in valid_stops]

    if src not in codes or dest not in codes:
        return []

    src_idx = codes.index(src)
    dest_idx = codes.index(dest)
    if src_idx >= dest_idx:
        return []

    src_stop = valid_stops[src_idx]
    dest_stop = valid_stops[dest_idx]

    direct = RouteCandidate(
        from_stn=src,
        to_stn=dest,
        journey_date=date,
        extra_km=0,
        strategy="direct",
    )

    alternates: list[RouteCandidate] = []

    prev_slice = (
        valid_stops[:src_idx]
        if max_prev is None
        else valid_stops[max(0, src_idx - max_prev) : src_idx]
    )
    boardable_prev = [s for s in reversed(prev_slice) if not s.boarding_disabled]
    for stop in boardable_prev:
        day_diff = stop.day_count - src_stop.day_count
        alternates.append(
            RouteCandidate(
                from_stn=stop.code,
                to_stn=dest,
                journey_date=_shift_date(date, day_diff),
                extra_km=src_stop.distance - stop.distance,
                strategy="earlier_boarding",
            )
        )

    next_slice = (
        valid_stops[dest_idx + 1 :]
        if max_next is None
        else valid_stops[dest_idx + 1 : dest_idx + 1 + max_next]
    )
    for stop in next_slice:
        alternates.append(
            RouteCandidate(
                from_stn=src,
                to_stn=stop.code,
                journey_date=date,
                extra_km=stop.distance - dest_stop.distance,
                strategy="extended_dest",
            )
        )

    if allow_both:
        for prev_stop in boardable_prev:
            day_diff = prev_stop.day_count - src_stop.day_count
            j_date = _shift_date(date, day_diff)
            for next_stop in next_slice:
                alternates.append(
                    RouteCandidate(
                        from_stn=prev_stop.code,
                        to_stn=next_stop.code,
                        journey_date=j_date,
                        extra_km=(src_stop.distance - prev_stop.distance)
                        + (next_stop.distance - dest_stop.distance),
                        strategy="both",
                    )
                )

    if allow_later_boarding:
        for stop in valid_stops[src_idx + 1 : dest_idx]:
            if stop.boarding_disabled:
                continue
            day_diff = stop.day_count - src_stop.day_count
            alternates.append(
                RouteCandidate(
                    from_stn=stop.code,
                    to_stn=dest,
                    journey_date=_shift_date(date, day_diff),
                    extra_km=stop.distance - src_stop.distance,
                    strategy="later_boarding",
                )
            )

    alternates.sort(key=lambda c: c.extra_km)
    ordered = [direct, *alternates]
    return ordered[:max_candidates] if max_candidates is not None else ordered
