import type { Lang } from "../../i18n/dictionary.js";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/**
 * "5 min ago", "in 55 min": the time from now, in whole units, so no time zone is needed. Minutes
 * below an hour, hours below two days, then days.
 */
export function fromNow(lang: Lang, date: Date, now: Date): string {
  const difference = date.getTime() - now.getTime();
  const size = Math.abs(difference);
  const [unit, length] = size < HOUR ? (["minute", MINUTE] as const) : size < 2 * DAY ? (["hour", HOUR] as const) : (["day", DAY] as const);
  return new Intl.RelativeTimeFormat(lang, { style: "short", numeric: "auto" }).format(
    Math.trunc(difference / length),
    unit,
  );
}
