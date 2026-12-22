# Speed Lines — Railway Seat Finder

Find confirmed train seats when your direct route is waitlisted or unavailable.

On Indian railways, seat quotas depend on the boarding and destination station pair. A train that shows `WL` or `NOT AVAILABLE` between your stations often has confirmed seats if you board from an earlier stop or book to a farther stop. Speed Lines checks your direct route first, searches nearby alternate stations ordered by extra distance, and stops checking a train as soon as it finds a confirmed seat (`AVAILABLE` or `CURR_AVBL`).

## Requirements

- Python 3.13 or later
- [uv](https://docs.astral.sh/uv/)
- Node.js and npm (for building or developing the web UI)
- Firefox (installed through Playwright)

## Setup

Install Python, Playwright, and frontend dependencies, then build the UI:

```powershell
uv run python run.py setup
```

## Usage

Start the web application (builds the frontend if needed and serves the UI and API at `http://127.0.0.1:8000`):

```powershell
uv run python run.py
```

Other launcher modes:

```powershell
uv run python run.py dev     # Start FastAPI backend + Vite hot-reload UI in one terminal
uv run python run.py cli     # Run the CLI search using railway_seat_finder/main.py
uv run python run.py test    # Run the unit test suite
```

### Web UI Workflow

1. Enter **From**, **To**, **Journey Date**, and **Class** (with **Quota**, **Earlier Stops**, **Extended Stops**, **Max Checks / Train**, and **Allow combined pairs** under **Advanced Options**).
2. Choose **Find Trains** to dock the search bar and load matching trains with departure/arrival timings and available class chips.
3. Click a train (or click any class chip directly on a train card) to stream live station-by-station availability into the **Track Schematic** and ranked results table (desktop side-by-side, mobile pop-over sheet). Use **Stop** to cancel an active scan or toggle between light and dark mode from the top bar.

### Configuration Options (`SearchConfig`)

| Field | Default | Description |
| --- | --- | --- |
| `src` | required | Boarding station code (for example, `ADI`). |
| `dest` | required | Destination station code (for example, `MJ`). |
| `date` | required | Journey date in `YYYYMMDD` format. |
| `travel_class` | `"SL"` | Class code (`SL`, `3A`, `2A`, `1A`, `3E`, `CC`, `2S`). |
| `quota` | `"GN"` | Quota code (`GN`, `TQ`, `PT`, `LD`, `SS`). |
| `max_prev_stops` | `None` | Earlier boarding stops to check. `None` checks back to the train's origin. |
| `max_next_stops` | `None` | Extended destination stops to check. `None` checks up to the final stop. |
| `request_delay_sec` | `1.5` | Delay in seconds between availability requests. |
| `allow_both` | `False` | Also check earlier boarding combined with extended destinations. |
| `max_candidates` | `20` | Maximum station pairs checked per train. |

## API Endpoints

- `GET /api/health` — Server health check.
- `GET /api/trains?src=...&dest=...&date=...&quota=GN` — Fetch matching trains.
- `GET /api/trains/{train_no}/schedule?date=...&from_stn=...` — Fetch a train's station stops.
- `GET /api/trains/{train_no}/seats?...` — Stream live `progress`, `done`, and `error` Server-Sent Events (SSE) for a single train.

## How It Works

1. `BrowserClient` launches Firefox via Playwright on a single dedicated worker thread, loads the booking portal to establish session cookies, refreshes once on `401` or non-JSON responses, and raises `RateLimitError` on `403` or `429`.
2. `RailwayApiClient` fetches matching trains, train schedules, and per-pair seat availability with in-memory TTL caching in `server.py`.
3. `build_candidates` generates station pairs starting with the direct route (`extra_km=0`), followed by earlier boarding stops (shifting the journey date for overnight trains and skipping `boarding_disabled` origins) and extended destinations.
4. `SeatFinderService` checks candidates in order, matches the exact journey date in `avlDayList`, stops checking a train on the first confirmed seat, ranks confirmed seats ahead of `RAC`, and returns partial results if rate-limited.

## Project Structure

```text
run.py                          # Single-command launcher (web, dev, cli, test, setup)
railway_seat_finder/
├── browser_client.py           # Playwright browser session and fetch wrapper
├── constants.py                # Portal URLs and endpoint templates
├── main.py                     # CLI entrypoint
├── models/                     # SearchConfig, StationStop, RouteCandidate, SeatResult
├── railway_api.py              # API client for trains, schedules, and availability
├── route_planner.py            # Station-pair generation and date shifting
├── seat_finder.py              # Search orchestration, ranking, and rate-limit handling
└── server.py                   # FastAPI server with SSE streaming and TTL cache
frontend/                       # React + Vite + TypeScript UI (Speed Lines)
tests/
├── test_railway_seat_finder.py # Core search, planner, and client unit tests
└── test_server.py              # FastAPI endpoint and SSE streaming tests
```

## Tests

```powershell
uv run python run.py test
```

## Note on Usage

This tool is intended for personal, local use with no sign-in or database. Keep `request_delay_sec` and stop limits conservative when scanning multiple trains to avoid triggering rate limits.
