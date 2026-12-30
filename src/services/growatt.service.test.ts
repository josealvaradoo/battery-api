import { describe, test, expect, mock, beforeEach, afterEach } from "bun:test";

process.env.GROWATT_URL = "https://growatt.example/v4/new-api";
process.env.GROWATT_TOKEN = "test-token";
process.env.DEVICE_SN = "TESTSN";
process.env.DEVICE_TYPE = "storage";

import GrowattService from "./growatt.service";
import Memory from "../helpers/memory";

const realFetch = globalThis.fetch;
let fetchMock: ReturnType<typeof mock>;

const okJson = (payload: unknown) =>
  mock(async (): Promise<Response> =>
    ({ ok: true, status: 200, json: async () => payload }) as Response,
  );

beforeEach(() => {
  fetchMock = okJson({ error_code: 0, data: { datas: [] } });
  globalThis.fetch = fetchMock as unknown as typeof fetch;
  Memory.getInstance().delete("growatt-historical:2026-01-15");
});

afterEach(() => {
  globalThis.fetch = realFetch;
});

describe("GrowattService.getHistoricalData", () => {
  test("maps live storage fields outPutPower to output and pAcInPut to input", async () => {
    fetchMock.mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: async () => ({
        error_code: 0,
        data: {
          datas: [
            { time: "2026-01-15 10:25:00", outPutPower: 227.2, pAcInPut: 5.4, pacToUser: 0 },
            { time: "2026-01-15 10:30:00", outPutPower: 541.6, pAcInPut: 0, pacToUser: 0 },
          ],
        },
      }),
    } as Response);

    const rows = await GrowattService.getHistoricalData("2026-01-15");

    expect(rows).toEqual([
      { date: "2026-01-15", time: "10:25:00", output: 227.2, input: 5.4 },
      { date: "2026-01-15", time: "10:30:00", output: 541.6, input: 0 },
    ]);
    const [url, init] = (fetchMock as unknown as { mock: { calls: unknown[][] } }).mock.calls[0] as [
      string,
      RequestInit,
    ];
    expect(url).toBe("https://growatt.example/v4/new-api/queryHistoricalData");
    expect(init.method).toBe("POST");
    expect(String(init.body)).toContain("date=2026-01-15");
    expect(String(init.body)).toContain("deviceSn=TESTSN");
    expect(String(init.body)).toContain("deviceType=storage");
  });

  test("falls back to snake_case fields when camelCase are absent, and maps nulls to 0", async () => {
    fetchMock.mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: async () => ({
        error_code: 0,
        data: {
          datas: [
            { time: "2026-01-15 10:00:00", plocal_load_total: 12.5, pac_to_user_total: 27.6 },
            { time: "2026-01-15 10:05:00", outPutPower: null, pac_to_local_load: null, plocal_load_total: null, pac_to_user_total: null },
            { outPutPower: 99, pAcInPut: 1 },
          ],
        },
      }),
    } as Response);

    const rows = await GrowattService.getHistoricalData("2026-01-15");

    expect(rows).toEqual([
      { date: "2026-01-15", time: "10:00:00", output: 12.5, input: 27.6 },
      { date: "2026-01-15", time: "10:05:00", output: 0, input: 0 },
    ]);
  });

  test("present camelCase 0 wins over snake_case nonzero, and snake_case 0 does not mask camelCase", async () => {
    fetchMock.mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: async () => ({
        error_code: 0,
        data: {
          datas: [
            { time: "2026-01-15 10:00:00", outPutPower: 0, pAcInPut: 0, pac_to_local_load: 999, pac_to_user_total: 777 },
            { time: "2026-01-15 10:01:00", outPutPower: 5, pAcInPut: 6, pac_to_local_load: 0, pac_to_user_total: 0 },
          ],
        },
      }),
    } as Response);

    await expect(GrowattService.getHistoricalData("2026-01-15")).resolves.toEqual([
      { date: "2026-01-15", time: "10:00:00", output: 0, input: 0 },
      { date: "2026-01-15", time: "10:01:00", output: 5, input: 6 },
    ]);
  });

  test("throws when Growatt returns error_code != 0", async () => {
    fetchMock.mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: async () => ({ error_code: 1, error_msg: "bad date", data: null }),
    } as Response);

    await expect(GrowattService.getHistoricalData("2026-01-15")).rejects.toThrow("bad date");
  });

  test("throws on non-OK HTTP response", async () => {
    fetchMock.mockResolvedValueOnce({
      ok: false,
      status: 503,
      json: async () => ({}),
    } as Response);

    await expect(GrowattService.getHistoricalData("2026-01-15")).rejects.toThrow();
  });

  test("caches a non-empty day: a repeat call for the same date does not refetch", async () => {
    fetchMock.mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: async () => ({
        error_code: 0,
        data: { datas: [{ time: "2026-01-15 10:00:00", outPutPower: 10, pAcInPut: 27 }] },
      }),
    } as Response);

    const first = await GrowattService.getHistoricalData("2026-01-15");
    const callsAfterFirst = (fetchMock as unknown as { mock: { calls: unknown[][] } }).mock.calls.length;
    const second = await GrowattService.getHistoricalData("2026-01-15");

    expect(second).toEqual(first);
    expect((fetchMock as unknown as { mock: { calls: unknown[][] } }).mock.calls.length).toBe(
      callsAfterFirst,
    );
  });

  test("does not cache an empty day: a repeat call refetches", async () => {
    fetchMock.mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: async () => ({ error_code: 0, data: { datas: [] } }),
    } as Response);
    fetchMock.mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: async () => ({
        error_code: 0,
        data: { datas: [{ time: "2026-01-15 10:00:00", outPutPower: 10, pAcInPut: 27 }] },
      }),
    } as Response);

    await expect(GrowattService.getHistoricalData("2026-01-15")).resolves.toEqual([]);
    await expect(GrowattService.getHistoricalData("2026-01-15")).resolves.toEqual([
      { date: "2026-01-15", time: "10:00:00", output: 10, input: 27 },
    ]);
  });

  test("returns [] when datas is missing", async () => {
    fetchMock.mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: async () => ({ error_code: 0, data: {} }),
    } as Response);

    await expect(GrowattService.getHistoricalData("2026-01-15")).resolves.toEqual([]);
  });
});

describe("GrowattService.get (regression)", () => {
  test("still maps storage[0] to Battery", async () => {
    fetchMock.mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: async () => ({
        data: { storage: [{ capacity: 85, status: 2, outPutPower: 420 }] },
      }),
    } as Response);

    await expect(GrowattService.get()).resolves.toEqual({
      level: 85,
      is_charging: false,
      output_power: 420,
    });
  });
});
