import { describe, test, expect, mock, beforeAll } from "bun:test";
import type { Hono } from "hono";

process.env.API_KEYS_WHITELIST = "test-key";

mock.module("./services/sessions.service", () => ({
  default: {
    getSessions: mock(async () => ({
      start_date: "2026-01-15",
      end_date: "2026-01-15",
      sessions: [],
      rows: [],
    })),
    getAverageDuration: mock(async () => 0),
    getCurrentSession: mock(async () => null),
  },
  buildSessions: () => [],
}));

let app: Hono;

beforeAll(async () => {
  app = (await import("./index")).default;
});

describe("app wiring for /sessions", () => {
  test("rejects unauthenticated requests with 401", async () => {
    const res = await app.request("/sessions");
    expect(res.status).toBe(401);
  });

  test("rejects unauthenticated /sessions/avg-duration with 401", async () => {
    const res = await app.request("/sessions/avg-duration");
    expect(res.status).toBe(401);
  });

  test("rejects unauthenticated /sessions/today with 401", async () => {
    const res = await app.request("/sessions/today");
    expect(res.status).toBe(401);
  });

  test("rejects unauthenticated /sessions/current with 401", async () => {
    const res = await app.request("/sessions/current");
    expect(res.status).toBe(401);
  });

  test("reaches the handler with a valid x-api-key (400 on bad date, not 401)", async () => {
    const res = await app.request("/sessions?start_date=nope", {
      headers: { "x-api-key": "test-key" },
    });
    expect(res.status).toBe(400);
  });
});
