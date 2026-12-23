import { FormEvent, useEffect, useRef, useState } from "react";
import {
  ArrowRightIcon,
  CheckIcon,
  ClockIcon,
  ExpressTrainIcon,
  MoonIcon,
  SearchIcon,
  SlidersIcon,
  SunIcon,
  SwapIcon,
  TrainIcon,
  XIcon,
} from "./Icons";

interface TrainSummary {
  trainNumber: string;
  trainName: string;
  fromStnCode?: string;
  toStnCode?: string;
  departureTime?: string;
  arrivalTime?: string;
  duration?: string;
  avlClasses?: string[];
}

interface StationStop {
  code: string;
  name: string;
  distance: number;
  day_count: number;
  boarding_disabled: boolean;
  active: boolean;
}

interface SeatResult {
  train_number: string;
  train_name: string;
  from_stn: string;
  to_stn: string;
  journey_date: string;
  status: string;
  fare: number;
  extra_km: number;
  strategy: string;
}

interface SchematicNode {
  key: string;
  fromStn: string;
  toStn: string;
  extraKm: number;
  status: string;
  fare: number;
  kind: "confirmed" | "rac" | "unavailable" | "skipped";
}

const CLASSES = ["SL", "3A", "2A", "1A", "3E", "CC", "2S"];
const QUOTAS = ["GN", "TQ", "PT", "LD", "SS"];

function toIsoDate(yyyymmdd: string): string {
  if (yyyymmdd.length !== 8) return "";
  return `${yyyymmdd.slice(0, 4)}-${yyyymmdd.slice(4, 6)}-${yyyymmdd.slice(6, 8)}`;
}

function toCompactDate(iso: string): string {
  return iso.replaceAll("-", "");
}

function formatDisplayDate(yyyymmdd: string): string {
  if (yyyymmdd.length !== 8) return yyyymmdd;
  return `${yyyymmdd.slice(6, 8)}-${yyyymmdd.slice(4, 6)}-${yyyymmdd.slice(0, 4)}`;
}

function classifyStatus(status: string): SchematicNode["kind"] {
  const upper = status.trim().toUpperCase();
  if (upper.startsWith("AVAILABLE") || upper.startsWith("CURR_AVBL")) return "confirmed";
  if (upper.startsWith("RAC")) return "rac";
  if (upper.startsWith("SKIP")) return "skipped";
  return "unavailable";
}

function parseProgressToNode(line: string): SchematicNode | null {
  const match = line.match(
    /^\s*([A-Z0-9]+)\s*->\s*([A-Z0-9]+)\s*\(\+(\d+)\s*km\)\s*\|\s*(.+?)\s*\|\s*Rs\.(\d+)/
  );
  if (!match) return null;
  const [, fromStn, toStn, extraKm, status, fare] = match;
  return {
    key: `${fromStn}-${toStn}`,
    fromStn,
    toStn,
    extraKm: Number(extraKm),
    status,
    fare: Number(fare),
    kind: classifyStatus(status),
  };
}

export default function App() {
  const [theme, setTheme] = useState<"light" | "dark">(() => {
    const saved = localStorage.getItem("speedlines-theme");
    if (saved === "light" || saved === "dark") return saved;
    return window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
  });

  useEffect(() => {
    document.documentElement.setAttribute("data-theme", theme);
    localStorage.setItem("speedlines-theme", theme);
  }, [theme]);

  const [src, setSrc] = useState("ADI");
  const [dest, setDest] = useState("MJ");
  const [swapped, setSwapped] = useState(false);
  const [dateIso, setDateIso] = useState(() => toIsoDate("20270214"));
  const [travelClass, setTravelClass] = useState("SL");
  const [quota, setQuota] = useState("GN");
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [maxPrev, setMaxPrev] = useState("3");
  const [maxNext, setMaxNext] = useState("3");
  const [allowBoth, setAllowBoth] = useState(false);
  const [maxCandidates, setMaxCandidates] = useState("20");

  const [trains, setTrains] = useState<TrainSummary[]>([]);
  const [loadingTrains, setLoadingTrains] = useState(false);
  const [trainError, setTrainError] = useState<string | null>(null);
  const [hasSearchedTrains, setHasSearchedTrains] = useState(false);

  const [selectedTrain, setSelectedTrain] = useState<TrainSummary | null>(null);
  const [stationStops, setStationStops] = useState<StationStop[]>([]);
  const [searchingSeats, setSearchingSeats] = useState(false);
  const [nodes, setNodes] = useState<SchematicNode[]>([]);
  const [results, setResults] = useState<SeatResult[]>([]);
  const [traceLines, setTraceLines] = useState<string[]>([]);
  const [incomplete, setIncomplete] = useState(false);
  const [seatError, setSeatError] = useState<string | null>(null);

  const esRef = useRef<EventSource | null>(null);

  const [standDown, setStandDown] = useState<{
    stand_down?: boolean;
    stand_down_window?: string;
    resumes_at?: string | null;
    time_source?: string;
  } | null>(null);

  useEffect(() => {
    return () => {
      esRef.current?.close();
    };
  }, []);

  async function fetchHealth() {
    try {
      const res = await fetch("/api/health");
      if (!res.ok) return;
      const data = await res.json();
      setStandDown(data);
      if (data.stand_down) {
        esRef.current?.close();
        setSearchingSeats(false);
      }
    } catch {
      /* keep the last known state */
    }
  }

  useEffect(() => {
    fetchHealth();
    const timer = setInterval(fetchHealth, 30_000);
    return () => clearInterval(timer);
  }, []);

  if (standDown?.stand_down) {
    return (
      <div className="app-shell">
        <div className="standdown-screen">
          <div className="standdown-panel">
            <div className="standdown-mark">
              <TrainIcon size={22} />
            </div>
            <h1>Standing down for tatkal bookings</h1>
            <p>
              Between {standDown.stand_down_window ?? "09:45-11:30 IST"}, Speed Lines sends nothing
              to the railway portal so real passengers get the quota first. The clock is read from
              {standDown.time_source ? ` ${standDown.time_source}` : " a trusted time source"}, not
              from your device.
            </p>
            <div className="standdown-meta mono">
              <span>Resumes at {standDown.resumes_at ?? "11:30 IST"}</span>
              <span>Time source: {standDown.time_source ?? "unknown"}</span>
            </div>
            <button type="button" className="btn btn-primary" onClick={fetchHealth}>
              Check again
            </button>
          </div>
        </div>
      </div>
    );
  }

  function handleSwapStations() {
    setSrc(dest);
    setDest(src);
    setSwapped((v) => !v);
  }

  function handleResetHome() {
    esRef.current?.close();
    setHasSearchedTrains(false);
    setTrains([]);
    setSelectedTrain(null);
    setStationStops([]);
    setNodes([]);
    setResults([]);
    setTraceLines([]);
    setTrainError(null);
    setSeatError(null);
    setIncomplete(false);
    setSearchingSeats(false);
  }

  async function handleFetchTrains(e: FormEvent) {
    e.preventDefault();
    esRef.current?.close();
    setSelectedTrain(null);
    setStationStops([]);
    setNodes([]);
    setResults([]);
    setTraceLines([]);
    setSeatError(null);
    setIncomplete(false);
    setTrainError(null);
    setLoadingTrains(true);
    setHasSearchedTrains(true);

    try {
      const params = new URLSearchParams({
        src: src.trim().toUpperCase(),
        dest: dest.trim().toUpperCase(),
        date: toCompactDate(dateIso),
        quota,
      });
      const res = await fetch(`/api/trains?${params.toString()}`);
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.detail || `Failed to fetch trains (${res.status})`);
      }
      setTrains(data.trains || []);
    } catch (err) {
      setTrains([]);
      setTrainError(err instanceof Error ? err.message : "Failed to fetch trains.");
    } finally {
      setLoadingTrains(false);
    }
  }

  function handleStopScan() {
    esRef.current?.close();
    setSearchingSeats(false);
    setTraceLines((prev) => [...prev, "[STOPPED] Scan cancelled by user."]);
  }

  function handleCloseScanModal() {
    esRef.current?.close();
    setSearchingSeats(false);
    setSelectedTrain(null);
  }

  function handleSelectTrain(train: TrainSummary, overrideClass?: string) {
    const activeClass = overrideClass || travelClass;
    if (overrideClass) setTravelClass(overrideClass);
    esRef.current?.close();
    setSelectedTrain(train);
    setStationStops([]);
    setSearchingSeats(true);
    setNodes([]);
    setResults([]);
    setTraceLines([]);
    setIncomplete(false);
    setSeatError(null);

    const compactDate = toCompactDate(dateIso);

    const params = new URLSearchParams({
      src: src.trim().toUpperCase(),
      dest: dest.trim().toUpperCase(),
      date: compactDate,
      travel_class: activeClass,
      quota,
      allow_both: String(allowBoth),
      max_candidates: maxCandidates || "20",
    });
    if (maxPrev.trim() !== "") params.set("max_prev_stops", maxPrev.trim());
    if (maxNext.trim() !== "") params.set("max_next_stops", maxNext.trim());

    const es = new EventSource(
      `/api/trains/${encodeURIComponent(train.trainNumber)}/seats?${params.toString()}`
    );
    esRef.current = es;

    es.addEventListener("progress", (ev) => {
      const payload = JSON.parse((ev as MessageEvent).data) as { line: string };
      setTraceLines((prev) => [...prev, payload.line]);
      const parsed = parseProgressToNode(payload.line);
      if (parsed) {
        setNodes((prev) => [...prev, parsed]);
      }
    });

    es.addEventListener("done", (ev) => {
      const payload = JSON.parse((ev as MessageEvent).data) as {
        results: SeatResult[];
        incomplete: boolean;
      };
      setResults(payload.results || []);
      setIncomplete(Boolean(payload.incomplete));
      setSearchingSeats(false);
      es.close();
    });

    es.addEventListener("error", (ev) => {
      const me = ev as MessageEvent;
      if (me.data) {
        try {
          const payload = JSON.parse(me.data) as { detail?: string };
          setSeatError(payload.detail || "Seat search failed.");
        } catch {
          setSeatError("Seat search stream interrupted.");
        }
      } else {
        setSeatError("Connection closed while checking availability.");
      }
      setSearchingSeats(false);
      es.close();
    });
  }

  const activeFrom = (selectedTrain?.fromStnCode || src).trim().toUpperCase();
  const activeTo = (selectedTrain?.toStnCode || dest).trim().toUpperCase();

  return (
    <div className="app-shell">
      <div className="app-main">
        <header className="topbar">
          <div
            className="brand"
            role="button"
            tabIndex={0}
            style={{ cursor: "pointer" }}
            onClick={handleResetHome}
            onKeyDown={(e) => {
              if (e.key === "Enter" || e.key === " ") {
                e.preventDefault();
                handleResetHome();
              }
            }}
          >
            <span className="brand-mark">
              <TrainIcon size={18} />
            </span>
            <span className="brand-name">Speed Lines</span>
          </div>
          <div className="topbar-actions">
            {searchingSeats ? (
              <span className="status-pill">
                <span className="pulse-dot" />
                Scanning stations
              </span>
            ) : (
              <div className="speed-bars" aria-hidden="true">
                <span />
                <span />
                <span />
              </div>
            )}
            <button
              type="button"
              className="btn btn-theme"
              aria-label={theme === "dark" ? "Switch to light mode" : "Switch to dark mode"}
              title={theme === "dark" ? "Light mode" : "Dark mode"}
              onClick={() => setTheme((t) => (t === "dark" ? "light" : "dark"))}
            >
              {theme === "dark" ? <SunIcon size={16} /> : <MoonIcon size={16} />}
            </button>
          </div>
        </header>

        <div className={`search-stage ${hasSearchedTrains ? "is-docked" : ""}`}>
          <section className="hero">
            <h1>Find confirmed seats when direct trains are full.</h1>
            <p>
              Checks your direct route first, then walks outward to nearby boarding and destination
              stops until a confirmed seat is found.
            </p>
          </section>

          <form className="search-panel" onSubmit={handleFetchTrains}>
          <div className="search-grid">
            <div className="field">
              <label htmlFor="src-input">From</label>
              <input
                id="src-input"
                className="code-input"
                value={src}
                onChange={(e) => setSrc(e.target.value.toUpperCase())}
                placeholder="ADI"
                required
              />
            </div>

            <button
              type="button"
              className={`btn btn-swap ${swapped ? "swapped" : ""}`}
              aria-label="Swap boarding and destination stations"
              onClick={handleSwapStations}
            >
              <SwapIcon size={15} />
            </button>

            <div className="field">
              <label htmlFor="dest-input">To</label>
              <input
                id="dest-input"
                className="code-input"
                value={dest}
                onChange={(e) => setDest(e.target.value.toUpperCase())}
                placeholder="MJ"
                required
              />
            </div>

            <div className="field search-date-field">
              <label htmlFor="date-input">Journey Date</label>
              <input
                id="date-input"
                type="date"
                value={dateIso}
                onChange={(e) => setDateIso(e.target.value)}
                required
              />
            </div>

            <div className="field search-class-field">
              <label htmlFor="class-select">Class</label>
              <select
                id="class-select"
                value={travelClass}
                onChange={(e) => setTravelClass(e.target.value)}
              >
                {CLASSES.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </div>

            <button
              className="btn btn-primary search-submit-btn"
              type="submit"
              disabled={loadingTrains}
            >
              <SearchIcon size={15} />
              {loadingTrains ? "Loading..." : "Find Trains"}
            </button>
          </div>

          <div className="search-footer">
            <button
              type="button"
              className="btn btn-ghost"
              aria-expanded={showAdvanced}
              onClick={() => setShowAdvanced((v) => !v)}
            >
              <SlidersIcon size={14} />
              {showAdvanced ? "Hide Advanced" : "Advanced Options"}
            </button>
            <span className="route-summary mono">
              {src || "---"}
              <ArrowRightIcon size={12} />
              {dest || "---"} | {travelClass} | {quota}
            </span>
          </div>

          {showAdvanced && (
            <div className="advanced-grid">
              <div className="field">
                <label htmlFor="quota-select">Quota</label>
                <select id="quota-select" value={quota} onChange={(e) => setQuota(e.target.value)}>
                  {QUOTAS.map((q) => (
                    <option key={q} value={q}>
                      {q}
                    </option>
                  ))}
                </select>
              </div>

              <div className="field">
                <label htmlFor="prev-stops">Earlier Stops (blank = all)</label>
                <input
                  id="prev-stops"
                  type="number"
                  min={0}
                  value={maxPrev}
                  onChange={(e) => setMaxPrev(e.target.value)}
                />
              </div>

              <div className="field">
                <label htmlFor="next-stops">Extended Stops (blank = all)</label>
                <input
                  id="next-stops"
                  type="number"
                  min={0}
                  value={maxNext}
                  onChange={(e) => setMaxNext(e.target.value)}
                />
              </div>

              <div className="field">
                <label htmlFor="max-cands">Max Checks / Train</label>
                <input
                  id="max-cands"
                  type="number"
                  min={1}
                  value={maxCandidates}
                  onChange={(e) => setMaxCandidates(e.target.value)}
                />
              </div>

              <label className="checkbox-field" htmlFor="allow-both">
                <input
                  id="allow-both"
                  type="checkbox"
                  checked={allowBoth}
                  onChange={(e) => setAllowBoth(e.target.checked)}
                />
                Allow combined earlier + extended pairs
              </label>
            </div>
          )}
          </form>
        </div>

        {trainError && <div className="banner banner-error">{trainError}</div>}
        {seatError && <div className="banner banner-error">{seatError}</div>}
        {incomplete && (
          <div className="banner banner-warn">
            Search stopped early (rate limit, upstream error, or peak booking window); showing partial results.
          </div>
        )}

        {hasSearchedTrains && (
          <div className="workspace">
          <section className="panel" aria-label="Trains">
            <div className="panel-header">
              <span className="panel-header-title">
                <TrainIcon size={16} />
                <h2>Trains</h2>
              </span>
              <span className="topbar-meta mono">{trains.length}</span>
            </div>

            {!hasSearchedTrains ? (
              <div className="empty-state">
                Enter your boarding station, destination, date, and class, then choose Find Trains.
              </div>
            ) : loadingTrains ? (
              <div className="skeleton-stack" aria-label="Loading trains">
                <div className="skeleton-bar skeleton-card" />
                <div className="skeleton-bar skeleton-card" />
                <div className="skeleton-bar skeleton-card" />
              </div>
            ) : trains.length === 0 ? (
              <div className="empty-state">No trains found for this route and date.</div>
            ) : (
              <ul className="train-list">
                {trains.map((t, idx) => {
                  const isSelected = selectedTrain?.trainNumber === t.trainNumber;
                  return (
                    <li key={t.trainNumber}>
                      <div
                        role="button"
                        tabIndex={0}
                        aria-pressed={isSelected}
                        style={{ animationDelay: `${Math.min(idx * 35, 210)}ms` }}
                        className={`train-item ${isSelected ? "selected" : ""}`}
                        onClick={() => handleSelectTrain(t)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter" || e.key === " ") {
                            e.preventDefault();
                            handleSelectTrain(t);
                          }
                        }}
                      >
                        <div className="train-row-top">
                          <span className="train-no-group">
                            <span className="train-no">{t.trainNumber}</span>
                            {isSelected && (
                              <span className="selected-tick" aria-label="Selected train">
                                <CheckIcon size={11} />
                              </span>
                            )}
                          </span>
                          <span className="train-route">
                            {t.fromStnCode || src}
                            <ArrowRightIcon size={11} />
                            {t.toStnCode || dest}
                          </span>
                        </div>
                        <span className="train-name">{t.trainName}</span>
                        {(t.departureTime || t.arrivalTime) && (
                          <span className="train-timings">
                            {t.departureTime || "--:--"}
                            <ArrowRightIcon size={11} />
                            {t.arrivalTime || "--:--"}
                            {t.duration ? ` (${t.duration})` : ""}
                          </span>
                        )}
                        {t.avlClasses && t.avlClasses.length > 0 && (
                          <div className="class-chips">
                            {t.avlClasses.map((cls) => (
                              <button
                                key={cls}
                                type="button"
                                className={`chip ${cls === travelClass ? "active-class" : ""}`}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  handleSelectTrain(t, cls);
                                }}
                              >
                                {cls}
                              </button>
                            ))}
                          </div>
                        )}
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>

          <div
            className={`scan-overlay ${selectedTrain ? "is-open" : ""}`}
            onClick={(e) => {
              if (e.target === e.currentTarget) handleCloseScanModal();
            }}
          >
            <section className="panel scan-panel" aria-label="Station schematic and seat results">
              <div className="panel-header">
                <span className="panel-header-title">
                  <SearchIcon size={16} />
                  <h2>
                    {selectedTrain
                      ? `${selectedTrain.trainNumber} ${selectedTrain.trainName}`
                      : "Station Scan"}
                  </h2>
                </span>
                <span className="train-no-group">
                  <span className="topbar-meta mono">
                    {searchingSeats ? (
                      <button type="button" className="btn btn-stop" onClick={handleStopScan}>
                        <XIcon size={12} />
                        Stop
                      </button>
                    ) : selectedTrain ? (
                      `${results.length} match(es)`
                    ) : (
                      "Select a train"
                    )}
                  </span>
                  {selectedTrain && (
                    <button
                      type="button"
                      className="mobile-close-btn"
                      aria-label="Close seat scan"
                      onClick={handleCloseScanModal}
                    >
                      <XIcon size={15} />
                    </button>
                  )}
                </span>
              </div>

              {!selectedTrain ? (
                <div className="empty-state">
                  Pick a train on the left to scan its direct route first and expand outward to
                  nearby stops.
                </div>
              ) : (
                <>
                  {searchingSeats && nodes.length === 0 && (
                    <div className="skeleton-stack" aria-label="Scanning station stops">
                      <div className="skeleton-bar" style={{ width: "65%" }} />
                      <div className="skeleton-bar" style={{ width: "45%" }} />
                    </div>
                  )}

                  {nodes.length > 0 && (
                    <div className="schematic-box">
                      <div className="track-spine">
                        {nodes.map((n) => (
                          <div key={n.key} className="track-node">
                            <div className={`node-dot ${n.kind}`}>
                              {n.kind === "confirmed" ? (
                                <CheckIcon size={14} />
                              ) : n.kind === "rac" ? (
                                <ClockIcon size={14} />
                              ) : (
                                <XIcon size={14} />
                              )}
                            </div>
                            <div className="node-code">
                              {n.fromStn}
                              <ArrowRightIcon size={11} />
                              {n.toStn}
                            </div>
                            <div className="node-meta">+{n.extraKm} km</div>
                            <div className="node-status">{n.status}</div>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  {results.length > 0 ? (
                    <div className="results-table-wrap">
                      <table className="results-table">
                        <thead>
                          <tr>
                            <th>Route</th>
                            <th>Date</th>
                            <th>Status</th>
                            <th>Extra</th>
                            <th>Fare</th>
                            <th>Strategy</th>
                          </tr>
                        </thead>
                        <tbody>
                          {results.map((r) => {
                            const isConfirmed = classifyStatus(r.status) === "confirmed";
                            return (
                              <tr key={`${r.from_stn}-${r.to_stn}-${r.journey_date}`}>
                                <td className="mono" data-label="Route">
                                  {r.from_stn} {"->"} {r.to_stn}
                                </td>
                                <td className="mono" data-label="Date">
                                  {formatDisplayDate(r.journey_date)}
                                </td>
                                <td data-label="Status">
                                  <span
                                    className={`badge ${isConfirmed ? "badge-confirmed" : "badge-rac"}`}
                                  >
                                    {r.status}
                                  </span>
                                </td>
                                <td className="mono" data-label="Extra">
                                  +{r.extra_km} km
                                </td>
                                <td className="mono" data-label="Fare">
                                  Rs.{r.fare}
                                </td>
                                <td data-label="Strategy">{r.strategy}</td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  ) : (
                    !searchingSeats && (
                      <div className="empty-state">
                        No AVAILABLE, CURR_AVBL, or RAC seats found within the selected stop limits.
                        See the scan trace below for skip details.
                      </div>
                    )
                  )}

                  {traceLines.length > 0 && (
                    <div className="trace-log" aria-live="polite">
                      {traceLines.join("\n")}
                    </div>
                  )}
                </>
              )}
            </section>
          </div>
          </div>
        )}
      </div>

      <footer className="app-footer">
        <span className="footer-bg-train" aria-hidden="true">
          <ExpressTrainIcon size={156} />
        </span>
        <div className="footer-brand">
          <span className="footer-mark">
            <TrainIcon size={15} />
          </span>
          <div>
            <div className="footer-title">
              <span>Speed Lines</span>
              <span className="speed-bars" aria-hidden="true">
                <span />
                <span />
                <span />
              </span>
            </div>
            <div className="footer-sub">
              Railway Seat Finder · Direct route first, nearest alternate stops next
            </div>
          </div>
        </div>
        <div className="footer-right">
          <span className="footer-pill">Local session</span>
          <span className="footer-pill">No login required</span>
          <span className="footer-pill">Early stop on confirmed</span>
        </div>
      </footer>
    </div>
  );
}
