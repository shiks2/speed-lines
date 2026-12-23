import logging

from railway_seat_finder.browser_client import BrowserClient
from railway_seat_finder.clock import StandDownError
from railway_seat_finder.models import SearchConfig
from railway_seat_finder.railway_api import RailwayApiClient
from railway_seat_finder.seat_finder import SeatFinderService


def main() -> None:
    logging.basicConfig(level=logging.INFO, format="%(message)s")

    config = SearchConfig(
        src="ADI",
        dest="MJ",
        date="20270214",
        travel_class="SL",
        quota="GN",
        max_prev_stops=3,
        max_next_stops=3,
    )

  try:
        with BrowserClient(headless=False) as browser:
            api = RailwayApiClient(browser)
            finder = SeatFinderService(api)
            matches = finder.find_seats(config, on_progress=print)
    except StandDownError as exc:
        print(f"\n{exc}")
        return

    print("\n=== BEST AVAILABLE OPTIONS ===")
    if finder.incomplete:
        print("Warning: Search stopped early (rate limit or block); results may be incomplete.")
    if not matches:
        print("No AVAILABLE or RAC seats found in nearby stations.")
        return

    for m in matches:
        print(
            f"{m.train_number} {m.train_name} | {m.from_stn} -> {m.to_stn} "
            f"({m.journey_date}) | {m.status} | Rs.{m.fare} | +{m.extra_km} km [{m.strategy}]"
        )


if __name__ == "__main__":
    main()