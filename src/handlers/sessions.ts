import { Hono } from "hono";
import SessionsService from "../services/sessions.service";

const sessions = new Hono();

const MAX_RANGE_DAYS = 7;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/** Format a Date as "YYYY-MM-DD" in server local time. */
const formatLocalDate = (date: Date): string =>
  `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(
    date.getDate(),
  ).padStart(2, "0")}`;

/** True when value is a YYYY-MM-DD string naming a real calendar date. */
const isRealDate = (value: string): boolean => {
  if (!DATE_RE.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
};

const daysBetween = (startDate: string, endDate: string): number =>
  Math.round(
    (Date.parse(`${endDate}T00:00:00Z`) - Date.parse(`${startDate}T00:00:00Z`)) / 86_400_000,
  );

// Get the weighted average outage-session duration over the last 7 complete days, by HTTP
sessions.get("/avg-duration", async (c) => {
  try {
    const avg_duration = await SessionsService.getAverageDuration();
    return c.json({ data: { avg_duration } }, 200);
  } catch (error) {
    return c.json({ error: (error as Error).message }, 502);
  }
});

// Get outage sessions and rows for a date range, by HTTP
sessions.get("/", async (c) => {
  const query = c.req.query();
  const today = formatLocalDate(new Date());

  const startDate = query.start_date ?? query.end_date ?? today;
  const endDate = query.end_date ?? query.start_date ?? today;

  if (!isRealDate(startDate) || !isRealDate(endDate)) {
    return c.json({ error: "start_date and end_date must be valid YYYY-MM-DD dates" }, 400);
  }
  if (startDate > endDate) {
    return c.json({ error: "start_date must be on or before end_date" }, 400);
  }
  if (daysBetween(startDate, endDate) + 1 > MAX_RANGE_DAYS) {
    return c.json({ error: `date range must not exceed ${MAX_RANGE_DAYS} days` }, 400);
  }
  const tomorrow = formatLocalDate(new Date(new Date().setDate(new Date().getDate() + 1)));
  if (endDate > tomorrow) {
    return c.json({ error: "end_date must not be later than tomorrow" }, 400);
  }

  try {
    const data = await SessionsService.getSessions(startDate, endDate);
    // `rows=no` omits the (large) flat row list; sessions are still computed from it.
    const responseData = query.rows === "no" ? { ...data, rows: [] } : data;
    return c.json({ data: responseData }, 200);
  } catch (error) {
    return c.json({ error: (error as Error).message }, 502);
  }
});

export { sessions };
