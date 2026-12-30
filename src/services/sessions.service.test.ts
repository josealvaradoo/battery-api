import { describe, test, expect, mock, beforeEach } from "bun:test";
import type { HistoricalRecord } from "../lib/sessions/type";

const byDate: Record<string, HistoricalRecord[]> = {};
const mockHistorical = mock(async (date: string): Promise<HistoricalRecord[]> => byDate[date] ?? []);

mock.module("./growatt.service", () => ({
  default: { getHistoricalData: mockHistorical, get: mock(async () => ({})) },
}));

import SessionsService, { buildSessions } from "./sessions.service";
import Memory from "../helpers/memory";

const rec = (date: string, time: string, output: number, input = 0): HistoricalRecord => ({
  date,
  time,
  output,
  input,
});

// ShineWiFi fixture from the request: consumption 0 until 10:25, then > 0.
const shineWifi: HistoricalRecord[] = [
  rec("2026-01-15", "10:00:00", 0, 27.6),
  rec("2026-01-15", "10:20:00", 0, 27.4),
  rec("2026-01-15", "10:25:00", 227.2, 5.4),
  rec("2026-01-15", "10:30:00", 541.6, 0),
  rec("2026-01-15", "10:40:00", 589.8, 0),
  rec("2026-01-15", "10:45:00", 0, 30),
];

describe("buildSessions", () => {
  test("detects the ShineWiFi outage: output > 0 rows only in registry", () => {
    const sessions = buildSessions(shineWifi);

    expect(sessions).toHaveLength(1);
    expect(sessions[0].start_time).toBe("10:25");
    expect(sessions[0].end_time).toBe("10:40");
    expect(sessions[0].start_date).toBe("2026-01-15");
    expect(sessions[0].end_date).toBe("2026-01-15");
    expect(sessions[0].registry).toEqual([
      { time: "10:25", output: 227.2, input: 5.4 },
      { time: "10:30", output: 541.6, input: 0 },
      { time: "10:40", output: 589.8, input: 0 },
    ]);
  });

  test("returns [] when there is no outage", () => {
    expect(buildSessions([rec("2026-01-15", "08:00:00", 0, 27)])).toEqual([]);
    expect(buildSessions([])).toEqual([]);
  });

  test("gap of 59 min keeps one session; 60 min splits", () => {
    const same = buildSessions([
      rec("2026-01-15", "10:00:00", 100),
      rec("2026-01-15", "10:59:00", 100),
      rec("2026-01-15", "11:05:00", 0, 10),
    ]);
    expect(same).toHaveLength(1);

    const split = buildSessions([
      rec("2026-01-15", "10:00:00", 100),
      rec("2026-01-15", "11:00:00", 100),
      rec("2026-01-15", "11:05:00", 0, 10),
    ]);
    expect(split).toHaveLength(2);
    expect(split[0].end_time).toBe("10:00");
    expect(split[1].start_time).toBe("11:00");
  });

  test("session still ongoing at range end has end_time null", () => {
    const sessions = buildSessions([
      rec("2026-01-15", "10:00:00", 0, 27),
      rec("2026-01-15", "10:05:00", 300, 0),
    ]);
    expect(sessions[0].end_time).toBeNull();
    expect(sessions[0].end_date).toBe("2026-01-15");
  });

  test("outage crossing midnight is one session spanning two dates", () => {
    const sessions = buildSessions([
      rec("2026-01-15", "23:55:00", 200, 0),
      rec("2026-01-16", "00:05:00", 210, 0),
      rec("2026-01-16", "00:10:00", 0, 25),
    ]);
    expect(sessions).toHaveLength(1);
    expect(sessions[0].start_date).toBe("2026-01-15");
    expect(sessions[0].end_date).toBe("2026-01-16");
    expect(sessions[0].start_time).toBe("23:55");
    expect(sessions[0].end_time).toBe("00:05");
  });

  test("sorts unsorted records and de-duplicates by date+time (last wins)", () => {
    const sessions = buildSessions([
      rec("2026-01-15", "10:05:00", 300, 0),
      rec("2026-01-15", "10:00:00", 100, 0),
      rec("2026-01-15", "10:05:00", 999, 0),
      rec("2026-01-15", "10:10:00", 0, 20),
    ]);
    expect(sessions[0].registry.map((r) => r.output)).toEqual([100, 999]);
  });
});

describe("SessionsService.getSessions", () => {
  beforeEach(() => {
    mockHistorical.mockClear();
    for (const k of Object.keys(byDate)) delete byDate[k];
  });

  test("fetches each day sequentially and merges rows sorted across days", async () => {
    byDate["2026-01-14"] = [rec("2026-01-14", "23:55:00", 200, 0)];
    byDate["2026-01-15"] = [rec("2026-01-15", "00:05:00", 210, 0), rec("2026-01-15", "00:10:00", 0, 25)];

    const data = await SessionsService.getSessions("2026-01-14", "2026-01-15");

    expect(mockHistorical.mock.calls.map((c) => c[0])).toEqual(["2026-01-14", "2026-01-15"]);
    expect(data.start_date).toBe("2026-01-14");
    expect(data.end_date).toBe("2026-01-15");
    expect(data.rows).toEqual([
      { time: "23:55", output: 200, input: 0 },
      { time: "00:05", output: 210, input: 0 },
      { time: "00:10", output: 0, input: 25 },
    ]);
    expect(data.sessions).toHaveLength(1);
    expect(data.sessions[0].start_date).toBe("2026-01-14");
    expect(data.sessions[0].end_date).toBe("2026-01-15");
  });

  // --- getAverageDuration (last 7 complete days: today-7 .. yesterday) ---

  const fmtLocal = (d: Date): string =>
    `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  const dayOffset = (days: number): string => {
    const d = new Date();
    d.setDate(d.getDate() + days);
    return fmtLocal(d);
  };
  const minutes = (date: string, count: number): HistoricalRecord[] =>
    Array.from({ length: count }, (_, i) =>
      rec(date, `10:${String(i).padStart(2, "0")}:00`, 100),
    );

  test("weighted average of session durations over today-7..yesterday, then cached", async () => {
    Memory.getInstance().delete("sessions-avg-duration");
    byDate[dayOffset(-6)] = minutes(dayOffset(-6), 10);
    byDate[dayOffset(-1)] = minutes(dayOffset(-1), 20);

    // Σd²/Σd = (100+400)/30 = 16.67 → 17 (simple mean would be 15)
    await expect(SessionsService.getAverageDuration()).resolves.toBe(17);
    expect(mockHistorical.mock.calls.map((c) => c[0])).toEqual([
      dayOffset(-7), dayOffset(-6), dayOffset(-5), dayOffset(-4),
      dayOffset(-3), dayOffset(-2), dayOffset(-1),
    ]);

    mockHistorical.mockClear();
    await expect(SessionsService.getAverageDuration()).resolves.toBe(17);
    expect(mockHistorical).not.toHaveBeenCalled();
  });

  test("expired cache entry is recomputed", async () => {
    byDate[dayOffset(-1)] = minutes(dayOffset(-1), 4);
    Memory.getInstance().set("sessions-avg-duration", 999, -1);
    mockHistorical.mockClear();

    await expect(SessionsService.getAverageDuration()).resolves.toBe(4);
    expect(mockHistorical).toHaveBeenCalledTimes(7);
  });

  test("returns 0 when there are no sessions in range (and caches it)", async () => {
    Memory.getInstance().delete("sessions-avg-duration");
    for (const k of Object.keys(byDate)) delete byDate[k];

    await expect(SessionsService.getAverageDuration()).resolves.toBe(0);
    mockHistorical.mockClear();
    await expect(SessionsService.getAverageDuration()).resolves.toBe(0);
    expect(mockHistorical).not.toHaveBeenCalled();
  });

  test("returns empty rows/sessions when Growatt has no data", async () => {
    const data = await SessionsService.getSessions("2026-01-15", "2026-01-15");
    expect(data.rows).toEqual([]);
    expect(data.sessions).toEqual([]);
  });
});

describe("SessionsService.getCurrentSession", () => {
  beforeEach(() => {
    mockHistorical.mockClear();
    for (const k of Object.keys(byDate)) delete byDate[k];
    Memory.getInstance().delete("sessions-avg-duration");
  });

  test("cross-midnight ongoing session: duration from start, recovery = start + cached avg", async () => {
    // Session started yesterday 23:55 and is still ongoing today; now is 00:40.
    byDate["2026-01-15"] = [rec("2026-01-15", "23:50:00", 0, 20), rec("2026-01-15", "23:55:00", 200)];
    byDate["2026-01-16"] = [rec("2026-01-16", "00:05:00", 210), rec("2026-01-16", "00:10:00", 220)];
    // Cached avg (7-day TTL entry) must be reused, never recomputed.
    Memory.getInstance().set("sessions-avg-duration", 120, 7 * 24 * 60 * 60);

    const current = await SessionsService.getCurrentSession(new Date(2026, 0, 16, 0, 40));

    expect(current).toEqual({
      start_date: "2026-01-15",
      end_date: "2026-01-16",
      start_time: "23:55",
      end_time: "00:10",
      duration: 45,
      expected_recovery_time: "01:55",
    });
    // Only yesterday + today were queried: the cached avg avoided the 7-day fetch.
    expect(mockHistorical.mock.calls.map((c) => c[0])).toEqual(["2026-01-15", "2026-01-16"]);
  });

  test("computes the average (today-7..yesterday) on a cache miss", async () => {
    // One 20-row session on 2026-01-14 -> weighted avg = 20 minutes.
    byDate["2026-01-14"] = Array.from({ length: 20 }, (_, i) =>
      rec("2026-01-14", `10:${String(i).padStart(2, "0")}:00`, 100),
    );
    // Ongoing session today starting 00:20; last observed row 00:35; now 00:50.
    byDate["2026-01-16"] = [rec("2026-01-16", "00:20:00", 100), rec("2026-01-16", "00:35:00", 100)];

    const current = await SessionsService.getCurrentSession(new Date(2026, 0, 16, 0, 50));

    expect(current).toEqual({
      start_date: "2026-01-16",
      end_date: "2026-01-16",
      start_time: "00:20",
      end_time: "00:35",
      duration: 30,
      expected_recovery_time: "00:40",
    });
  });

  test("returns null when the last session already ended (and does not compute the average)", async () => {
    byDate["2026-01-16"] = [rec("2026-01-16", "08:00:00", 300), rec("2026-01-16", "08:10:00", 0, 15)];

    await expect(SessionsService.getCurrentSession(new Date(2026, 0, 16, 9, 0))).resolves.toBeNull();
    expect(mockHistorical.mock.calls.map((c) => c[0])).toEqual(["2026-01-15", "2026-01-16"]);
  });

  test("returns null when there is no data yesterday or today", async () => {
    await expect(SessionsService.getCurrentSession(new Date(2026, 0, 16, 9, 0))).resolves.toBeNull();
  });
});
