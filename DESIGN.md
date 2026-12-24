# Design System — Speed Lines (Railway Seat Finder)

Adopted from `speed_lines_design_system.md` (**Track Schematic**, `Operate` mode).

## Colors

- **Primary (`--accent`):** `#1D4ED8` (light) / `#3B82F6` (dark); soft `#EFF6FF` / `#17253B`
- **Confirmed (`--confirmed`):** `#0F7B45`, soft `#E7F5ED`
- **RAC (`--rac`):** `#B45309`, soft `#FEF3C7`
- **Danger (`--danger`):** `#B91C1C`, soft `#FEE2E2`
- **Light Surfaces:** canvas `#FFFFFF`, surface `#FFFFFF`, rail `#F8FAFC`, ink `#0F172A`, muted `#475569`, hairline `#E2E8F0`, strong `#CBD5E1`
- **Dark Surfaces:** canvas `#0F172A`, surface `#1A1C1F`, rail `#141619`, ink `#F8FAFC`, muted `#AAABAF`, hairline `#2F3034`, strong `#45474A`

## Typography

- **UI sans:** `Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif` (`14px` base)
- **Data & codes:** `"JetBrains Mono", ui-monospace, SFMono-Regular, Menlo, Consolas, monospace` with `tabular-nums`

## Layout, Shapes & Elevation

- **Flat Low-Contrast Outlines:** `1px solid` hairline borders, zero decorative shadows or gradients.
- **Radii:** `10px` panels/cards/sheets, `6px` inputs/buttons/chips, `9999px` schematic track nodes & status dots.
- **Background:** `24px × 24px` drafting grid (`rgba(20, 22, 25, 0.045)` light, `rgba(248, 250, 252, 0.04)` dark).
- **Motion:** `100ms ease-out` state changes, `220ms cubic-bezier(0.2, 0, 0, 1)` mobile sheet enter, `prefers-reduced-motion` respected.
