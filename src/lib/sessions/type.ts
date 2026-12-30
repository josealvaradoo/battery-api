/** One 5-minute row as returned by GET /sessions. */
export type SessionRow = {
  /** Wall-clock time, "HH:mm". */
  time: string;
  /** Home consumption (W): Growatt load power supplied by the inverter. */
  output: number;
  /** Grid import (W). */
  input: number;
};

/** A grid-outage session: a run of rows with output > 0. */
export type OutageSession = {
  start_time: string;
  /** Last outage row time, or null when the session is still ongoing at the end of the queried range. */
  end_time: string | null;
  registry: SessionRow[];
  start_date: string;
  end_date: string;
};

export type SessionsData = {
  start_date: string;
  end_date: string;
  sessions: OutageSession[];
  rows: SessionRow[];
};

export type SessionsAverageDuration = { avg_duration: number };

/** The outage session currently in progress, as returned by GET /sessions/current. */
export type CurrentSession = {
  start_date: string;
  end_date: string;
  /** "HH:mm" of the first outage row. */
  start_time: string;
  /** "HH:mm" of the last outage row observed so far. */
  end_time: string;
  /** Minutes elapsed since the session started (now - start, floored). */
  duration: number;
  /** "HH:mm" estimated recovery: start + weighted avg duration (see getAverageDuration). */
  expected_recovery_time: string;
};

/** Internal record carried from the Growatt mapper to the sessions service. */
export type HistoricalRecord = {
  /** "YYYY-MM-DD" taken from the Growatt `time` field. */
  date: string;
  /** "HH:mm:ss" taken from the Growatt `time` field. */
  time: string;
  output: number;
  input: number;
};
