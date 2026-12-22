# Design System — Speed Lines (Railway Seat Finder)

## Visual World

**Track Schematic** (`Operate` mode): a calm, daylight-first transit schematic modeled on printed railway timetables and station track diagrams.

## Palette & Surfaces

- `--bg-canvas`: `#FFFFFF` with a subtle `24px × 24px` drafting grid (`rgba(20, 22, 25, 0.045)`)
- `--bg-surface`: `#FFFFFF` (panels and inputs)
- `--bg-rail`: `#F8FAFC` (panel headers and secondary strip)
- `--border-hairline`: `#E2E8F0`
- `--border-strong`: `#CBD5E1`
- `--ink`: `#141619`
- `--ink-muted`: `#475569`

### Semantic Status & Action

- Primary action (light / dark): `--accent` `#1D4ED8` / `#3B82F6`, `--accent-soft` `#EFF6FF` / `rgba(59, 130, 246, 0.15)`
- Confirmed (`AVAILABLE` / `CURR_AVBL`): `--confirmed` `#0F7B45` / `--confirmed-soft` `#E7F5ED`
- Waitlisted / RAC (`RAC`): `--rac` `#B45309` / `--rac-soft` `#FEF3C7`
- Error / Blocked: `--danger` `#B91C1C` / `--danger-soft` `#FEE2E2`

## Typography

- UI sans: `Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif` (`14px` base, `1.5` line-height)
- Data & codes: `"JetBrains Mono", ui-monospace, SFMono-Regular, Menlo, Consolas, monospace` with `font-variant-numeric: tabular-nums` for station codes, train numbers, dates, fares, and extra km.

## Layout & Components

- **Search strip:** 4 primary controls (`From`, `To`, `Journey Date`, `Class`) + `Find Trains` button; secondary controls (`Quota`, `Earlier Stops`, `Extended Stops`, `Max Checks / Train`, `Allow combined pairs`) live inside a collapsible `Advanced Options` disclosure.
- **Two-column workspace:** `340px` selectable train list on the left (`1fr` below `860px`); live `Track Schematic` horizontal station spine + ranked results table + live scan trace on the right.
- **Elevation:** Flat `1px solid var(--border-hairline)` borders with `10px` panel radius and `6px` control radius; no decorative shadows or gradients.
- **Browser surfaces:** Styled `::selection`, `2px solid var(--accent)` `:focus-visible`, `caret-color: var(--accent)`, and thin custom scrollbars.
