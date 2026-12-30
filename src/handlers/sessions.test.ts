import { describe, test, expect, mock, beforeEach } from "bun:test";
import type { SessionsData } from "../lib/sessions/type";

const sample: SessionsData = {
  start_date: "2026-01-15",
  end_date: "2026-01-15",
  sessions: [
    {
      start_time: "10:25",
      end_time: "10:40",
      registry: [{ time: "10:25", output: 227.2, input: 5.4 }],
      start_date: "2026-01-15",
      end_date: "2026-01-15",
    },
  ],
  rows: [{ time: "10:25", output: 227.2, input: 5.4 }],
};

const mockGetSessions = mock(async (): Promise<SessionsData> => sample);
const mockGetAverage = mock(async (): Promise<number> => 180);
const mockGetCurrent = mock(async (): Promise<unknown> => ({
  start_date: "2026-01-15",
  end_date: "2026-01-16",
  start_time: "23:55",
  end_time: "00:10",
  duration: 45,
  expected_recovery_time: "01:55",
}));

mock.module("../services/sessions.service", () => ({
  default: {
    getSessions: mockGetSessions,
    getAverageDuration: mockGetAverage,
    getCurrentSession: mockGetCurrent,
  },
  buildSessions: () => [],
}));

import { sessions } from "./sessions";

const fmt = (d: Date): string =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const today = fmt(new Date());
const tomorrowPlus = (days: number): string => {
  const d = new Date();
  d.setDate(d.getDate() + days);
  return fmt(d);
};

describe("GET /sessions", () => {
  beforeEach(() => {
    mockGetSessions.mockClear();
    mockGetSessions.mockResolvedValue(sample);
    mockGetAverage.mockClear();
    mockGetAverage.mockResolvedValue(180);
    mockGetCurrent.mockClear();
    mockGetCurrent.mockResolvedValue({
      start_date: "2026-01-15",
      end_date: "2026-01-16",
      start_time: "23:55",
      end_time: "00:10",
      duration: 45,
      expected_recovery_time: "01:55",
    });
  });

  test("defaults to today (server local TZ) when no params given", async () => {
    const res = await sessions.request("/");
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(mockGetSessions).toHaveBeenCalledWith(today, today);
    expect(body.data).toEqual(sample);
  });

  test("passes an explicit valid range through", async () => {
    const res = await sessions.request("/?start_date=2026-01-14&end_date=2026-01-15");
    expect(res.status).toBe(200);
    expect(mockGetSessions).toHaveBeenCalledWith("2026-01-14", "2026-01-15");
  });

  test("rows=no empties rows but keeps the sessions", async () => {
    const res = await sessions.request("/?start_date=2026-01-15&rows=no");
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(mockGetSessions).toHaveBeenCalledWith("2026-01-15", "2026-01-15");
    expect(body.data.rows).toEqual([]);
    expect(body.data.sessions).toEqual(sample.sessions);
  });

  test("rows=yes (and any other value) keeps rows", async () => {
    const res = await sessions.request("/?rows=yes");
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(body.data.rows).toEqual(sample.rows);
  });

  test("mirrors a single given date to the other param", async () => {
    const res = await sessions.request("/?start_date=2026-01-15");
    expect(res.status).toBe(200);
    expect(mockGetSessions).toHaveBeenCalledWith("2026-01-15", "2026-01-15");
  });

  test("returns 200 with empty arrays when upstream has no data", async () => {
    mockGetSessions.mockResolvedValueOnce({
      start_date: "2026-01-15",
      end_date: "2026-01-15",
      sessions: [],
      rows: [],
    });
    const res = await sessions.request("/?start_date=2026-01-15&end_date=2026-01-15");
    const body = await res.json();
    expect(res.status).toBe(200);
    expect(body.data.rows).toEqual([]);
    expect(body.data.sessions).toEqual([]);
  });

  test.each([
    ["malformed date", "/?start_date=2026/01/15"],
    ["impossible date 2026-02-30", "/?start_date=2026-02-30&end_date=2026-02-30"],
    ["start after end", "/?start_date=2026-01-16&end_date=2026-01-15"],
    ["range over 7 days", "/?start_date=2026-01-15&end_date=2026-01-22"],
    ["end beyond tomorrow", `/?start_date=${tomorrowPlus(2)}&end_date=${tomorrowPlus(2)}`],
  ])("returns 400 for %s and does not call the service", async (_label, path) => {
    const res = await sessions.request(path);
    const body = await res.json();
    expect(res.status).toBe(400);
    expect(typeof body.error).toBe("string");
    expect(mockGetSessions).not.toHaveBeenCalled();
  });

  test("allows a range ending tomorrow and spanning exactly 7 days", async () => {
    const end = tomorrowPlus(1);
    const d = new Date();
    d.setDate(d.getDate() - 5);
    const res = await sessions.request(`/?start_date=${fmt(d)}&end_date=${end}`);
    expect(res.status).toBe(200);
    expect(mockGetSessions).toHaveBeenCalledWith(fmt(d), end);
  });

  test("GET /avg-duration returns the average duration in minutes", async () => {
    const res = await sessions.request("/avg-duration");
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(body.data).toEqual({ avg_duration: 180 });
    expect(mockGetAverage).toHaveBeenCalledTimes(1);
  });

  test("GET /avg-duration returns 502 when the service throws", async () => {
    mockGetAverage.mockRejectedValueOnce(new Error("Failed to fetch data"));
    const res = await sessions.request("/avg-duration");
    const body = await res.json();

    expect(res.status).toBe(502);
    expect(body.error).toBe("Failed to fetch data");
  });

  test("GET /today queries only today (server local TZ), no params needed", async () => {
    const res = await sessions.request("/today");
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(mockGetSessions).toHaveBeenCalledWith(today, today);
    expect(body.data).toEqual(sample);
  });

  test("GET /today honours rows=no", async () => {
    const res = await sessions.request("/today?rows=no");
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(body.data.rows).toEqual([]);
    expect(body.data.sessions).toEqual(sample.sessions);
  });

  test("GET /today returns 502 when the service throws", async () => {
    mockGetSessions.mockRejectedValueOnce(new Error("Failed to fetch data"));
    const res = await sessions.request("/today");
    const body = await res.json();

    expect(res.status).toBe(502);
    expect(body.error).toBe("Failed to fetch data");
  });

  test("GET /current returns the ongoing session", async () => {
    const res = await sessions.request("/current");
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(body.data).toEqual({
      start_date: "2026-01-15",
      end_date: "2026-01-16",
      start_time: "23:55",
      end_time: "00:10",
      duration: 45,
      expected_recovery_time: "01:55",
    });
    expect(mockGetCurrent).toHaveBeenCalledTimes(1);
  });

  test("GET /current returns data null when no session is ongoing", async () => {
    mockGetCurrent.mockResolvedValueOnce(null);
    const res = await sessions.request("/current");
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(body.data).toBeNull();
  });

  test("GET /current returns 502 when the service throws", async () => {
    mockGetCurrent.mockRejectedValueOnce(new Error("Failed to fetch data"));
    const res = await sessions.request("/current");
    const body = await res.json();

    expect(res.status).toBe(502);
    expect(body.error).toBe("Failed to fetch data");
  });

  test("returns 502 when the upstream service throws", async () => {
    mockGetSessions.mockRejectedValueOnce(new Error("Failed to fetch data"));
    const res = await sessions.request("/");
    const body = await res.json();
    expect(res.status).toBe(502);
    expect(body.error).toBe("Failed to fetch data");
  });
});
