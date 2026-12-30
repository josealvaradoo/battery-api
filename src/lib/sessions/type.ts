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

/** Internal record carried from the Growatt mapper to the sessions service. */
export type HistoricalRecord = {
  /** "YYYY-MM-DD" taken from the Growatt `time` field. */
  date: string;
  /** "HH:mm:ss" taken from the Growatt `time` field. */
  time: string;
  output: number;
  input: number;
};
