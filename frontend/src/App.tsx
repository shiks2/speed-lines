import { FormEvent, useEffect, useRef, useState } from "react";
import { StationInput } from "./StationInput";
import {
  AlightIcon,
  ArrowUpIcon,
  BoardingIcon,
  CancelIcon,
  CheckCircleIcon,
  ChevronRightIcon,
  CloseIcon,
  ErrorIcon,
  InfoIcon,
  MoonIcon,
  ProgressActivityIcon,
  RefreshIcon,
  ScheduleIcon,
  SkippedIcon,
  StopCircleIcon,
  SunIcon,
  SwapHorizIcon,
  SwapVertIcon,
  TrainIcon,
  WarningIcon,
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
  reason?: string;
  kind: "confirmed" | "rac" | "unavailable" | "skipped";
}

interface HealthStatus {
  status: string;
  stand_down: boolean;
  stand_down_window: string;
  resumes_at: string | null;
}

interface ScheduleStop {
  code: string;
  name: string;
  distance: number;
  day_count: number;
  boarding_disabled: boolean;
  active: boolean;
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

function formatReadableDate(yyyymmdd: string): string {
  if (yyyymmdd.length !== 8) return yyyymmdd;
  const year = Number(yyyymmdd.slice(0, 4));
  const month = Number(yyyymmdd.slice(4, 6)) - 1;
  const day = Number(yyyymmdd.slice(6, 8));
  const dt = new Date(year, month, day);
  if (Number.isNaN(dt.getTime())) return yyyymmdd;
  return dt.toLocaleDateString("en-GB", {
    day: "2-digit",
    month: "short",
    year: "numeric",
  });
}

function classifyStatus(status: string): SchematicNode["kind"] {
  const upper = status.trim().toUpperCase();
  if (upper.startsWith("AVAILABLE") || upper.startsWith("CURR_AVBL")) return "confirmed";
  if (upper.startsWith("RAC")) return "rac";
  if (upper.startsWith("SKIP")) return "skipped";
  return "unavailable";
}

function formatStatusLabel(status: string, kind: SchematicNode["kind"]): string {
  const upper = status.trim().toUpperCase();
  const numMatch = upper.match(/(\d+)/);
  if (kind === "confirmed") {
    return numMatch ? `Confirmed · AVL ${Number(numMatch[1])}` : "Confirmed";
  }
  if (kind === "rac") {
    return numMatch ? `RAC ${Number(numMatch[1])}` : "RAC";
  }
  if (kind === "skipped") return "Skipped";
  if (upper.includes("WL")) {
    return numMatch ? `WL ${Number(numMatch[1])} · Unavailable` : status;
  }
  return status || "Unavailable";
}

function formatStrategyLabel(strategy: string): string {
  const s = strategy.trim().toLowerCase();
  if (s === "direct") return "Direct";
  if (s === "earlier_boarding" || s === "prev_boarding" || s === "board_earlier") {
    return "Board earlier";
  }
  if (s === "extended_dest" || s === "next_alighting" || s === "go_farther") {
    return "Go farther";
  }
  if (s === "later_boarding") return "Board later (+ General)";
  if (s === "both") return "Both ends";
  return strategy;
}

function parseProgressToNode(line: string): SchematicNode | null {
  const normal = line.match(
    /^\s*([A-Z0-9]+)\s*->\s*([A-Z0-9]+)\s*\(\+?(\d+)\s*km\)\s*\|\s*(.+?)\s*\|\s*Rs\.(\d+)/
  );
  if (normal) {
    const [, fromStn, toStn, extraKm, status, fare] = normal;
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

  const skip = line.match(/^\s*\[SKIP\]\s*([A-Z0-9]+)\s*->\s*([A-Z0-9]+)\s*:\s*(.+)$/);
  if (skip) {
    const [, fromStn, toStn, reason] = skip;
    return {
      key: `${fromStn}-${toStn}-skip`,
      fromStn,
      toStn,
      extraKm: 0,
      status: "SKIP",
      fare: 0,
      reason: reason.trim(),
      kind: "skipped",
    };
  }

  return null;
}

function renderStatusIcon(kind: SchematicNode["kind"], size = 16) {
  if (kind === "confirmed") return <CheckCircleIcon size={size} />;
  if (kind === "rac") return <ScheduleIcon size={size} />;
  if (kind === "skipped") return <SkippedIcon size={size} />;
  return <CancelIcon size={size} />;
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

  const [health, setHealth] = useState<HealthStatus | null>(null);
  const [checkingHealth, setCheckingHealth] = useState(false);
  const [showScrollTop, setShowScrollTop] = useState(false);

  const [src, setSrc] = useState("ADI");
  const [dest, setDest] = useState("MJ");
  const [dateIso, setDateIso] = useState(() => toIsoDate("20270214"));
  const [travelClass, setTravelClass] = useState("SL");
  const [quota, setQuota] = useState("GN");
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const [maxPrev, setMaxPrev] = useState("3");
  const [maxNext, setMaxNext] = useState("3");
  const [allowBoth, setAllowBoth] = useState(false);
  const [allowLaterBoarding, setAllowLaterBoarding] = useState(false);
  const [maxCandidates, setMaxCandidates] = useState("20");

  const [trains, setTrains] = useState<TrainSummary[]>([]);
  const [loadingTrains, setLoadingTrains] = useState(false);
  const [trainError, setTrainError] = useState<string | null>(null);
  const [hasSearchedTrains, setHasSearchedTrains] = useState(false);

  const [selectedTrain, setSelectedTrain] = useState<TrainSummary | null>(null);
  const [searchingSeats, setSearchingSeats] = useState(false);
  const [stoppedEarly, setStoppedEarly] = useState(false);
  const [nodes, setNodes] = useState<SchematicNode[]>([]);
  const [results, setResults] = useState<SeatResult[]>([]);
  const [traceLines, setTraceLines] = useState<string[]>([]);
  const [incomplete, setIncomplete] = useState(false);
  const [seatError, setSeatError] = useState<string | null>(null);

  const [routeTrain, setRouteTrain] = useState<TrainSummary | null>(null);
  const [routeStops, setRouteStops] = useState<ScheduleStop[]>([]);
  const [loadingRoute, setLoadingRoute] = useState(false);
  const [routeError, setRouteError] = useState<string | null>(null);

  const esRef = useRef<EventSource | null>(null);
  const dateInputRef = useRef<HTMLInputElement | null>(null);

  async function fetchHealth(silent = false) {
    if (!silent) setCheckingHealth(true);
    try {
      const res = await fetch("/api/health");
      if (res.ok) {
        const data = (await res.json()) as HealthStatus;
        setHealth(data);
      }
    } catch {
      // Ignore transient health check failure
    } finally {
      if (!silent) setCheckingHealth(false);
    }
  }

  useEffect(() => {
    fetchHealth();
    const healthTimer = window.setInterval(() => fetchHealth(true), 30_000);
    const onScroll = () => setShowScrollTop(window.scrollY > 200);
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      window.clearInterval(healthTimer);
      window.removeEventListener("scroll", onScroll);
      esRef.current?.close();
    };
  }, []);

  function handleSwapStations() {
    setSrc(dest);
    setDest(src);
  }

  function handleResetHome() {
    esRef.current?.close();
    setHasSearchedTrains(false);
    setTrains([]);
    setSelectedTrain(null);
    setNodes([]);
    setResults([]);
    setTraceLines([]);
    setTrainError(null);
    setSeatError(null);
    setIncomplete(false);
    setStoppedEarly(false);
    setSearchingSeats(false);
  }

  async function runFetchTrains() {
    esRef.current?.close();
    setSelectedTrain(null);
    setNodes([]);
    setResults([]);
    setTraceLines([]);
    setSeatError(null);
    setIncomplete(false);
    setStoppedEarly(false);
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

  function handleFetchTrains(e: FormEvent) {
    e.preventDefault();
    runFetchTrains();
  }

  function handleStopScan() {
    esRef.current?.close();
    setSearchingSeats(false);
    setStoppedEarly(true);
    setTraceLines((prev) => [...prev, "[STOPPED] Scan cancelled by user."]);
  }

  function handleCloseSheet() {
    esRef.current?.close();
    setSearchingSeats(false);
    setSelectedTrain(null);
  }

  async function handleOpenRoute(train: TrainSummary) {
    setRouteTrain(train);
    setRouteStops([]);
    setRouteError(null);
    setLoadingRoute(true);
    try {
      const params = new URLSearchParams({
        date: toCompactDate(dateIso),
        from_stn: train.fromStnCode || src.trim().toUpperCase(),
      });
      const res = await fetch(
        `/api/trains/${encodeURIComponent(train.trainNumber)}/schedule?${params.toString()}`
      );
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.detail || `Failed to fetch train route (${res.status})`);
      }
      setRouteStops(data.stops || []);
    } catch (err) {
      setRouteError(err instanceof Error ? err.message : "Failed to load train route.");
    } finally {
      setLoadingRoute(false);
    }
  }

  function handleSelectTrain(train: TrainSummary, overrideClass?: string) {
    const activeClass = overrideClass || travelClass;
    if (overrideClass) setTravelClass(overrideClass);
    esRef.current?.close();
    setSelectedTrain(train);
    setSearchingSeats(true);
    setStoppedEarly(false);
    setNodes([]);
    setResults([]);
    setTraceLines([]);
    setIncomplete(false);
    setSeatError(null);

    const params = new URLSearchParams({
      src: src.trim().toUpperCase(),
      dest: dest.trim().toUpperCase(),
      date: toCompactDate(dateIso),
      travel_class: activeClass,
      quota,
      allow_both: String(allowBoth),
      allow_later_boarding: String(allowLaterBoarding),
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

  const maxChecksNum = Math.max(1, Number(maxCandidates) || 20);
  const checkedCount = nodes.length;
  const progressPct = Math.min(100, Math.round((checkedCount / maxChecksNum) * 100));

  const bestOption = results[0] ?? null;
  const bestKind = bestOption ? classifyStatus(bestOption.status) : null;
  const userFrom = src.trim().toUpperCase();
  const userTo = dest.trim().toUpperCase();
  const isPartial = incomplete || stoppedEarly;

  const renderSearchForm = (isDocked: boolean) => (
    <>
      <form className="search-form" onSubmit={handleFetchTrains}>
        <StationInput
          id="from-input"
          label="From"
          value={src}
          placeholder="ADI"
          onChange={setSrc}
        />

        <button
          type="button"
          className="btn btn-icon"
          aria-label="Swap origin and destination stations"
          onClick={handleSwapStations}
        >
          <span className="swap-horiz-icon">
            <SwapHorizIcon size={isDocked ? 18 : 20} />
          </span>
          <span className="swap-vert-icon">
            <SwapVertIcon size={20} />
          </span>
        </button>

        <StationInput
          id="to-input"
          label="To"
          value={dest}
          placeholder="MJ"
          onChange={setDest}
        />

        <label className="field">
          <span className="field-label">Journey date</span>
          <input
            ref={dateInputRef}
            type="date"
            className="field-input"
            value={dateIso}
            onChange={(e) => setDateIso(e.target.value)}
            required
          />
        </label>

        <label className="field">
          <span className="field-label">Class</span>
          <select
            className="field-select"
            value={travelClass}
            onChange={(e) => setTravelClass(e.target.value)}
          >
            {CLASSES.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>
        </label>

        <button type="submit" className="btn btn-primary" disabled={loadingTrains}>
          {loadingTrains ? "Finding…" : "Find trains"}
        </button>
      </form>

      <details
        className="advanced-details"
        open={advancedOpen}
        onToggle={(e) => setAdvancedOpen((e.currentTarget as HTMLDetailsElement).open)}
      >
        <summary className="advanced-summary">
          <ChevronRightIcon size={16} className="advanced-chevron" />
          <span>Advanced options</span>
        </summary>
        <div className="advanced-grid">
          <label className="field">
            <span className="field-label">Quota</span>
            <select
              className="field-select field-select-sm"
              value={quota}
              onChange={(e) => setQuota(e.target.value)}
            >
              {QUOTAS.map((q) => (
                <option key={q} value={q}>
                  {q}
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            <span className="field-label">Earlier stops</span>
            <input
              type="number"
              min="0"
              className="field-input field-input-sm"
              value={maxPrev}
              onChange={(e) => setMaxPrev(e.target.value)}
            />
          </label>
          <label className="field">
            <span className="field-label">Farther stops</span>
            <input
              type="number"
              min="0"
              className="field-input field-input-sm"
              value={maxNext}
              onChange={(e) => setMaxNext(e.target.value)}
            />
          </label>
          <label className="field">
            <span className="field-label">Maximum checks</span>
            <input
              type="number"
              min="1"
              className="field-input field-input-sm"
              value={maxCandidates}
              onChange={(e) => setMaxCandidates(e.target.value)}
            />
          </label>
          <label className="checkbox-field">
            <input
              type="checkbox"
              checked={allowBoth}
              onChange={(e) => setAllowBoth(e.target.checked)}
            />
            <span>Check combined pairs</span>
          </label>
          <label className="checkbox-field">
            <input
              type="checkbox"
              checked={allowLaterBoarding}
              onChange={(e) => setAllowLaterBoarding(e.target.checked)}
            />
            <span>Check later boarding (General → Reserved)</span>
          </label>
        </div>

        <div className="shadcn-card" role="region" aria-label="Advanced options guide">
          <div className="shadcn-card-header">
            <div className="shadcn-card-title">How advanced options work</div>
            <div className="shadcn-card-desc">
              Tune how far outward (or inward) Speed Lines searches around your direct route.
            </div>
          </div>
          <div className="shadcn-card-content">
            <div className="param-guide-grid">
              <div className="param-guide-item">
                <span className="param-guide-name">Quota</span>
                <span className="param-guide-text">
                  Booking quota checked for each station pair.
                </span>
                <span className="param-guide-example">
                  Ex: GN (General), TQ (Tatkal), LD (Ladies)
                </span>
              </div>

              <div className="param-guide-item">
                <span className="param-guide-name">Earlier stops</span>
                <span className="param-guide-text">
                  Stops before your origin. Book from there and set boarding to your station.
                </span>
                <span className="param-guide-example">
                  Ex: 3 → checks ANND → MJ, BRC → MJ
                </span>
              </div>

              <div className="param-guide-item">
                <span className="param-guide-name">Farther stops</span>
                <span className="param-guide-text">
                  Stops after your destination. Book farther and get down early.
                </span>
                <span className="param-guide-example">
                  Ex: 3 → checks ADI → PALI, ADI → JU
                </span>
              </div>

              <div className="param-guide-item">
                <span className="param-guide-name">Maximum checks</span>
                <span className="param-guide-text">
                  Max station pairs checked per train before stopping (~1.5s each).
                </span>
                <span className="param-guide-example">
                  Ex: 20 → stops after 20 pairs
                </span>
              </div>

              <div className="param-guide-item">
                <span className="param-guide-name">Check combined pairs</span>
                <span className="param-guide-text">
                  Combines earlier boarding with farther destination stops.
                </span>
                <span className="param-guide-example">
                  Ex: BRC → PALI for an ADI → MJ search
                </span>
              </div>

              <div className="param-guide-item">
                <span className="param-guide-name">Check later boarding</span>
                <span className="param-guide-text">
                  Checks stops ahead on your route. Travel General to that stop, then switch.
                </span>
                <span className="param-guide-example">
                  Ex: MSH → MJ (unreserved ADI → MSH)
                </span>
              </div>
            </div>
          </div>
        </div>
      </details>
    </>
  );

  const renderBestOptionCard = (compact = false) => {
    if (!bestOption || !bestKind) return null;
    const cardTone =
      bestKind === "confirmed" ? "is-confirmed" : bestKind === "rac" ? "is-rac" : "";
    const hasBoardingReminder = bestOption.from_stn !== userFrom;
    const hasAlightingReminder = bestOption.to_stn !== userTo;

    return (
      <article className={`best-card ${cardTone}`}>
        <header className="best-card-header">
          <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
            {renderStatusIcon(bestKind, compact ? 18 : 20)}
            <h3 className="title-md" style={{ color: "inherit" }}>
              {formatStatusLabel(bestOption.status, bestKind)} · Best option
            </h3>
          </div>
          <span className="pill-code">{formatStrategyLabel(bestOption.strategy)}</span>
        </header>

        <div className="best-card-body">
          <div className="best-main-row">
            <div style={{ display: "flex", flexDirection: "column", gap: "4px" }}>
              <div style={{ display: "flex", alignItems: "baseline", gap: "8px" }}>
                <span className={compact ? "mono title-md" : "mono headline-lg"}>
                  {bestOption.from_stn} → {bestOption.to_stn}
                </span>
                <span className="mono body-sm muted-text">
                  {bestOption.extra_km > 0 ? `+${bestOption.extra_km} km` : "0 km"}
                </span>
              </div>
              <p className="mono body-sm muted-text">
                {formatReadableDate(bestOption.journey_date)}
              </p>
            </div>
            <div style={{ textAlign: "right" }}>
              <span className={compact ? "mono title-md" : "mono headline-lg"}>
                ₹{bestOption.fare}
              </span>
              {bestOption.strategy === "later_boarding" ? (
                <p className="body-sm muted-text">+ General ticket</p>
              ) : (
                !compact && <p className="body-sm muted-text">Ticket fare</p>
              )}
            </div>
          </div>

          {(hasBoardingReminder || hasAlightingReminder) && (
            <div className="reminders-grid">
              {hasBoardingReminder && (
                <div className="reminder-box is-primary">
                  <BoardingIcon size={18} />
                  <p>
                    {bestOption.strategy === "later_boarding"
                      ? `Board in General coach at ${userFrom} (buy a separate unreserved ticket to ${bestOption.from_stn}; requires a General coach and time to move to your reserved coach at ${bestOption.from_stn}).`
                      : `Select ${userFrom} as your boarding point while booking.`}
                  </p>
                </div>
              )}
              {hasAlightingReminder && (
                <div className="reminder-box is-neutral">
                  <AlightIcon size={18} />
                  <p>Get down at {userTo}.</p>
                </div>
              )}
            </div>
          )}
        </div>
      </article>
    );
  };

  const renderResultsTable = (compact = false) => {
    if (results.length === 0) return null;
    return (
      <div style={{ display: "flex", flexDirection: "column", gap: "8px" }}>
        <div className="section-heading-row">
          <h3 className="title-md">Other checked pairs</h3>
          {!compact && (
            <span className="body-sm muted-text">
              Sorted: confirmed first, then fare, then extra km
            </span>
          )}
        </div>

        <div className="table-wrap">
          <table className="results-table">
            <thead>
              <tr>
                <th scope="col">Route</th>
                <th scope="col">Date</th>
                <th scope="col">Status</th>
                <th scope="col" className="text-right">
                  Extra km
                </th>
                <th scope="col" className="text-right">
                  Fare
                </th>
                <th scope="col">Type</th>
              </tr>
            </thead>
            <tbody>
              {results.map((r, i) => {
                const k = classifyStatus(r.status);
                return (
                  <tr key={`${r.from_stn}-${r.to_stn}-${i}`}>
                    <td className="mono" style={{ fontWeight: 500 }}>
                      {r.from_stn} → {r.to_stn}
                    </td>
                    <td className="mono body-sm muted-text">
                      {formatReadableDate(r.journey_date)}
                    </td>
                    <td>
                      <span className={`badge badge-${k}`} role="status">
                        {renderStatusIcon(k, 14)}
                        <span>{formatStatusLabel(r.status, k)}</span>
                      </span>
                    </td>
                    <td className="mono body-sm text-right">
                      {r.extra_km > 0 ? `+${r.extra_km} km` : "0 km"}
                    </td>
                    <td className="mono text-right" style={{ fontWeight: 500 }}>
                      ₹{r.fare}
                      {r.strategy === "later_boarding" && (
                        <span className="body-sm muted-text"> + Gen</span>
                      )}
                    </td>
                    <td className="body-sm muted-text">{formatStrategyLabel(r.strategy)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        {!compact && (
          <div
            className="muted-text"
            style={{ display: "flex", alignItems: "center", gap: "6px", padding: "4px" }}
          >
            <InfoIcon size={16} />
            <p className="body-sm">Availability can change. Confirm it before you pay.</p>
          </div>
        )}
      </div>
    );
  };

  return (
    <div className="app-shell">
      {/* Top Bar */}
      <header className="site-header">
        <div className="container topbar">
          <button type="button" className="brand" onClick={handleResetHome}>
            <span className="brand-mark" aria-hidden="true">
              <TrainIcon size={16} />
            </span>
            <span className="brand-title">Speed Lines</span>
          </button>

          <button
            type="button"
            className="btn btn-secondary"
            aria-label="Toggle light and dark theme"
            onClick={() => setTheme((t) => (t === "dark" ? "light" : "dark"))}
          >
            {theme === "dark" ? <SunIcon size={16} /> : <MoonIcon size={16} />}
            <span>{theme === "dark" ? "Light" : "Dark"}</span>
          </button>
        </div>
      </header>

      {hasSearchedTrains && !health?.stand_down && (
        <div className="docked-strip">
          <div className="container">{renderSearchForm(true)}</div>
        </div>
      )}

      {/* Peak Booking Pause (Full-Screen State) */}
      {health?.stand_down ? (
        <main className="container container-narrow home-main">
          <section className="standdown-card" aria-label="Peak booking pause">
            <div className="standdown-icon">
              <ScheduleIcon size={24} />
            </div>
            <h1 className="headline-md">Searches paused during peak booking window</h1>
            <p className="muted-text" style={{ maxWidth: "52ch" }}>
              Live seat checks are paused during{" "}
              <span className="mono">{health.stand_down_window}</span> to avoid overloading
              upstream availability lookups.
            </p>
            {health.resumes_at && (
              <div className="pill-code" style={{ padding: "8px 14px" }}>
                Resumes at {health.resumes_at}
              </div>
            )}
            <button
              type="button"
              className="btn btn-secondary btn-secondary-lg"
              onClick={() => fetchHealth()}
              disabled={checkingHealth}
            >
              <RefreshIcon size={18} />
              <span>{checkingHealth ? "Checking…" : "Check again"}</span>
            </button>
          </section>
        </main>
      ) : !hasSearchedTrains ? (
        /* Screen 4: Desktop Home (Search) */
        <main className="container container-narrow home-main">
          <div className="hero-copy">
            <h1>Find confirmed seats when direct trains are full.</h1>
            <p>
              Pick a train on your route. Speed Lines checks nearby boarding and alighting station
              pairs in order of extra distance and stops at the first confirmed seat.
            </p>
          </div>
          <section className="search-panel" aria-label="Route search">
            {renderSearchForm(false)}
          </section>
        </main>
      ) : (
        /* Screen 1, 2, 3, 5: Two-Column Workspace */
        <main className="container workspace-main">
          {/* Left Column: Selectable Train List */}
          <aside className="train-sidebar" aria-label="Trains on route">
            <div className="section-heading-row">
              <h1 className="title-md">Trains on route</h1>
              <span className="mono body-sm muted-text">
                {loadingTrains ? "Fetching…" : `${trains.length} trains`}
              </span>
            </div>

            {loadingTrains ? (
              <div className="train-list" aria-busy="true">
                {[1, 2, 3].map((idx) => (
                  <div key={idx} className="skeleton-card">
                    <div style={{ display: "flex", justifyContent: "space-between" }}>
                      <div className="skeleton-bar" style={{ width: "64px" }} />
                      <div className="skeleton-bar" style={{ width: "48px" }} />
                    </div>
                    <div className="skeleton-bar" style={{ width: "75%", height: "16px" }} />
                    <div style={{ display: "flex", gap: "6px" }}>
                      <div className="skeleton-bar" style={{ width: "36px", height: "24px" }} />
                      <div className="skeleton-bar" style={{ width: "36px", height: "24px" }} />
                      <div className="skeleton-bar" style={{ width: "36px", height: "24px" }} />
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <div className="train-list">
                {trains.map((t) => {
                  const isActive = selectedTrain?.trainNumber === t.trainNumber;
                  const fromCode = t.fromStnCode || userFrom;
                  const toCode = t.toStnCode || userTo;
                  const routeLine =
                    t.departureTime && t.arrivalTime
                      ? `${fromCode} ${t.departureTime} → ${toCode} ${t.arrivalTime}`
                      : `${fromCode} → ${toCode}`;
                  return (
                    <div
                      key={t.trainNumber}
                      role="button"
                      tabIndex={0}
                      className={`train-card ${isActive ? "is-active" : ""}`}
                      onClick={() => handleSelectTrain(t)}
                      onKeyDown={(e) => {
                        if (e.target !== e.currentTarget) return;
                        if (e.key === "Enter" || e.key === " ") {
                          e.preventDefault();
                          handleSelectTrain(t);
                        }
                      }}
                    >
                      <div className="train-card-top">
                        <span className="mono train-num">{t.trainNumber}</span>
                        <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
                          {t.duration && <span className="mono train-meta">{t.duration}</span>}
                          <button
                            type="button"
                            className="btn btn-secondary"
                            style={{ minHeight: "26px", padding: "2px 8px" }}
                            onClick={(e) => {
                              e.stopPropagation();
                              handleOpenRoute(t);
                            }}
                          >
                            Train route
                          </button>
                        </div>
                      </div>
                      <h2 className="title-md">{t.trainName || "Express"}</h2>
                      <span className="mono train-meta">{routeLine}</span>
                      {t.avlClasses && t.avlClasses.length > 0 && (
                        <div className="class-chips">
                          {t.avlClasses.map((cls) => (
                            <button
                              key={cls}
                              type="button"
                              className={`class-chip ${
                                isActive && travelClass === cls ? "is-selected" : ""
                              }`}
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
                  );
                })}
              </div>
            )}
          </aside>

          {/* Right Area: Desktop Workspace */}
          <section className="workspace-detail workspace-detail-desktop" aria-label="Seat finder">
            {trainError ? (
              <article className="state-card is-danger">
                <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
                  <span style={{ color: "var(--danger)", display: "inline-flex" }}>
                    <ErrorIcon size={20} />
                  </span>
                  <h2 className="title-md">Request failed</h2>
                </div>
                <p className="muted-text">{trainError}</p>
                <div>
                  <button type="button" className="btn btn-primary" onClick={runFetchTrains}>
                    <RefreshIcon size={18} />
                    <span>Retry</span>
                  </button>
                </div>
              </article>
            ) : !loadingTrains && trains.length === 0 ? (
              <article className="state-card">
                <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
                  <span className="muted-text" style={{ display: "inline-flex" }}>
                    <TrainIcon size={20} />
                  </span>
                  <h2 className="title-md">No trains for this route and date</h2>
                </div>
                <p className="muted-text">
                  No direct trains run between {userFrom} and {userTo} on{" "}
                  {formatReadableDate(toCompactDate(dateIso))}. Check the station codes or try an
                  adjacent date.
                </p>
                <div>
                  <button
                    type="button"
                    className="btn btn-secondary btn-secondary-lg"
                    onClick={() => dateInputRef.current?.focus()}
                  >
                    Change date
                  </button>
                </div>
              </article>
            ) : !selectedTrain ? (
              <article className="state-card">
                <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
                  <span style={{ color: "var(--primary)", display: "inline-flex" }}>
                    <TrainIcon size={20} />
                  </span>
                  <h2 className="title-md">Ready to check routes</h2>
                </div>
                <p className="muted-text">
                  Select a train on the left to scan nearby boarding and alighting station pairs.
                </p>
                <div className="pill-code" style={{ alignSelf: "flex-start" }}>
                  {userFrom} → {userTo} · {formatReadableDate(toCompactDate(dateIso))} ·{" "}
                  {travelClass}
                </div>
              </article>
            ) : (
              <>
                {/* Scan Header Panel (while scanning or stopped) */}
                {(searchingSeats || stoppedEarly) && (
                  <div className="panel panel-pad">
                    <div className="scan-header-row">
                      <div className="scan-title-group">
                        <div className="scan-title-line">
                          <span className="mono title-md">{selectedTrain.trainNumber}</span>
                          <h2 className="headline-md">{selectedTrain.trainName}</h2>
                          <span className="pill-code">
                            {travelClass} · {quota}
                          </span>
                        </div>
                        <div className="scan-status-line">
                          <span
                            className={`status-dot ${
                              searchingSeats
                                ? "animate-pulse-node"
                                : stoppedEarly
                                ? "is-stopped"
                                : "is-done"
                            }`}
                            aria-hidden="true"
                          />
                          <span className="mono body-sm muted-text">
                            {searchingSeats
                              ? `Checking ${checkedCount} of ${maxChecksNum}`
                              : `Stopped at ${checkedCount} of ${maxChecksNum}`}
                          </span>
                        </div>
                      </div>

                      {searchingSeats && (
                        <button
                          type="button"
                          className="btn btn-destructive"
                          onClick={handleStopScan}
                        >
                          <StopCircleIcon size={18} />
                          <span>Stop</span>
                        </button>
                      )}
                    </div>

                    <div className="progress-track">
                      <div
                        className="progress-fill"
                        style={{ width: `${Math.max(progressPct, searchingSeats ? 8 : 0)}%` }}
                      />
                    </div>
                  </div>
                )}

                {/* Train Summary Strip when scan finished */}
                {!searchingSeats && !stoppedEarly && (
                  <div
                    style={{
                      display: "flex",
                      flexWrap: "wrap",
                      alignItems: "center",
                      justifyContent: "space-between",
                      gap: "8px",
                      padding: "0 4px",
                    }}
                  >
                    <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
                      <span className="mono title-md">{selectedTrain.trainNumber}</span>
                      <h2 className="headline-md">{selectedTrain.trainName}</h2>
                      <span className="pill-code">
                        {travelClass} · {quota}
                      </span>
                    </div>
                    <span className="mono body-sm muted-text">
                      {checkedCount} pairs checked
                      {bestKind === "confirmed" ? " · Stopped at first confirmed" : ""}
                    </span>
                  </div>
                )}

                {/* Partial Results Banner */}
                {isPartial && (
                  <div className="state-banner-rac" role="status">
                    <WarningIcon size={18} />
                    <span>Search stopped early. These results are incomplete.</span>
                  </div>
                )}

                {/* Request Failed */}
                {seatError && (
                  <article className="state-card is-danger">
                    <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
                      <span style={{ color: "var(--danger)", display: "inline-flex" }}>
                        <ErrorIcon size={20} />
                      </span>
                      <h3 className="title-md">Request failed</h3>
                    </div>
                    <p className="muted-text">{seatError}</p>
                    <div>
                      <button
                        type="button"
                        className="btn btn-primary"
                        onClick={() => handleSelectTrain(selectedTrain)}
                      >
                        <RefreshIcon size={18} />
                        <span>Retry</span>
                      </button>
                    </div>
                  </article>
                )}

                {/* Best Option Card */}
                {renderBestOptionCard(false)}

                {/* No Open Seats Found / Incomplete Empty State */}
                {!searchingSeats && !seatError && results.length === 0 && (
                  <article className="state-card">
                    <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
                      <span className="muted-text" style={{ display: "inline-flex" }}>
                        {isPartial ? <WarningIcon size={20} /> : <CancelIcon size={20} />}
                      </span>
                      <h3 className="title-md">
                        {isPartial ? "Search incomplete" : "No open seats found"}
                      </h3>
                    </div>
                    <p className="muted-text">
                      {isPartial ? (
                        <>
                          Checked <span className="mono">{checkedCount}</span> station{" "}
                          {checkedCount === 1 ? "pair" : "pairs"} on {selectedTrain.trainNumber}{" "}
                          {selectedTrain.trainName} ({travelClass}) before stopping. None of the
                          checked pairs had open seats; remaining pairs were not checked.
                        </>
                      ) : (
                        <>
                          Checked <span className="mono">{checkedCount}</span> station{" "}
                          {checkedCount === 1 ? "pair" : "pairs"} on {selectedTrain.trainNumber}{" "}
                          {selectedTrain.trainName} ({travelClass}). All checked pairs are
                          waitlisted or unavailable.
                        </>
                      )}
                    </p>
                    <p className="body-sm muted-text">
                      {isPartial
                        ? "Retry to resume checking remaining station pairs."
                        : "Try widening Earlier stops or Farther stops in Advanced options."}
                    </p>
                    <div>
                      <button
                        type="button"
                        className="btn btn-secondary btn-secondary-lg"
                        onClick={() =>
                          isPartial ? handleSelectTrain(selectedTrain) : setAdvancedOpen(true)
                        }
                      >
                        {isPartial ? "Retry search" : "Adjust stop limits"}
                      </button>
                    </div>
                  </article>
                )}

                {/* Track Schematic (Horizontal Spine) */}
                {(nodes.length > 0 || searchingSeats) && (
                  <div className="panel">
                    <div className="panel-header">
                      <h3 className="title-md">Track schematic</h3>
                      <span className="body-sm muted-text">
                        Ordered by extra distance from direct route
                      </span>
                    </div>
                    <div className="schematic-scroll">
                      <div className="schematic-track">
                        <div className="schematic-spine" aria-hidden="true" />
                        <ol className="schematic-nodes">
                          {nodes.map((node) => (
                            <li key={node.key} className="schematic-node-item">
                              <div className={`node-circle is-${node.kind}`}>
                                {renderStatusIcon(node.kind, 18)}
                              </div>
                              <div className={`node-card is-${node.kind}`}>
                                <div className="node-card-head">
                                  <span className="mono" style={{ fontWeight: 500 }}>
                                    {node.fromStn} → {node.toStn}
                                  </span>
                                  <span className="mono body-sm muted-text">
                                    {node.extraKm > 0 ? `+${node.extraKm} km` : "0 km"}
                                  </span>
                                </div>
                                <span className={`badge badge-${node.kind}`} role="status">
                                  {renderStatusIcon(node.kind, 14)}
                                  <span>{formatStatusLabel(node.status, node.kind)}</span>
                                </span>
                                <span className="mono body-sm muted-text">
                                  {node.kind === "skipped"
                                    ? node.reason || "Skipped"
                                    : `${node.status} · ₹${node.fare}`}
                                </span>
                              </div>
                            </li>
                          ))}

                          {searchingSeats && (
                            <li className="schematic-node-item">
                              <div className="node-circle is-checking animate-pulse-node">
                                <ProgressActivityIcon size={18} />
                              </div>
                              <div className="node-card is-checking">
                                <div className="node-card-head">
                                  <span className="mono" style={{ fontWeight: 500 }}>
                                    Next pair
                                  </span>
                                </div>
                                <span className="badge badge-checking" role="status">
                                  <ProgressActivityIcon size={14} />
                                  <span>Checking</span>
                                </span>
                                <span className="mono body-sm muted-text">Fetching fare…</span>
                              </div>
                            </li>
                          )}
                        </ol>
                      </div>
                    </div>
                  </div>
                )}

                {/* Other Checked Pairs Table */}
                {renderResultsTable(false)}

                {/* Collapsed Scan Log */}
                {traceLines.length > 0 && (
                  <details className="panel">
                    <summary className="scan-log-summary">
                      <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
                        <ChevronRightIcon size={16} />
                        <span className="title-md">Scan log</span>
                      </div>
                      <span className="mono body-sm muted-text">{traceLines.length} lines</span>
                    </summary>
                    <div className="scan-log-body">
                      {traceLines.map((line, i) => (
                        <p key={i}>{line}</p>
                      ))}
                    </div>
                  </details>
                )}
              </>
            )}
          </section>
        </main>
      )}

      {/* Screen 6: Mobile Live Scan & Results Sheet (<= 860px) */}
      {selectedTrain && !health?.stand_down && (
        <div className="mobile-sheet-backdrop" role="dialog" aria-label="Live scan sheet">
          <header className="mobile-sheet-header">
            <div style={{ display: "flex", flexDirection: "column", gap: "2px" }}>
              <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
                <span className="mono" style={{ fontWeight: 500 }}>
                  {selectedTrain.trainNumber}
                </span>
                <h2 className="title-md">{selectedTrain.trainName}</h2>
              </div>
              <span className="mono body-sm muted-text">
                {searchingSeats
                  ? `Checking ${checkedCount} of ${maxChecksNum}`
                  : `Checked ${checkedCount} pairs`}{" "}
                · {travelClass} · {quota}
              </span>
            </div>
            <button
              type="button"
              className="btn btn-icon"
              aria-label="Close scan sheet"
              onClick={handleCloseSheet}
            >
              <CloseIcon size={20} />
            </button>
          </header>

          <div className="mobile-sheet-body">
            {isPartial && (
              <div className="state-banner-rac" role="status">
                <WarningIcon size={18} />
                <span>Search stopped early. These results are incomplete.</span>
              </div>
            )}

            {seatError && (
              <article className="state-card is-danger">
                <h3 className="title-md">Request failed</h3>
                <p className="muted-text">{seatError}</p>
                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={() => handleSelectTrain(selectedTrain)}
                >
                  <RefreshIcon size={18} />
                  <span>Retry</span>
                </button>
              </article>
            )}

            {renderBestOptionCard(true)}

            {!searchingSeats && !seatError && results.length === 0 && (
              <article className="state-card">
                <h3 className="title-md">
                  {isPartial ? "Search incomplete" : "No open seats found"}
                </h3>
                <p className="body-sm muted-text">
                  {isPartial
                    ? `Checked ${checkedCount} ${checkedCount === 1 ? "pair" : "pairs"} on ${selectedTrain.trainNumber} before stopping. None of the checked pairs had open seats.`
                    : `Checked ${checkedCount} ${checkedCount === 1 ? "pair" : "pairs"} on ${selectedTrain.trainNumber}. All checked pairs are waitlisted or unavailable.`}
                </p>
              </article>
            )}

            {(nodes.length > 0 || searchingSeats) && (
              <section style={{ display: "flex", flexDirection: "column", gap: "8px" }}>
                <h3 className="title-md">Track schematic</h3>
                <div className="vertical-schematic">
                  <div className="vertical-spine" aria-hidden="true" />
                  <ol className="vertical-nodes">
                    {nodes.map((node) => (
                      <li key={node.key} className="vertical-node-item">
                        <span className={`vertical-node-dot is-${node.kind}`}>
                          {renderStatusIcon(node.kind, 14)}
                        </span>
                        <div className={`node-card is-${node.kind}`}>
                          <div className="node-card-head">
                            <span className="mono" style={{ fontWeight: 500 }}>
                              {node.fromStn} → {node.toStn}
                            </span>
                            <span className="mono body-sm muted-text">
                              {node.extraKm > 0 ? `+${node.extraKm} km` : "0 km"}
                              {node.fare > 0 ? ` · ₹${node.fare}` : ""}
                            </span>
                          </div>
                          <span className="body-sm muted-text">
                            {formatStatusLabel(node.status, node.kind)}
                          </span>
                        </div>
                      </li>
                    ))}
                    {searchingSeats && (
                      <li className="vertical-node-item">
                        <span className="vertical-node-dot is-checking animate-pulse-node">
                          <ProgressActivityIcon size={14} />
                        </span>
                        <div className="node-card is-checking">
                          <span className="mono body-sm" style={{ color: "var(--primary)" }}>
                            Checking next pair…
                          </span>
                        </div>
                      </li>
                    )}
                  </ol>
                </div>
              </section>
            )}

            {renderResultsTable(true)}

            <p className="body-sm muted-text">
              Availability can change. Confirm it before you pay.
            </p>

            {traceLines.length > 0 && (
              <details className="panel">
                <summary className="scan-log-summary">
                  <span className="title-md">Scan log</span>
                  <span className="mono body-sm muted-text">{traceLines.length} lines</span>
                </summary>
                <div className="scan-log-body">
                  {traceLines.map((line, i) => (
                    <p key={i}>{line}</p>
                  ))}
                </div>
              </details>
            )}
          </div>

          <footer className="mobile-sheet-footer">
            {searchingSeats ? (
              <button
                type="button"
                className="btn btn-destructive"
                style={{ width: "100%", minHeight: "48px" }}
                onClick={handleStopScan}
              >
                <StopCircleIcon size={20} />
                <span>Stop</span>
              </button>
            ) : (
              <button
                type="button"
                className="btn btn-secondary btn-secondary-lg"
                style={{ width: "100%", minHeight: "48px" }}
                onClick={handleCloseSheet}
              >
                <span>Done</span>
              </button>
            )}
          </footer>
        </div>
      )}

      {/* Footer */}
      <footer className="site-footer">
        <div className="container">
          <p className="body-sm muted-text">
            Unofficial personal project. Not affiliated with any railway or booking portal.
          </p>
        </div>
      </footer>

      {showScrollTop && (
        <button
          type="button"
          className="btn btn-icon scroll-top-btn"
          aria-label="Scroll to top"
          title="Scroll to top"
          onClick={() => window.scrollTo({ top: 0, behavior: "smooth" })}
        >
          <ArrowUpIcon size={20} />
        </button>
      )}

      {routeTrain && (
        <div
          className="route-modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label={`Train route for ${routeTrain.trainNumber}`}
          onClick={() => setRouteTrain(null)}
        >
          <div className="route-modal" onClick={(e) => e.stopPropagation()}>
            <header className="route-modal-header">
              <div style={{ display: "flex", flexDirection: "column", gap: "2px" }}>
                <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
                  <span className="mono title-md">{routeTrain.trainNumber}</span>
                  <h2 className="title-md">{routeTrain.trainName || "Train route"}</h2>
                </div>
                <span className="mono body-sm muted-text">
                  {routeStops.length > 0 ? `${routeStops.length} stops` : "Full schedule"}
                </span>
              </div>
              <button
                type="button"
                className="btn btn-icon"
                aria-label="Close train route"
                onClick={() => setRouteTrain(null)}
              >
                <CloseIcon size={20} />
              </button>
            </header>

            <div className="route-modal-body">
              {loadingRoute ? (
                <p className="mono body-sm muted-text">Loading train route…</p>
              ) : routeError ? (
                <div className="state-card is-danger">
                  <p className="muted-text">{routeError}</p>
                  <div>
                    <button
                      type="button"
                      className="btn btn-primary"
                      onClick={() => handleOpenRoute(routeTrain)}
                    >
                      <RefreshIcon size={18} />
                      <span>Retry</span>
                    </button>
                  </div>
                </div>
              ) : (
                <ol className="route-stop-list">
                  {routeStops.map((s, idx) => {
                    const isOrigin = s.code === userFrom;
                    const isDest = s.code === userTo;
                    return (
                      <li
                        key={`${s.code}-${idx}`}
                        className={`route-stop-row ${
                          isOrigin || isDest ? "is-endpoint" : ""
                        } ${!s.active ? "is-inactive" : ""}`}
                      >
                        <div style={{ display: "flex", alignItems: "center", gap: "8px", minWidth: 0 }}>
                          <span className="mono route-stop-code">{s.code}</span>
                          <span className="route-stop-name">{s.name}</span>
                          {isOrigin && <span className="badge badge-checking">From</span>}
                          {isDest && <span className="badge badge-confirmed">To</span>}
                          {s.boarding_disabled && (
                            <span className="badge badge-skipped">No boarding</span>
                          )}
                        </div>
                        <span className="mono body-sm muted-text" style={{ flexShrink: 0 }}>
                          {s.distance} km · Day {s.day_count}
                        </span>
                      </li>
                    );
                  })}
                </ol>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
