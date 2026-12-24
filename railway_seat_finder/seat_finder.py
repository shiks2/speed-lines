from collections.abc import Callable
from datetime import datetime
import logging
import threading
import time
from typing import Any

from .browser_client import RailwayApiError, RateLimitError
from .clock import StandDownError
from .railway_api import RailwayApiClient
from .models import SearchConfig, SeatResult
from .route_planner import build_candidates

logger = logging.getLogger(__name__)
MAX_CONSECUTIVE_API_ERRORS = 3


def _is_confirmed(status: str) -> bool:
    return status.strip().upper().startswith(("AVAILABLE", "CURR_AVBL"))


def _match_day_entry(day_list: list[dict[str, Any]], journey_date: str) -> dict[str, Any] | None:
    for entry in day_list:
        raw_date = str(entry.get("availablityDate", "")).strip()
        if not raw_date:
            continue
        try:
            if datetime.strptime(raw_date, "%d-%m-%Y").strftime("%Y%m%d") == journey_date:
                return entry
        except ValueError:
            continue
    return None


def _emit(msg: str, on_progress: Callable[[str], None] | None) -> None:
    if on_progress:
        on_progress(msg)
    else:
        logger.info(msg)


class SeatFinderService:
    """Orchestrates train lookup, route planning, and availability checks."""

    def __init__(self, api: RailwayApiClient) -> None:
        self._api = api
        self.incomplete: bool = False

    def find_seats(
        self,
        config: SearchConfig,
        on_progress: Callable[[str], None] | None = None,
        cancel_event: threading.Event | None = None,
    ) -> list[SeatResult]:
        trains = self._api.get_trains(config.src, config.dest, config.date, config.quota)
        return self._run(trains, config, on_progress, cancel_event)

    def find_seats_for_train(
        self,
        train: dict[str, Any],
        config: SearchConfig,
        on_progress: Callable[[str], None] | None = None,
        cancel_event: threading.Event | None = None,
    ) -> list[SeatResult]:
        return self._run([train], config, on_progress, cancel_event)

    def _run(
        self,
        trains: list[dict[str, Any]],
        config: SearchConfig,
        on_progress: Callable[[str], None] | None,
        cancel_event: threading.Event | None = None,
    ) -> list[SeatResult]:
        self.incomplete = False
        results: list[SeatResult] = []
        try:
            for train in trains:
                if cancel_event is not None and cancel_event.is_set():
                    self.incomplete = True
                    break
                self._search_train(train, config, results, on_progress, cancel_event)
        except RateLimitError as exc:
            self.incomplete = True
            _emit(f"[INCOMPLETE] Search stopped early: {exc}", on_progress)
        except StandDownError as exc:
            self.incomplete = True
            _emit(f"[STAND DOWN] {exc}", on_progress)
        return sorted(
            results,
            key=lambda r: (
                0 if _is_confirmed(r.status) else 1,
                1 if r.strategy == "later_boarding" else 0,
                r.fare,
                r.extra_km,
            ),
        )

    def _search_train(
        self,
        train: dict[str, Any],
        config: SearchConfig,
        results: list[SeatResult],
        on_progress: Callable[[str], None] | None,
        cancel_event: threading.Event | None = None,
    ) -> None:
        t_no = str(train["trainNumber"])
        t_name = str(train.get("trainName", ""))
        from_stn = str(train.get("fromStnCode", config.src))
        to_stn = str(train.get("toStnCode", config.dest))
        avl_classes = train.get("avlClasses", [])

        if config.travel_class not in avl_classes:
            _emit(
                f"[SKIP TRAIN] {t_no} {t_name}: class {config.travel_class} not in {avl_classes}",
                on_progress,
            )
            return

        _emit(f"Checking {t_no} {t_name} ({from_stn} -> {to_stn})...", on_progress)

        try:
            stops = self._api.get_schedule(t_no, config.date, from_stn)
        except (RateLimitError, StandDownError):
            raise
        except Exception as exc:
            _emit(f"[SKIP TRAIN] {t_no} schedule failed: {exc}", on_progress)
            return

        candidates = build_candidates(
            stops=stops,
            src=from_stn,
            dest=to_stn,
            date=config.date,
            max_prev=config.max_prev_stops,
            max_next=config.max_next_stops,
            allow_both=config.allow_both,
            allow_later_boarding=config.allow_later_boarding,
            max_candidates=config.max_candidates,
        )
        if not candidates:
            _emit(
                f"[SKIP TRAIN] {t_no} {t_name}: {from_stn} -> {to_stn} not found in active schedule",
                on_progress,
            )
            return

        consecutive_api_errors = 0
        for cand in candidates:
            if cancel_event is not None and cancel_event.is_set():
                self.incomplete = True
                _emit("[STOPPED] Scan cancelled.", on_progress)
                return
            if config.request_delay_sec > 0:
                if cancel_event is not None:
                    if cancel_event.wait(config.request_delay_sec):
                        self.incomplete = True
                        _emit("[STOPPED] Scan cancelled.", on_progress)
                        return
                else:
                    time.sleep(config.request_delay_sec)
            try:
                avl = self._api.check_availability(
                    train_no=t_no,
                    date=cand.journey_date,
                    from_stn=cand.from_stn,
                    to_stn=cand.to_stn,
                    travel_class=config.travel_class,
                    quota=config.quota,
                )
                consecutive_api_errors = 0
                day_entry = _match_day_entry(avl.get("avlDayList") or [], cand.journey_date)
                if not day_entry:
                    _emit(
                        f"  [SKIP] {cand.from_stn} -> {cand.to_stn}: no availability entry for {cand.journey_date}",
                        on_progress,
                    )
                    continue
                status = str(day_entry.get("availablityStatus", ""))
                fare = int(float(avl.get("totalFare") or 0))
            except (RateLimitError, StandDownError):
                raise
            except RailwayApiError as exc:
                consecutive_api_errors += 1
                _emit(f"  [SKIP] {cand.from_stn}->{cand.to_stn}: {exc}", on_progress)
                if consecutive_api_errors >= MAX_CONSECUTIVE_API_ERRORS:
                    raise RateLimitError(
                        f"Stopped after {MAX_CONSECUTIVE_API_ERRORS} consecutive API/block errors"
                    ) from exc
                continue
            except Exception as exc:
                _emit(f"  [SKIP] {cand.from_stn}->{cand.to_stn}: {exc}", on_progress)
                continue

            _emit(
                f"  {cand.from_stn} -> {cand.to_stn} (+{cand.extra_km} km) | {status} | Rs.{fare}",
                on_progress,
            )

            confirmed = _is_confirmed(status)
            if confirmed or status.strip().upper().startswith("RAC"):
                results.append(
                    SeatResult(
                        train_number=t_no,
                        train_name=t_name,
                        from_stn=cand.from_stn,
                        to_stn=cand.to_stn,
                        journey_date=cand.journey_date,
                        status=status,
                        fare=fare,
                        extra_km=cand.extra_km,
                        strategy=cand.strategy,
                    )
                )
                if confirmed and cand.strategy != "later_boarding":
                    break  # Direct or closest reserved-from-origin/extended confirmed seat found
