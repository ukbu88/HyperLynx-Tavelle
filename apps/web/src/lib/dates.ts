import { clockLabel } from "@tavelle/contracts";

/** Today as a calendar day (YYYY-MM-DD) in the viewer's own timezone. */
export function todayIso() {
  const d = new Date();
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

const DAY = new Intl.DateTimeFormat("en-AU", { day: "numeric", month: "short" });
const DAY_YEAR = new Intl.DateTimeFormat("en-AU", {
  day: "numeric",
  month: "short",
  year: "numeric",
});
const DAY_LONG = new Intl.DateTimeFormat("en-AU", {
  weekday: "long",
  day: "numeric",
  month: "long",
  timeZone: "UTC",
});
const QUOTE_DAY = new Intl.DateTimeFormat("en-AU", {
  day: "numeric",
  month: "short",
  year: "numeric",
});

/** "1 Dec", with the year only when it is not this year. */
export function formatDay(iso: string) {
  const d = new Date(`${iso}T00:00:00`);
  return (d.getFullYear() === new Date().getFullYear() ? DAY : DAY_YEAR).format(d);
}

/** "Wednesday 2 December" for calendar/portal meetings. */
export function longDay(day: string) {
  return DAY_LONG.format(new Date(`${day}T00:00:00Z`)).replace(",", "");
}

/** Clock span or "All day". */
export function timeRange(start: string | null, end: string | null) {
  if (!start) return "All day";
  return end ? `${clockLabel(start)} – ${clockLabel(end)}` : clockLabel(start);
}

/** "14 Dec 2026" for quotes and validity dates. */
export function quoteDay(day: string) {
  return QUOTE_DAY.format(new Date(`${day}T00:00:00`));
}

/** Hostname for external handover / review links. */
export function linkHost(url: string) {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
}
