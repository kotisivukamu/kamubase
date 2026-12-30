import type { SiteLang } from "./site.ts";

// When a scheduled job (app.cron) is due. Two forms, nothing more:
//
//   { every: "15m" }   a fixed interval: 5 minutes to 7 days, in m, h or d.
//                      Due at whole multiples of the interval since the Unix
//                      epoch (UTC): "1h" on the hour, "1d" at 00:00 UTC,
//                      "15m" at :00, :15, :30, :45. So the times never drift,
//                      however long the machine slept.
//   { at: "03:00", days?: ["mon", ...], timeZone: "Europe/Helsinki" }
//                      a wall-clock time (or a list of them, at least 5
//                      minutes apart) in a named IANA time zone, every day
//                      or on the days listed.
//
// Daylight saving time (decided; RFC 5545 and Temporal's "compatible"):
//   - a time that does not exist that day (the clocks jump over it, e.g.
//     03:30 on the last Sunday of March in Helsinki) runs that day, later by
//     the length of the jump (04:30 local, still once);
//   - a time that happens twice (the clocks go back, 03:30 on the last
//     Sunday of October in Helsinki) runs once, at the first of the two.
// Interval schedules are UTC and have no DST at all.

export type Weekday = "mon" | "tue" | "wed" | "thu" | "fri" | "sat" | "sun";
export const WEEKDAYS: readonly Weekday[] = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];
const WEEK_ORDER: readonly Weekday[] = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"];

/** How a job's schedule is written in `app.cron`. */
export type CronSchedule = { every: string } | { at: string | readonly string[]; days?: readonly Weekday[]; timeZone: string };

/** A checked schedule, in the structured form the public description and the control plane use. */
export type Schedule = { kind: "every"; minutes: number } | { kind: "at"; times: string[]; days: Weekday[] | null; timeZone: string };

export const CRON_MIN_INTERVAL_MINUTES = 5;
export const CRON_MAX_INTERVAL_MINUTES = 7 * 24 * 60;
const MINUTE = 60_000;
const DAY = 86_400_000;

/** Checks a schedule as written and returns its structured form; throws with what is wrong. */
export function parseSchedule(input: unknown, job: string): Schedule {
  const bad = (why: string): never => {
    throw new Error(`app.cron(${job}): ${why}`);
  };
  if (typeof input !== "object" || input === null || Array.isArray(input)) bad('schedule must be { every: "15m" } or { at: "03:00", timeZone: "Europe/Helsinki" }');
  const s = input as Record<string, unknown>;
  const keys = Object.keys(s);
  if ("every" in s) {
    if (keys.length !== 1) bad(`schedule { every } takes nothing else (got ${keys.join(", ")})`);
    const m = typeof s.every === "string" ? /^([1-9]\d{0,4})(m|h|d)$/.exec(s.every) : null;
    if (!m) bad(`every must be a whole number and m, h or d ("15m", "1h", "1d"), not ${JSON.stringify(s.every)}`);
    const minutes = Number(m![1]) * { m: 1, h: 60, d: 1440 }[m![2] as "m" | "h" | "d"];
    if (minutes < CRON_MIN_INTERVAL_MINUTES) bad(`every must be at least ${CRON_MIN_INTERVAL_MINUTES} minutes`);
    if (minutes > CRON_MAX_INTERVAL_MINUTES) bad(`every must be at most 7 days; for a weekly time use { at, days, timeZone }`);
    return { kind: "every", minutes };
  }
  if (!("at" in s)) bad('schedule must have every or at ({ every: "15m" } or { at: "03:00", timeZone: "Europe/Helsinki" })');
  for (const k of keys) if (k !== "at" && k !== "days" && k !== "timeZone") bad(`schedule { at } takes days and timeZone only, not ${k}`);
  const list = typeof s.at === "string" ? [s.at] : Array.isArray(s.at) ? (s.at as unknown[]) : bad("at must be a time (\"03:00\") or a list of times");
  if (list.length === 0) bad("at must name at least one time");
  const times = list.map((t) => (typeof t === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(t) ? t : bad(`at: ${JSON.stringify(t)} is not a time HH:MM (00:00 to 23:59)`)));
  if (new Set(times).size !== times.length) bad("at lists a time twice");
  times.sort();
  if (times.length > 1) {
    const mins = times.map(minutesOf);
    for (let i = 0; i < mins.length; i++) {
      const gap = i + 1 < mins.length ? mins[i + 1]! - mins[i]! : mins[0]! + 1440 - mins[i]!;
      if (gap < CRON_MIN_INTERVAL_MINUTES) bad(`the times in at must be at least ${CRON_MIN_INTERVAL_MINUTES} minutes apart`);
    }
  }
  let days: Weekday[] | null = null;
  if (s.days !== undefined) {
    if (!Array.isArray(s.days) || s.days.length === 0) bad('days must be a non-empty list such as ["mon", "thu"]');
    for (const d of s.days as unknown[]) if (!WEEKDAYS.includes(d as Weekday)) bad(`days: ${JSON.stringify(d)} is not one of ${WEEK_ORDER.join(", ")}`);
    if (new Set(s.days as unknown[]).size !== (s.days as unknown[]).length) bad("days lists a day twice");
    days = WEEK_ORDER.filter((d) => (s.days as unknown[]).includes(d));
  }
  if (typeof s.timeZone !== "string" || s.timeZone === "") bad('timeZone is required with at: a named IANA zone such as "Europe/Helsinki" (or "UTC")');
  try {
    formatter(s.timeZone as string);
  } catch {
    bad(`timeZone ${JSON.stringify(s.timeZone)} is not a time zone this runtime knows (IANA names such as "Europe/Helsinki")`);
  }
  return { kind: "at", times, days, timeZone: s.timeZone as string };
}

/** The first time the schedule is due strictly after `after` (ms since the epoch). */
export function nextDue(s: Schedule, after: number): number {
  if (s.kind === "every") {
    const p = s.minutes * MINUTE;
    return (Math.floor(after / p) + 1) * p;
  }
  const today = wallClock(after, s.timeZone);
  // A day before (a zone ahead of UTC) to eight after (one weekday a week, plus a jump).
  for (let i = -1; i <= 8; i++) {
    const day = new Date(Date.UTC(today.y, today.m - 1, today.d + i));
    if (s.days && !s.days.includes(WEEKDAYS[day.getUTCDay()]!)) continue;
    let best: number | null = null;
    for (const t of s.times) {
      // Times moved by a jump can change order within a day, so the earliest of the day's that is still ahead.
      const u = localToUtc(day.getUTCFullYear(), day.getUTCMonth() + 1, day.getUTCDate(), minutesOf(t), s.timeZone);
      if (u > after && (best === null || u < best)) best = u;
    }
    if (best !== null) return best;
  }
  throw new Error("nextDue: no time in the next eight days (cannot happen for a checked schedule)");
}

/** The schedule as written back, stable, to notice a changed declaration. */
export const scheduleKey = (s: Schedule): string => JSON.stringify(s);


/** The days as a recurring "when": "maanantaisin", "Mondays", "måndagar". */
const DAY_NAMES: Record<SiteLang, Record<Weekday, string>> = {
  fi: { mon: "maanantaisin", tue: "tiistaisin", wed: "keskiviikkoisin", thu: "torstaisin", fri: "perjantaisin", sat: "lauantaisin", sun: "sunnuntaisin" },
  en: { mon: "Mondays", tue: "Tuesdays", wed: "Wednesdays", thu: "Thursdays", fri: "Fridays", sat: "Saturdays", sun: "Sundays" },
  sv: { mon: "måndagar", tue: "tisdagar", wed: "onsdagar", thu: "torsdagar", fri: "fredagar", sat: "lördagar", sun: "söndagar" },
};
const AND: Record<SiteLang, string> = { fi: "ja", en: "and", sv: "och" };
/** "a, b and c", the first letter capitalised. */
const dayList = (names: string[], lang: SiteLang) => {
  const list = names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} ${AND[lang]} ${names.at(-1)}`;
  return list[0]!.toUpperCase() + list.slice(1);
};

/** The schedule in words, for the control plane; `zone: false` leaves out the time zone (a list that names it once). */
export function describeSchedule(s: Schedule, lang: SiteLang, options: { zone?: boolean } = {}): string {
  if (s.kind === "every") {
    const m = s.minutes;
    const [n, unit] = m % 1440 === 0 ? [m / 1440, "d"] : m % 60 === 0 ? [m / 60, "h"] : [m, "m"];
    const anchor = unit === "d" ? { fi: " (klo 00.00 UTC)", en: " (at 00:00 UTC)", sv: " (kl. 00.00 UTC)" }[lang] : "";
    const words = {
      fi: { m: n === 1 ? "minuutin" : `${n} minuutin`, h: n === 1 ? "tunnin" : `${n} tunnin`, d: n === 1 ? "päivän" : `${n} päivän` },
      en: { m: n === 1 ? "minute" : `${n} minutes`, h: n === 1 ? "hour" : `${n} hours`, d: n === 1 ? "day" : `${n} days` },
      sv: { m: n === 1 ? "minut" : `${n} minuter`, h: n === 1 ? "timme" : `${n} timmar`, d: n === 1 ? "dag" : `${n} dagar` },
    }[lang][unit as "m" | "h" | "d"];
    const fi = `${words} välein${anchor}`;
    return { fi: fi[0]!.toUpperCase() + fi.slice(1), en: `Every ${words}${anchor}`, sv: `Var ${words}${anchor}` }[lang];
  }
  const times = s.times.map((t) => (lang === "en" ? t : t.replace(":", "."))).join(", ");
  const workdays = s.days?.join() === "mon,tue,wed,thu,fri";
  const days = !s.days ? null : workdays ? { fi: "Arkipäivisin", en: "Weekdays", sv: "Vardagar" }[lang] : dayList(s.days.map((d) => DAY_NAMES[lang][d]), lang);
  const when = {
    fi: `${days ?? "Joka päivä"} klo ${times}`,
    en: `${days ?? "Every day"} at ${times}`,
    sv: `${days ?? "Varje dag"} kl. ${times}`,
  }[lang];
  return options.zone === false ? when : `${when} (${s.timeZone})`;
}

// ---------- Wall clocks in a time zone (Intl, no dependency) ----------

const minutesOf = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));

const formatters = new Map<string, Intl.DateTimeFormat>();
function formatter(timeZone: string): Intl.DateTimeFormat {
  let f = formatters.get(timeZone);
  if (!f) {
    f = new Intl.DateTimeFormat("en-US", { timeZone, hourCycle: "h23", year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric", second: "numeric" });
    formatters.set(timeZone, f);
  }
  return f;
}

interface Wall {
  y: number;
  m: number;
  d: number;
  h: number;
  mi: number;
  s: number;
}

/** The local date and time at instant `u` in `timeZone`. */
export function wallClock(u: number, timeZone: string): Wall {
  const parts: Record<string, number> = {};
  for (const p of formatter(timeZone).formatToParts(new Date(u))) if (p.type !== "literal") parts[p.type] = Number(p.value);
  return { y: parts.year!, m: parts.month!, d: parts.day!, h: parts.hour! % 24, mi: parts.minute!, s: parts.second! };
}

/** The zone's offset from UTC at instant `u`, in ms (Helsinki in winter: +2 h). */
function offsetAt(u: number, timeZone: string): number {
  const w = wallClock(u, timeZone);
  return Date.UTC(w.y, w.m - 1, w.d, w.h, w.mi, w.s) - Math.floor(u / 1000) * 1000;
}

/**
 * The instant of a local date and time (minutes after midnight) in a zone.
 * Twice that day (clocks went back): the first. Not at all (clocks jumped
 * over it): later by the jump, with the offset in force before it.
 */
export function localToUtc(y: number, m: number, d: number, minutes: number, timeZone: string): number {
  const t = Date.UTC(y, m - 1, d, 0, minutes);
  const before = offsetAt(t - DAY, timeZone);
  const after = offsetAt(t + DAY, timeZone);
  const want = new Date(t);
  const matches = [...new Set([t - before, t - after])]
    .filter((u) => {
      const w = wallClock(u, timeZone);
      return w.y === want.getUTCFullYear() && w.m === want.getUTCMonth() + 1 && w.d === want.getUTCDate() && w.h * 60 + w.mi === minutes;
    })
    .sort((a, b) => a - b);
  return matches[0] ?? t - before;
}
