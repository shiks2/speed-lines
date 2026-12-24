import { useMemo, useRef, useState } from "react";
import stationsData from "./data/stations.json";

export interface Station {
  code: string;
  name: string;
}

const STATIONS = stationsData as Station[];
const STATION_BY_CODE = new Map<string, Station>(
  STATIONS.map((s) => [s.code.toUpperCase(), s])
);

interface StationInputProps {
  id: string;
  label: string;
  value: string;
  placeholder?: string;
  onChange: (code: string) => void;
}

export function StationInput({
  id,
  label,
  value,
  placeholder,
  onChange,
}: StationInputProps) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState<string | null>(null);
  const [activeIdx, setActiveIdx] = useState(0);
  const inputRef = useRef<HTMLInputElement | null>(null);

  const selectedStation = STATION_BY_CODE.get(value.trim().toUpperCase());
  const displayValue =
    query !== null
      ? query
      : selectedStation
      ? `${selectedStation.code} · ${selectedStation.name}`
      : value;

  const matches = useMemo(() => {
    const q = (query ?? value).trim().toUpperCase();
    if (!q) return STATIONS.slice(0, 25);
    const prefixCode: Station[] = [];
    const contains: Station[] = [];
    for (const s of STATIONS) {
      const code = s.code.toUpperCase();
      const name = s.name.toUpperCase();
      if (code.startsWith(q)) {
        prefixCode.push(s);
      } else if (code.includes(q) || name.includes(q)) {
        contains.push(s);
      }
      if (prefixCode.length >= 25 && contains.length >= 25) break;
    }
    return [...prefixCode, ...contains].slice(0, 25);
  }, [query, value]);

  function selectStation(s: Station) {
    onChange(s.code.toUpperCase());
    setQuery(null);
    setOpen(false);
  }

  return (
    <div className="field station-combobox">
      <label htmlFor={id} className="field-label">
        {label}
      </label>
      <input
        ref={inputRef}
        id={id}
        type="text"
        className="field-input"
        role="combobox"
        aria-expanded={open}
        aria-controls={`${id}-listbox`}
        aria-autocomplete="list"
        autoComplete="off"
        placeholder={placeholder}
        value={displayValue}
        onFocus={(e) => {
          setQuery(value);
          setActiveIdx(0);
          setOpen(true);
          requestAnimationFrame(() => e.target.select());
        }}
        onChange={(e) => {
          const next = e.target.value.toUpperCase();
          setQuery(next);
          setActiveIdx(0);
          setOpen(true);
          // Keep raw code synced in case user types a code not in the list
          const codePart = next.split("·")[0].trim();
          if (codePart) onChange(codePart);
        }}
        onBlur={() => {
          setOpen(false);
          setQuery(null);
        }}
        onKeyDown={(e) => {
          if (!open && (e.key === "ArrowDown" || e.key === "ArrowUp")) {
            setOpen(true);
            return;
          }
          if (!open) return;
          if (e.key === "ArrowDown") {
            e.preventDefault();
            setActiveIdx((i) => Math.min(i + 1, Math.max(0, matches.length - 1)));
          } else if (e.key === "ArrowUp") {
            e.preventDefault();
            setActiveIdx((i) => Math.max(0, i - 1));
          } else if (e.key === "Enter" && matches[activeIdx]) {
            e.preventDefault();
            selectStation(matches[activeIdx]);
          } else if (e.key === "Escape") {
            setOpen(false);
            setQuery(null);
            inputRef.current?.blur();
          }
        }}
        required
      />

      {open && matches.length > 0 && (
        <ul id={`${id}-listbox`} role="listbox" className="station-dropdown">
          {matches.map((s, idx) => (
            <li
              key={`${s.code}-${s.name}`}
              role="option"
              aria-selected={s.code === value}
              className={`station-option ${idx === activeIdx ? "is-active" : ""}`}
              onMouseDown={(e) => {
                e.preventDefault();
                selectStation(s);
              }}
              onMouseEnter={() => setActiveIdx(idx)}
            >
              <span className="mono station-option-code">{s.code}</span>
              <span className="station-option-name">{s.name}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
