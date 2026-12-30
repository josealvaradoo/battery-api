# Tasks — 003 Sessions Endpoint

- [x] T1 (FR-3, FR-4): `GrowattService.getHistoricalData` + mapper tests — `src/services/growatt.service.ts`
- [x] T2 (FR-5, FR-6): `SessionsService.buildSessions/getSessions` + classifier tests — `src/services/sessions.service.ts`
- [x] T3 (FR-1, FR-2, FR-7, FR-8): `GET /sessions` handler + validation/502 tests — `src/handlers/sessions.ts`
- [x] T4 (FR-9): auth mount in `src/index.ts` + 401 integration test
- [x] T5: `docs/http/sessions.http` + `CHANGELOG.md` 0.6.0
- [x] T6: full `bun test` + `bun run build`, atomic commits on `feature/sessions`

Slice boundary: 787 authored lines across 3 commits on feature/sessions (tests+specs included); exceeds the ~400-line review slice guideline.
- [x] T7 (FR-11, FR-12): GET /sessions/avg-duration + Memory expiry fix — commits 74f5ed5, 4fb1ca4
