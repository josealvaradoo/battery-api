import type {
  HistoricalRecord,
  OutageSession,
  SessionRow,
  SessionsData,
} from "../lib/sessions/type";
import GrowattService from "./growatt.service";

const SESSION_GAP_MS = 60 * 60 * 1000;

const toTimestamp = (record: HistoricalRecord): number =>
  Date.parse(`${record.date}T${record.time}`);

const toRow = (record: HistoricalRecord): SessionRow => ({
  time: record.time.slice(0, 5),
  output: record.output,
  input: record.input,
});

/** Sort by datetime ascending and de-duplicate by date+time (last occurrence wins). */
const normalize = (records: HistoricalRecord[]): HistoricalRecord[] => {
  const byKey = new Map<string, HistoricalRecord>();
  for (const record of records) byKey.set(`${record.date}T${record.time}`, record);
  return Array.from(byKey.values()).sort((a, b) => toTimestamp(a) - toTimestamp(b));
};

/**
 * Group outage rows (output > 0) into sessions. A new session starts when the
 * gap between consecutive outage rows is >= 60 minutes. A session whose last
 * outage row is the last record overall is still ongoing (end_time null).
 */
export const buildSessions = (records: HistoricalRecord[]): OutageSession[] => {
  const sorted = normalize(records);
  const sessions: OutageSession[] = [];
  let current: HistoricalRecord[] = [];

  const flush = (ongoing: boolean): void => {
    if (current.length === 0) return;
    const first = current[0];
    const last = current[current.length - 1];
    sessions.push({
      start_time: first.time.slice(0, 5),
      end_time: ongoing ? null : last.time.slice(0, 5),
      registry: current.map(toRow),
      start_date: first.date,
      end_date: last.date,
    });
    current = [];
  };

  for (const record of sorted) {
    if (record.output <= 0) continue;
    const previous = current[current.length - 1];
    if (previous && toTimestamp(record) - toTimestamp(previous) >= SESSION_GAP_MS) {
      flush(false);
    }
    current.push(record);
  }

  const lastRecord = sorted[sorted.length - 1];
  const lastInSession =
    lastRecord !== undefined &&
    current.length > 0 &&
    current[current.length - 1] === lastRecord;
  flush(lastInSession);

  return sessions;
};

/** Inclusive list of "YYYY-MM-DD" dates from start to end (both validated by the handler). */
const enumerateDates = (startDate: string, endDate: string): string[] => {
  const dates: string[] = [];
  const cursor = new Date(`${startDate}T00:00:00Z`);
  const end = new Date(`${endDate}T00:00:00Z`);
  while (cursor <= end) {
    dates.push(cursor.toISOString().slice(0, 10));
    cursor.setUTCDate(cursor.getUTCDate() + 1);
  }
  return dates;
};

class SessionsService {
  /**
   * Fetch every day in [startDate, endDate] sequentially from Growatt and
   * build the merged rows + outage sessions.
   */
  public async getSessions(startDate: string, endDate: string): Promise<SessionsData> {
    const records: HistoricalRecord[] = [];
    for (const date of enumerateDates(startDate, endDate)) {
      records.push(...(await GrowattService.getHistoricalData(date)));
    }

    const sorted = normalize(records);
    return {
      start_date: startDate,
      end_date: endDate,
      sessions: buildSessions(sorted),
      rows: sorted.map(toRow),
    };
  }
}

export default new SessionsService();
