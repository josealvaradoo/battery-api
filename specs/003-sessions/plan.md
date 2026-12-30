# Plan — 003 Sessions Endpoint

1. Branch `feature/sessions` from `main`; selective `git add` only (working tree had unrelated deletions/untracked files, left untouched).
2. RED tests first: `growatt.service` historical mapper (+ `get()` regression), pure session classifier in `sessions.service`, handler validation/502/200-empty, auth mount in `index.ts`.
3. `src/lib/sessions/type.ts`: `SessionRow`, `OutageSession`, `SessionsData`, `HistoricalRecord`.
4. `GrowattService.getHistoricalData(date)`: POST V4 `queryHistoricalData`, sequential per-day, `error_code != 0` throws, null fields → 0, inferred mapping `output = pac_to_local_load ?? plocal_load_total`, `input = pac_to_user_total`.
5. `SessionsService`: `getSessions(start,end)` merges days; `buildSessions(records)` sorts/de-dupes, outage = `output > 0`, split on gap >= 60 min between outage rows, ongoing session → `end_time: null`.
6. `handlers/sessions.ts`: default today (server local TZ), one-param mirror, 400 validation, 502 upstream; wire `authenticate` + route in `src/index.ts` mirroring `/status/*`.
7. Docs: `docs/http/sessions.http` (redacted placeholders), `CHANGELOG.md` 0.6.0 per `docs/skills/changelog`.
8. Verify: `bun test`, `bun run build`. Commits per `docs/skills/git-workflow` (`feat:`/`docs:`, English, <50 chars).

Risks: V4 rate limit (1 call / 5 min per local docs) can make multi-day ranges fail upstream → surfaced as 502; field mapping inferred from https://docs.growatt.toronquey.top/, pending live smoke.
