import { describe, test, expect, mock, beforeEach } from "bun:test";
import type { HistoricalRecord } from "../lib/sessions/type";

const byDate: Record<string, HistoricalRecord[]> = {};
const mockHistorical = mock(async (date: string): Promise<HistoricalRecord[]> => byDate[date] ?? []);

mock.module("./growatt.service", () => ({
  default: { getHistoricalData: mockHistorical, get: mock(async () => ({})) },
}));

import SessionsService, { buildSessions } from "./sessions.service";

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

  test("returns empty rows/sessions when Growatt has no data", async () => {
    const data = await SessionsService.getSessions("2026-01-15", "2026-01-15");
    expect(data.rows).toEqual([]);
    expect(data.sessions).toEqual([]);
  });
});
