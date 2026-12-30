import type {
  CurrentSession,
  HistoricalRecord,
  OutageSession,
  SessionRow,
  SessionsData,
} from "../lib/sessions/type";
import Memory from "../helpers/memory";
import GrowattService from "./growatt.service";

const SESSION_GAP_MS = 60 * 60 * 1000;
const AVG_DURATION_CACHE_KEY = "sessions-avg-duration";
const AVG_DURATION_CACHE_TTL_SECONDS = 7 * 24 * 60 * 60;

/** Format a Date as "YYYY-MM-DD" in server local time (never UTC via toISOString). */
const formatLocalDate = (date: Date): string =>
  `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(
    date.getDate(),
  ).padStart(2, "0")}`;

/** Format a Date as "HH:mm" in server local time. */
const formatLocalTime = (date: Date): string =>
  `${String(date.getHours()).padStart(2, "0")}:${String(date.getMinutes()).padStart(2, "0")}`;

/** Shift a date by whole days, without UTC drift. */
const shiftDays = (date: Date, days: number): Date => {
  const shifted = new Date(date);
  shifted.setDate(shifted.getDate() + days);
  return shifted;
};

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

  /**
   * Duration-weighted average outage-session duration, in minutes, over the
   * last 7 complete days in server local time (today-7..yesterday). A
   * session's duration is its `registry` row count (one row ≈ one minute,
   * ongoing sessions count the rows observed). The average is weighted by
   * duration — Σ(d*d)/Σd, rounded — so longer sessions count more than a
   * plain mean would. With no sessions the result is 0. The result is
   * cached in Memory for 7 days (a cached 0 is valid) and only cached on
   * success, so errors are never served from cache.
   *
   * `referenceDate` anchors "today" (defaults to now); the window is
   * referenceDate-7 .. referenceDate-1 in server local time.
   */
  public async getAverageDuration(referenceDate: Date = new Date()): Promise<number> {
    const memory = Memory.getInstance();
    const cached = memory.get<number>(AVG_DURATION_CACHE_KEY);
    if (cached !== null) return cached;

    const end = shiftDays(referenceDate, -1);
    const start = shiftDays(referenceDate, -7);

    const { sessions } = await this.getSessions(formatLocalDate(start), formatLocalDate(end));

    const durations = sessions.map((session) => session.registry.length);
    const totalDuration = durations.reduce((sum, duration) => sum + duration, 0);
    const weightedSum = durations.reduce((sum, duration) => sum + duration * duration, 0);
    const avg = totalDuration === 0 ? 0 : Math.round(weightedSum / totalDuration);

    memory.set(AVG_DURATION_CACHE_KEY, avg, AVG_DURATION_CACHE_TTL_SECONDS);
    return avg;
  }

  /**
   * The outage session in progress right now, or null when none is ongoing.
   *
   * Queries yesterday + today merged (so a pre-midnight start is found),
   * picks the last session (the only one that can still be ongoing: its
   * `end_time` is null when it touches the end of the range). `duration` is
   * the minutes elapsed since the session start up to `now`; `end_time` is
   * the last outage row observed so far. `expected_recovery_time` is
   * start + avg_duration, where the average comes from getAverageDuration()
   * — served from the 7-day Memory cache when present, never recomputed.
   * The average is only requested when a session is actually ongoing.
   */
  public async getCurrentSession(now: Date = new Date()): Promise<CurrentSession | null> {
    const yesterday = shiftDays(now, -1);
    const { sessions } = await this.getSessions(formatLocalDate(yesterday), formatLocalDate(now));

    const current = sessions[sessions.length - 1];
    if (!current || current.end_time !== null) return null;

    const lastRow = current.registry[current.registry.length - 1];
    const start = new Date(`${current.start_date}T${current.start_time}:00`);
    const duration = Math.max(0, Math.floor((now.getTime() - start.getTime()) / 60_000));
    const avgDuration = await this.getAverageDuration(now);
    const expectedRecovery = new Date(start.getTime() + avgDuration * 60_000);

    return {
      start_date: current.start_date,
      end_date: current.end_date,
      start_time: current.start_time,
      end_time: lastRow ? lastRow.time : current.start_time,
      duration,
      expected_recovery_time: formatLocalTime(expectedRecovery),
    };
  }
}

export default new SessionsService();
