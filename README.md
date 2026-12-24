# Speed Lines — Railway Seat Finder

> Your train is not full. Your *station pair* is.

Speed Lines is a small, local-first tool for Indian railway passengers. On Indian railways, seat quota is released per **boarding–destination station pair**, not per train — so a train that shows `WL 42` between your two stations can be `AVAILABLE-12` if you board one stop earlier or alight one stop later. Speed Lines makes that search automatic: it checks your direct route first, then walks outward to nearby stops in order of extra distance, and stops the moment it finds a confirmed seat.

**What it does**

1. Fetches the trains running between your stations on your date.
2. You pick one train; the app walks its station stops one by one and streams live availability into a track schematic.
3. You get a ranked list of station pairs that actually have a seat — with the fare and the extra kilometres each option costs you.

**How it treats the portal**

- **No login, no sign-up, no account, no booking.** It only ever asks the same read-only availability questions the public website asks.
- **It stands down during tatkal.** Between **09:45 and 11:30 IST** the tool sends nothing at all to the portal — that window is left to real passengers. The gate reads the time from NTP (falling back to an HTTP `Date` header), never from your device clock, so a wrong system time cannot accidentally push requests into the peak hour. Inside the window the app shows a single notice screen and the browser session is never even started. If the window opens while the app is already running, the browser is closed automatically and reopened with a fresh session afterwards.
- **It stays slow.** One request every 1.5 seconds by default, and it stops immediately on a `403`/`429` instead of retrying.
- **It never lies about "no seats."** If a scan was cut short by a rate limit or by the stand-down window, the results are explicitly marked partial, and every skipped station pair says why.

Everything runs on your own machine: a local FastAPI server, one headless Firefox session, and a React UI. No cloud, no telemetry, no database.

## Demo

![Speed Lines walking a train's stops until it finds a confirmed seat](docs/demo.gif)

[Watch the full recording on YouTube](https://youtu.be/VIDEO_ID)

## Quickstart

One command installs everything (Python dependencies, Playwright's Firefox, the web UI) and starts the app on `http://127.0.0.1:8000`:

**Windows (PowerShell)**

```powershell
irm https://raw.githubusercontent.com/shiks2/speed-lines/main/install.ps1 | iex
```

**macOS / Linux**

```bash
curl -fsSL https://raw.githubusercontent.com/shiks2/speed-lines/main/install.sh | sh
```

Both scripts are ~30 lines and live in the repo — prefer to read them first, or download and run them yourself:

```powershell
irm https://raw.githubusercontent.com/shiks2/speed-lines/main/install.ps1 -OutFile install.ps1
.\install.ps1
```

<details>
<summary>Manual setup</summary>

```powershell
uv sync
uv run playwright install firefox
npm install --prefix frontend
npm run build --prefix frontend
uv run python run.py
```

</details>

## Requirements

- Python 3.13 or later
- [uv](https://docs.astral.sh/uv/)
- Node.js and npm (for building or developing the web UI)
- Firefox (installed through Playwright)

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

1. Search **From** and **To** using the searchable station dropdowns (or enter station codes directly), pick a **Journey date** and **Class** (with **Quota**, **Earlier stops**, **Farther stops**, **Maximum checks**, and **Check combined pairs** under **Advanced options**).
2. Choose **Find trains** to dock the sticky search bar at the top and load matching trains in an independently scrollable list with departure/arrival timings and available class chips.
3. Click a train (or click any class chip directly on a train card) to stream live station-by-station availability into the **Track schematic**, best-option card, and ranked results table (desktop side-by-side, mobile full-height bottom sheet). Use **Stop** to cancel an active scan, toggle between **Light** and **Dark** mode from the top bar, or use the bottom-right scroll-to-top button when scrolled down.

## Configuration Options (`SearchConfig`)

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

- `GET /api/health` — Server health check; also reports the stand-down state and the trusted time source.
- `GET /api/trains?src=...&dest=...&date=...&quota=GN` — Fetch matching trains.
- `GET /api/trains/{train_no}/schedule?date=...&from_stn=...` — Fetch a train's station stops.
- `GET /api/trains/{train_no}/seats?...` — Stream live `progress`, `done`, and `error` Server-Sent Events (SSE) for a single train.

## How It Works

1. The server reads the trusted clock before doing anything else. Inside the tatkal window it starts no browser at all, every request is refused with a `429`, and the UI shows only a stand-down notice. Otherwise `BrowserClient` launches Firefox via Playwright on a single dedicated worker thread, loads the booking portal to establish session cookies, refreshes once on `401` or non-JSON responses, and raises `RateLimitError` on `403` or `429`. Every portal request first passes the stand-down gate, which compares the current IST time — taken from NTP — against the tatkal window.
2. `RailwayApiClient` fetches matching trains, train schedules, and per-pair seat availability with in-memory TTL caching in `server.py`.
3. `build_candidates` generates station pairs starting with the direct route (`extra_km=0`), followed by earlier boarding stops (shifting the journey date for overnight trains and skipping `boarding_disabled` origins) and extended destinations.
4. `SeatFinderService` checks candidates in order, matches the exact journey date in `avlDayList`, stops checking a train on the first confirmed seat, ranks confirmed seats ahead of `RAC`, and returns partial results if rate-limited or stood down.

## Project Structure

```text
run.py                          # Single-command launcher (web, dev, cli, test, setup)
install.ps1 / install.sh        # One-line installers (Windows / macOS + Linux)
railway_seat_finder/
├── browser_client.py           # Playwright browser session and fetch wrapper
├── clock.py                    # NTP-backed clock and the tatkal stand-down gate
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
├── test_clock.py               # Stand-down window and portal-guard tests
└── test_server.py              # FastAPI endpoint and SSE streaming tests
```

## Tests

```powershell
uv run python run.py test
```

## Responsible Use

This tool is intended for personal, local use, with no sign-in and no database. It only reads publicly visible availability for a route you are searching yourself.

- It stands down completely between **09:45 and 11:30 IST** so it never competes with tatkal bookings. The window is defined in `railway_seat_finder/clock.py` (`STAND_DOWN_START` / `STAND_DOWN_END`).
- The stand-down gate trusts **NTP** (falling back to an HTTP `Date` header) rather than the device clock.
- Keep `request_delay_sec` and the stop limits conservative when scanning multiple trains. The tool stops on `403`/`429` rather than retrying.

Speed Lines is not affiliated with, endorsed by, or supported by Indian Railways or IRCTC.

## License

[MIT](LICENSE)
