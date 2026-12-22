from concurrent.futures import ThreadPoolExecutor
from contextlib import asynccontextmanager
from dataclasses import asdict
import json
from pathlib import Path
import queue
import threading
import time
from typing import Any

from fastapi import FastAPI, HTTPException, Query
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import StreamingResponse
from fastapi.staticfiles import StaticFiles

from .browser_client import BrowserClient, RailwayApiError, RateLimitError
from .models import SearchConfig
from .railway_api import RailwayApiClient
from .seat_finder import SeatFinderService

TRAINS_TTL_SEC = 300
SCHEDULE_TTL_SEC = 3600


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

    def __init__(self) -> None:
        self._executor = ThreadPoolExecutor(max_workers=1, thread_name_prefix="playwright")
        self._browser: BrowserClient | None = None
        self._api: RailwayApiClient | None = None
        self._trains_cache = _TtlCache(TRAINS_TTL_SEC)
        self._schedule_cache = _TtlCache(SCHEDULE_TTL_SEC)

    def _start_sync(self) -> None:
        self._browser = BrowserClient(headless=True)
        self._browser.__enter__()
        self._api = RailwayApiClient(self._browser)

    def _stop_sync(self) -> None:
        if self._browser:
            self._browser.__exit__(None, None, None)
            self._browser = None
            self._api = None

    def start(self) -> None:
        self._executor.submit(self._start_sync).result()

    def stop(self) -> None:
        self._executor.submit(self._stop_sync).result()
        self._executor.shutdown(wait=True)

    def _get_trains_sync(self, src: str, dest: str, date: str, quota: str) -> list[dict[str, Any]]:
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
    ) -> tuple[list[dict[str, Any]], bool]:
        if not self._api:
            raise RuntimeError("Backend browser session is not initialized.")
        api_proxy = _CachedScheduleApi(self._api, self._schedule_cache)
        finder = SeatFinderService(api_proxy)  # type: ignore[arg-type]
        results = finder.find_seats_for_train(train, config, on_progress=on_progress)
        return [asdict(r) for r in results], finder.incomplete

    def search_train_seats(
        self,
        train: dict[str, Any],
        config: SearchConfig,
        on_progress,
    ) -> tuple[list[dict[str, Any]], bool]:
        return self._executor.submit(
            self._search_train_seats_sync, train, config, on_progress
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
def health() -> dict[str, str]:
    return {"status": "ok"}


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
    except RateLimitError as exc:
        raise HTTPException(status_code=429, detail=str(exc)) from exc
    except RailwayApiError as exc:
        raise HTTPException(status_code=502, detail=str(exc)) from exc
    return {"stops": stops}


@app.get("/api/trains/{train_no}/seats")
def stream_train_seats(
    train_no: str,
    src: str = Query(...),
    dest: str = Query(...),
    date: str = Query(...),
    travel_class: str = Query("SL"),
    quota: str = Query("GN"),
    max_prev_stops: int | None = Query(None),
    max_next_stops: int | None = Query(None),
    allow_both: bool = Query(False),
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

    def worker() -> None:
        try:
            results, incomplete = _backend.search_train_seats(
                train,
                cfg,
                on_progress=lambda line: events.put(("progress", {"line": line})),
            )
            events.put(("done", {"results": results, "incomplete": incomplete}))
        except Exception as exc:
            events.put(("error", {"detail": str(exc)}))
        finally:
            events.put(None)

    threading.Thread(target=worker, daemon=True).start()

    def event_stream():
        while True:
            item = events.get()
            if item is None:
                break
            event_name, payload = item
            yield f"event: {event_name}\ndata: {json.dumps(payload)}\n\n"

    return StreamingResponse(event_stream(), media_type="text/event-stream")


_dist_dir = Path(__file__).resolve().parent.parent / "frontend" / "dist"
if _dist_dir.is_dir():
    app.mount("/", StaticFiles(directory=str(_dist_dir), html=True), name="frontend")


def main() -> None:
    import uvicorn

    uvicorn.run("railway_seat_finder.server:app", host="127.0.0.1", port=8000, reload=False)
