# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Stack

React / Vite frontend + FastAPI backend (end-to-end local web app with live streaming UI).

## Users

Individual travelers on Indian railways looking for confirmed (`AVAILABLE` / `CURR_AVBL`) or `RAC` seats when a direct search shows waitlisted or unavailable.

## Product Purpose

Help a traveler find bookable seats on a chosen train by checking the direct route first and then scanning nearby earlier-boarding or extended-destination stations, sorted by extra distance and fare.

## Positioning

Local, zero-login, single-train-at-a-time alternate-station seat finder that reuses a single local browser session and stops as soon as a confirmed seat is found.

## Operating Context

- Local two-step workflow:
  1. Enter date of journey (`YYYYMMDD`), boarding station (`src`), destination (`dest`), and class (`travel_class`), with secondary options (`quota`, `max_prev_stops`, `max_next_stops`, `allow_both`) tucked under a collapsible Advanced toggle.
  2. Pick one train from the fetched train list, then watch station-by-station availability stream live until a confirmed seat is found or candidates finish.
- Runs locally on the user's machine with no authentication, sign-up, or database.

## Capabilities and Constraints

- Backend exposes `GET /api/trains` and an SSE streaming endpoint for `SeatFinderService.find_seats_for_train` backed by a single-worker `BrowserClient` lifecycle.
- Preserves partial results and surfaces a clear incomplete warning if rate-limited (`403`/`429`) or blocked.
- Upstream portal names/branding must not appear in user-facing copy or project naming (`Railway Seat Finder`).

## Brand Commitments

- Name: `Railway Seat Finder`
- Plain, direct English; no emojis.

## Product Principles

- Keep the primary flow fast and focused: four core inputs, pick one train, see live progress and ranked results.
- Show explicit skip/incomplete reasons so "no seats" is never confused with "nothing was checked."
- Keep secondary controls out of the primary path behind an Advanced toggle.
