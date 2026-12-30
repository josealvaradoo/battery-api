# 003 Sessions Endpoint

## Summary

Add `GET /sessions`, which queries Growatt's V4 historical API
(`POST /queryHistoricalData`, one `date` per call) for a date range and
returns the 5-minute rows reduced to `time` / `output` / `input` plus the
detected outage sessions ("sesiones"): periods where the battery feeds the
home because street power is cut.

## User Stories

- As a homeowner, I want `GET /sessions` to return today's rows by default, so that I can see whether there was an outage today without passing dates.
- As a homeowner, I want to pass `start_date` and `end_date` to inspect past days (up to 7 days), so that I can compare outage windows across days.
- As a homeowner, I want each session to carry its `registry` rows, so that I can see exactly when the battery took over and when power returned.

## Functional Requirements

- FR-1: The system shall expose `GET /sessions`. Without query params it shall query today only, using the server's local timezone. With only one of `start_date`/`end_date` given, the other shall mirror the given value.
- FR-2: Dates shall be `YYYY-MM-DD` real calendar dates, `start_date <= end_date`, spanning at most 7 days inclusive, and `end_date` shall not be later than tomorrow (server local date). Violations shall return HTTP 400 `{ "error": string }`.
- FR-3: The system shall fetch one day per Growatt call (`POST {GROWATT_URL}/queryHistoricalData` with `deviceSn`, `deviceType`, `date`, sequential calls in ascending date order) and merge all days into one sorted, de-duplicated (by date + time, last wins) row set.
- FR-4: Each row shall be `{ "time": "HH:mm", "output": number, "input": number }` in the top-level `rows` array. `output` is home consumption (W) and `input` is grid import (W). Confirmed against a live storage payload (2026-12-29, 1,177 one-minute rows): this device returns camelCase `outPutPower`/`pAcInPut` (never the snake_case fields from the generic V4 doc model, kept as fallbacks); on that day `pAcInPut > 0` in 925 rows and `outPutPower > 0` in the complementary 252. Missing/null values map to `0`. Growatt returns one row per minute for this device, so `rows` has minute granularity.
- FR-5: A row is an outage row when `output > 0`. A session is a maximal run of outage rows; a new session starts when the gap between the previous outage row and the next outage row is >= 60 minutes (exactly 60 splits). Sessions crossing midnight are a single session with different `start_date`/`end_date`.
- FR-6: Each session shall be `{ start_time, end_time, registry, start_date, end_date }` where times are `HH:mm`, `registry` contains only the session's outage rows (`{time, output, input}`), and `end_time` is the last outage row's time — or `null` when the session touches the end of the queried range (still ongoing).
- FR-7: The response shall be HTTP 200 `{ "data": { start_date, end_date, sessions, rows } }`. A day with no Growatt rows yields empty `rows`/`sessions` for that day, still HTTP 200. The query param `rows=no` shall return `rows: []` (sessions still computed and returned); any other/absent value returns the rows.
- FR-8: Non-OK Growatt responses, Growatt `error_code != 0`, or network failures shall return HTTP 502 `{ "error": string }`.
- FR-9: The endpoint shall use the same authentication as `/status` (`x-api-key`, `Authorization: Bearer`, or GET `?apiKey=`), mounted in `src/index.ts` before the route. Unauthenticated requests return HTTP 401.
- FR-10: No caching shall be introduced for `GET /sessions` rows/sessions themselves (the avg-duration cache in FR-12 is the sole exception). All types live in `src/lib/sessions/type.ts` with no `any`; business logic lives in services, the handler only parses/validates/delegates/responds.
- FR-11: The system shall expose `GET /sessions/avg-duration` returning HTTP 200 `{ "data": { "avg_duration": number } }`. It shall cover the last 7 complete days in server local time (today-7..yesterday), take each session's duration as its `registry` row count (one row ≈ one minute), and compute the duration-weighted average `Σ(d*d)/Σd`, rounded with `Math.round`. No sessions → `0`. Upstream failures shall return HTTP 502 `{ "error": string }`.
- FR-12: The average-duration result shall be cached in `Memory` under key `sessions-avg-duration` with a 7-day TTL. A cache hit shall return without calling Growatt; an expired entry shall be recomputed. Errors shall not be cached (they return 502 instead).

## Acceptance Criteria (examples)

- ShineWiFi fixture (2026-01-15): rows 10:00-10:20 with `output 0` → not outage; 10:25 `output 232.60` → session starts 10:25.
- Gap 59 min between outage rows → same session; gap 60 min → new session.
- `start_date=2026-01-15&end_date=2026-01-22` (8 days) → 400. `end_date` past tomorrow → 400. `2026-02-30` → 400. `start_date > end_date` → 400.

## Out of Scope

- Caching historical days; live-data confirmation of the inferred field mapping (smoke test pending, credentials are the operator's); bot consumption of `/sessions`; persistence/history store.
