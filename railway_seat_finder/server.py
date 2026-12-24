import asyncio
from concurrent.futures import ThreadPoolExecutor
from contextlib import asynccontextmanager
from dataclasses import asdict
import json
import logging
from pathlib import Path
import queue
import threading
import time
from typing import Any

from fastapi import FastAPI, HTTPException, Query, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import StreamingResponse
from fastapi.staticfiles import StaticFiles

from .browser_client import BrowserClient, RailwayApiError, RateLimitError
from .clock import (
    STAND_DOWN_LABEL,
    STAND_DOWN_RESUME_LABEL,
    StandDownError,
    TrustedClock,
    stand_down_message,
)
from .models import SearchConfig
from .railway_api import RailwayApiClient
from .seat_finder import SeatFinderService

TRAINS_TTL_SEC = 300
SCHEDULE_TTL_SEC = 3600
WATCH_INTERVAL_SEC = 30.0

logger = logging.getLogger(__name__)


class _TtlCache:
    def __init__(self, ttl_sec: int) -> None:
        self._ttl = ttl_sec
        self._store: dict[tuple[Any, ...], tuple[float, Any]] = {}

    def get(self, key: tuple[Any, ...]) -> Any | None:
        item = self._store.get(key)
        if not item:
            return None
        expires_at, value = item
        if time.monotonic() > expires_at:
            self._store.pop(key, None)
            return None
        return value

    def set(self, key: tuple[Any, ...], value: Any) -> None:
        self._store[key] = (time.monotonic() + self._ttl, value)


class _AppBackend:
    """Single-thread worker around Playwright sync BrowserClient with TTL caching."""

    def __init__(
        self,
        clock: TrustedClock | None = None,
        watch_interval_sec: float = WATCH_INTERVAL_SEC,
    ) -> None:
        self._executor = ThreadPoolExecutor(max_workers=1, thread_name_prefix="playwright")
        self._clock = clock or TrustedClock()
        self._watch_interval_sec = watch_interval_sec
        self._stop_event = threading.Event()
        self._watcher: threading.Thread | None = None
        self._browser: BrowserClient | None = None
        self._api: RailwayApiClient | None = None
        self._trains_cache = _TtlCache(TRAINS_TTL_SEC)
        self._schedule_cache = _TtlCache(SCHEDULE_TTL_SEC)

    def _start_sync(self) -> None:
        """Runs on the worker thread; never opens a browser inside the stand-down window."""
        if self._api is not None:
            return
        if self._clock.in_stand_down_window():
            raise StandDownError(stand_down_message())
        self._browser = BrowserClient(headless=True, clock=self._clock)
        self._browser.__enter__()
        self._api = RailwayApiClient(self._browser)

    def _ensure_started(self) -> None:
        if self._api is None:
            self._start_sync()

    def _stop_sync(self) -> None:
        if self._browser:
            self._browser.__exit__(None, None, None)
            self._browser = None
            self._api = None

    def start(self) -> None:
        """Read the trusted clock first; only launch a browser when it is safe to do so."""
        self._clock.sync()
        if self._clock.in_stand_down_window():
            logger.info(
                "Peak booking window %s active; browser session not started.", STAND_DOWN_LABEL
            )
        else:
            try:
                self._executor.submit(self._start_sync).result()
            except StandDownError:
                logger.info("Peak booking window opened during startup; browser not started.")
        self._watcher = threading.Thread(target=self._watch, daemon=True)
        self._watcher.start()

    def _watch(self) -> None:
        """Closes the browser session whenever the peak booking window is open."""
        while not self._stop_event.wait(self._watch_interval_sec):
            if self._browser is None:
                continue
            try:
                if self._clock.in_stand_down_window():
                    logger.info("Peak booking window opened; closing the browser session.")
                    self._executor.submit(self._stop_sync).result()
            except Exception:
                logger.exception("Stand-down watcher failed.")

    def stop(self) -> None:
        self._stop_event.set()
        if self._watcher:
            self._watcher.join(timeout=5)
        self._executor.submit(self._stop_sync).result()
        self._executor.shutdown(wait=True)

    def stand_down_status(self) -> dict[str, Any]:
        active = self._clock.in_stand_down_window()
        return {
            "stand_down": active,
            "stand_down_window": STAND_DOWN_LABEL,
            "resumes_at": STAND_DOWN_RESUME_LABEL if active else None,
            "time_source": self._clock.source,
            "browser_started": self._browser is not None,
        }

    def _get_trains_sync(self, src: str, dest: str, date: str, quota: str) -> list[dict[str, Any]]:
        self._ensure_started()
        if not self._api:
            raise RuntimeError("Backend browser session is not initialized.")
        return self._api.get_trains(src, dest, date, quota)

    def get_trains(self, src: str, dest: str, date: str, quota: str) -> list[dict[str, Any]]:
        key = (src, dest, date, quota)
        cached = self._trains_cache.get(key)
        if cached is not None:
            return cached
        trains = self._executor.submit(self._get_trains_sync, src, dest, date, quota).result()
        self._trains_cache.set(key, trains)
        return trains

    def get_schedule(self, train_no: str, date: str, from_stn: str) -> list[dict[str, Any]]:
        key = (train_no, date, from_stn)
        cached = self._schedule_cache.get(key)
        if cached is not None:
            return [asdict(s) for s in cached]

        def _fetch():
            self._ensure_started()
            if not self._api:
                raise RuntimeError("Backend browser session is not initialized.")
            return self._api.get_schedule(train_no, date, from_stn)

        stops = self._executor.submit(_fetch).result()
        self._schedule_cache.set(key, stops)
        return [asdict(s) for s in stops]

    def find_cached_train(
        self, train_no: str, src: str, dest: str, date: str, quota: str
    ) -> dict[str, Any] | None:
        trains = self._trains_cache.get((src, dest, date, quota)) or []
        for t in trains:
            if str(t.get("trainNumber")) == train_no:
                return t
        return None

    def _search_train_seats_sync(
        self,
        train: dict[str, Any],
        config: SearchConfig,
        on_progress,
        cancel_event: threading.Event | None = None,
    ) -> tuple[list[dict[str, Any]], bool]:
        self._ensure_started()
        if not self._api:
            raise RuntimeError("Backend browser session is not initialized.")
        api_proxy = _CachedScheduleApi(self._api, self._schedule_cache)
        finder = SeatFinderService(api_proxy)  # type: ignore[arg-type]
        results = finder.find_seats_for_train(
            train, config, on_progress=on_progress, cancel_event=cancel_event
        )
        return [asdict(r) for r in results], finder.incomplete

    def search_train_seats(
        self,
        train: dict[str, Any],
        config: SearchConfig,
        on_progress,
        cancel_event: threading.Event | None = None,
    ) -> tuple[list[dict[str, Any]], bool]:
        return self._executor.submit(
            self._search_train_seats_sync, train, config, on_progress, cancel_event
        ).result()


class _CachedScheduleApi:
    def __init__(self, api: RailwayApiClient, cache: _TtlCache) -> None:
        self._api = api
        self._cache = cache

    def get_schedule(self, train_no: str, date: str, from_stn: str):
        key = (train_no, date, from_stn)
        cached = self._cache.get(key)
        if cached is not None:
            return cached
        stops = self._api.get_schedule(train_no, date, from_stn)
        self._cache.set(key, stops)
        return stops

    def check_availability(self, *args, **kwargs):
        return self._api.check_availability(*args, **kwargs)


_backend = _AppBackend()


@asynccontextmanager
async def lifespan(_app: FastAPI):
    loop = asyncio.get_running_loop()
    loop.set_exception_handler(
        lambda l, ctx: None
        if isinstance(ctx.get("exception"), ConnectionResetError)
        else l.default_exception_handler(ctx)
    )
    _backend.start()
    try:
        yield
    finally:
        _backend.stop()


app = FastAPI(title="Railway Seat Finder API", lifespan=lifespan)
app.add_middleware(
    CORSMiddleware,
    allow_origins=["http://localhost:5173", "http://127.0.0.1:5173"],
    allow_methods=["GET"],
    allow_headers=["*"],
)


@app.get("/api/health")
def health() -> dict[str, Any]:
    return {"status": "ok", **_backend.stand_down_status()}


@app.get("/api/trains")
def list_trains(
    src: str = Query(...),
    dest: str = Query(...),
    date: str = Query(...),
    quota: str = Query("GN"),
) -> dict[str, Any]:
    try:
        cfg = SearchConfig(src=src, dest=dest, date=date, quota=quota)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    try:
        trains = _backend.get_trains(cfg.src, cfg.dest, cfg.date, cfg.quota)
    except StandDownError as exc:
        raise HTTPException(status_code=429, detail=str(exc)) from exc
    except RateLimitError as exc:
        raise HTTPException(status_code=429, detail=str(exc)) from exc
    except RailwayApiError as exc:
        raise HTTPException(status_code=502, detail=str(exc)) from exc

    return {"trains": trains}


@app.get("/api/trains/{train_no}/schedule")
def get_train_schedule(
    train_no: str,
    date: str = Query(...),
    from_stn: str = Query(...),
) -> dict[str, Any]:
    stn = from_stn.strip().upper()
    if not stn:
        raise HTTPException(status_code=400, detail="from_stn must be non-empty.")
    try:
        stops = _backend.get_schedule(train_no, date, stn)
    except StandDownError as exc:
        raise HTTPException(status_code=429, detail=str(exc)) from exc
    except RateLimitError as exc:
        raise HTTPException(status_code=429, detail=str(exc)) from exc
    except RailwayApiError as exc:
        raise HTTPException(status_code=502, detail=str(exc)) from exc
    return {"stops": stops}


@app.get("/api/trains/{train_no}/seats")
def stream_train_seats(
    request: Request,
    train_no: str,
    src: str = Query(...),
    dest: str = Query(...),
    date: str = Query(...),
    travel_class: str = Query("SL"),
    quota: str = Query("GN"),
    max_prev_stops: int | None = Query(None),
    max_next_stops: int | None = Query(None),
    allow_both: bool = Query(False),
    allow_later_boarding: bool = Query(False),
    max_candidates: int = Query(20),
) -> StreamingResponse:
    try:
        cfg = SearchConfig(
            src=src,
            dest=dest,
            date=date,
            travel_class=travel_class,
            quota=quota,
            max_prev_stops=max_prev_stops,
            max_next_stops=max_next_stops,
            allow_both=allow_both,
            allow_later_boarding=allow_later_boarding,
            max_candidates=max_candidates,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    train = _backend.find_cached_train(train_no, cfg.src, cfg.dest, cfg.date, cfg.quota) or {
        "trainNumber": train_no,
        "trainName": "",
        "fromStnCode": cfg.src,
        "toStnCode": cfg.dest,
        "avlClasses": [cfg.travel_class],
    }

    events: queue.Queue[tuple[str, dict[str, Any]] | None] = queue.Queue()
    cancel_event = threading.Event()

    def worker() -> None:
        try:
            results, incomplete = _backend.search_train_seats(
                train,
                cfg,
                on_progress=lambda line: events.put(("progress", {"line": line})),
                cancel_event=cancel_event,
            )
            events.put(("done", {"results": results, "incomplete": incomplete}))
        except Exception as exc:
            events.put(("error", {"detail": str(exc)}))
        finally:
            events.put(None)

    threading.Thread(target=worker, daemon=True).start()

    async def event_stream():
        try:
            while True:
                if await request.is_disconnected():
                    cancel_event.set()
                    break
                try:
                    item = events.get_nowait()
                except queue.Empty:
                    await asyncio.sleep(0.05)
                    continue
                if item is None:
                    break
                event_name, payload = item
                yield f"event: {event_name}\ndata: {json.dumps(payload)}\n\n"
        finally:
            cancel_event.set()

    return StreamingResponse(event_stream(), media_type="text/event-stream")


_dist_dir = Path(__file__).resolve().parent.parent / "frontend" / "dist"
if _dist_dir.is_dir():
    app.mount("/", StaticFiles(directory=str(_dist_dir), html=True), name="frontend")


def main() -> None:
    import uvicorn

    uvicorn.run("railway_seat_finder.server:app", host="127.0.0.1", port=8000, reload=False)
