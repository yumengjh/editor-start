/**
 * Days as "2026-12-30": the day on the calendar where one is, without a time
 * or a time zone, so that it stays the same day on every device.
 */

const two = (n: number) => String(n).padStart(2, "0");

export const toDay = (date: Date) =>
	`${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())}`;

export const today = () => toDay(new Date());

/** The start of the day here; null for what is no day, such as February 30. */
export function fromDay(day: unknown): Date | null {
	const m = typeof day === "string" && day.match(/^(\d{4})-(\d{2})-(\d{2})$/);
	if (!m) return null;
	const date = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
	return toDay(date) === day ? date : null;
}

export const isDay = (day: unknown): day is string => fromDay(day) !== null;

/** A time on that day as "09:30", by the clock wherever one is. */
export const isTime = (time: unknown): time is string =>
	typeof time === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(time);

/** The time it is, as "09:30". */
export const timeNow = (date = new Date()) =>
	`${two(date.getHours())}:${two(date.getMinutes())}`;

export function addDays(day: string, days: number): string {
	const date = fromDay(day);
	if (!date) return day;
	// By the calendar: a day has 23 or 25 hours when the clocks change.
	date.setDate(date.getDate() + days);
	return toDay(date);
}

/** Whole days from `a` to `b`. */
export function daysBetween(a: string, b: string): number {
	const from = fromDay(a);
	const to = fromDay(b);
	return from && to ? Math.round((+to - +from) / 86_400_000) : 0;
}

/** The first Monday after the day. */
export function nextMonday(day: string): string {
	const weekday = fromDay(day)?.getDay() ?? 0;
	return addDays(day, (8 - weekday) % 7 || 7);
}

/**
 * The days of a month in weeks, with those around it that fill the first and
 * the last week. `weekStart`: 0 for Sunday, 1 for Monday.
 */
export function monthDays(month: string, weekStart: number): string[] {
	const first = `${month}-01`;
	const before = ((fromDay(first)?.getDay() ?? 0) - weekStart + 7) % 7;
	const next = addDays(first, 31).slice(0, 7);
	const count = before + daysBetween(first, `${next}-01`);
	return Array.from({ length: Math.ceil(count / 7) * 7 }, (_, i) =>
		addDays(first, i - before),
	);
}

/** Yesterday, today and tomorrow have names; the year is only there if it is another. */
export function dayLabel(
	day: string,
	options: {
		locale: string;
		names: { yesterday: string; today: string; tomorrow: string };
		now?: string;
	},
): string {
	const now = options.now ?? today();
	const { names } = options;
	const named = {
		[-1]: names.yesterday,
		0: names.today,
		1: names.tomorrow,
	}[daysBetween(now, day)];
	if (named) return named;
	const date = fromDay(day);
	if (!date) return day;
	const other = day.slice(0, 4) !== now.slice(0, 4);
	return new Intl.DateTimeFormat(options.locale, {
		...(other ? { year: "numeric" } : { weekday: "short" }),
		month: "short",
		day: "numeric",
	}).format(date);
}
