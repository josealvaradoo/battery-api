import { Battery } from "../lib/battery/type";
import type { HistoricalRecord } from "../lib/sessions/type";
import Memory from "../helpers/memory";
import { logger } from "../helpers";

const DISCHARGING_STATUS = [2, 3];

/**
 * Growatt answers an empty day when the same `date` is re-queried within
 * ~5 minutes, so successful per-day responses are cached briefly in Memory.
 * Empty responses are never cached (they may be that transient repeat-empty).
 */
const HISTORICAL_CACHE_TTL_SECONDS = 240;
const historicalCacheKey = (date: string): string => `growatt-historical:${date}`;

/** One row of the V4 `queryHistoricalData` `datas` array (fields we consume). */
type GrowattHistoricalRow = {
  time?: unknown;
  outPutPower?: unknown;
  pAcInPut?: unknown;
  pac_to_local_load?: unknown;
  plocal_load_total?: unknown;
  pac_to_user_total?: unknown;
};

type GrowattHistoricalResponse = {
  error_code?: unknown;
  error_msg?: unknown;
  data?: { datas?: GrowattHistoricalRow[] } | null;
};

const toFiniteNumber = (value: unknown): number | undefined => {
  if (typeof value === "number") return Number.isFinite(value) ? value : undefined;
  if (typeof value === "string" && value.trim() !== "") {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : undefined;
  }
  return undefined;
};

/**
 * Map one Growatt historical row to a HistoricalRecord.
 * Confirmed against a live storage payload (2026-12-29): this device family
 * returns camelCase fields — output (load fed by the inverter) = outPutPower,
 * input (grid import) = pAcInPut — and never the snake_case fields from the
 * generic V4 model at https://docs.growatt.toronquey.top/, which are kept as
 * fallbacks for device types that populate them. Missing/null/invalid values
 * become 0; rows without a parseable `time` ("YYYY-MM-DD HH:mm:ss") are dropped.
 */
const mapHistoricalRow = (row: GrowattHistoricalRow): HistoricalRecord | null => {
  if (typeof row.time !== "string" || row.time.length < 19) return null;
  const date = row.time.slice(0, 10);
  const time = row.time.slice(11, 19);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !/^\d{2}:\d{2}:\d{2}$/.test(time)) return null;
  return {
    date,
    time,
    output:
      toFiniteNumber(row.outPutPower) ??
      toFiniteNumber(row.pac_to_local_load) ??
      toFiniteNumber(row.plocal_load_total) ??
      0,
    input: toFiniteNumber(row.pAcInPut) ?? toFiniteNumber(row.pac_to_user_total) ?? 0,
  };
};

class GrowattService {
  /**
   * Retrieves battery data from the Growatt API
   * @returns {Promise<Battery>} Battery object containing level and charging status
   * @throws {Error} When the API request fails or returns an error
   */
  public async get(): Promise<Battery> {
    try {
      const url = process.env.GROWATT_URL! + "/queryLastData";
      const response = await fetch(url, {
        method: "POST",
        headers: {
          token: process.env.GROWATT_TOKEN!,
          "Content-Type": "application/x-www-form-urlencoded",
        },
        body: new URLSearchParams({
          deviceSn: process.env.DEVICE_SN!,
          deviceType: process.env.DEVICE_TYPE!,
        }).toString(),
      });

      if (!response.ok) {
        throw new Error("Failed to fetch data");
      }

      const { data } = await response.json();
      const storage = data.storage[0];

      return {
        level: storage.capacity,
        is_charging: !DISCHARGING_STATUS.includes(storage.status),
        output_power: storage.outPutPower,
      };
    } catch (error) {
      logger.error("Growatt fetch failed", { error });
      throw error;
    }
  }

  /**
   * Retrieves one day of historical rows from the Growatt V4 API
   * (`POST /queryHistoricalData`, `data.datas[]`).
   * @param {string} date Day to query, "YYYY-MM-DD"
   * @returns {Promise<HistoricalRecord[]>} Mapped rows for that day (possibly empty)
   * @throws {Error} When the API request fails or returns error_code != 0
   */
  public async getHistoricalData(date: string): Promise<HistoricalRecord[]> {
    const cacheKey = historicalCacheKey(date);
    const cached = Memory.getInstance().get<HistoricalRecord[]>(cacheKey);
    if (cached !== null) return cached;

    try {
      const url = process.env.GROWATT_URL! + "/queryHistoricalData";
      const response = await fetch(url, {
        method: "POST",
        headers: {
          token: process.env.GROWATT_TOKEN!,
          "Content-Type": "application/x-www-form-urlencoded",
        },
        body: new URLSearchParams({
          deviceSn: process.env.DEVICE_SN!,
          deviceType: process.env.DEVICE_TYPE!,
          date,
        }).toString(),
      });

      if (!response.ok) {
        throw new Error("Failed to fetch data");
      }

      const payload = (await response.json()) as GrowattHistoricalResponse;
      const errorCode = toFiniteNumber(payload.error_code);
      if (errorCode !== undefined && errorCode !== 0) {
        throw new Error(
          typeof payload.error_msg === "string" && payload.error_msg !== ""
            ? payload.error_msg
            : "Growatt historical data request failed",
        );
      }

      const datas = payload.data?.datas ?? [];
      const records = datas
        .map(mapHistoricalRow)
        .filter((record): record is HistoricalRecord => record !== null);
      if (records.length > 0) {
        Memory.getInstance().set(cacheKey, records, HISTORICAL_CACHE_TTL_SECONDS);
      }
      return records;
    } catch (error) {
      logger.error("Growatt historical fetch failed", { error });
      throw error;
    }
  }
}

export default new GrowattService();
