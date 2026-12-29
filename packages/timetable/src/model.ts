/**
 * What a timetable is: which lessons there are, on which days, in which weeks.
 * Nothing here knows an editor or a page.
 */

export interface Period {
	/** "08:00" */
	from: string;
	to: string;
}

export interface Slot {
	/** 1 is Monday. */
	day: number;
	/** The first and the last period, counted from 1. */
	from: number;
	to: number;
	/** "1-8,10,12-16"; without it every week. */
	weeks?: string;
	odd?: "odd" | "even";
	place?: string;
}

export interface Course {
	id: string;
	name: string;
	teacher?: string;
	note?: string;
	/** Empty: a course without a fixed time. */
	times: Slot[];
	/** The weeks of one without a fixed time. */
	weeks?: string;
}

/** A type, not an interface: the editor's props are a `Record<string, unknown>`. */
export type Timetable = {
	name?: string;
	/** The Monday of the first week, "2027-03-01". */
	start?: string;
	/** How many weeks there are. */
	weeks: number;
	periods: Period[];
	/** So many periods are one row: 2 where a school counts in double lessons. */
	group?: number;
	courses: Course[];
	/** Lines of the source that could not be read: kept, and written again. */
	lost?: string[];
};

export const MAX_WEEKS = 40;
export const MAX_PERIODS = 20;
export const DAYS = [1, 2, 3, 4, 5, 6, 7] as const;

/** Four in the morning, four in the afternoon, two in the evening. */
const USUAL =
	"08:00-08:45 08:55-09:40 10:00-10:45 10:55-11:40 14:00-14:45 14:55-15:40 16:00-16:45 16:55-17:40 19:00-19:45 19:55-20:40";

export const usualPeriods = (): Period[] =>
	USUAL.split(" ").map((span) => {
		const [from, to] = span.split("-");
		return { from, to };
	});

export const emptyTimetable = (): Timetable => ({
	weeks: 18,
	periods: usualPeriods(),
	courses: [],
});

let count = 0;
export const newId = () =>
	`${Date.now().toString(36)}${(count++).toString(36)}${Math.random().toString(36).slice(2, 6)}`;

/* ------------------------------------------------------------------ */
/* Clock and calendar                                                  */
/* ------------------------------------------------------------------ */

export const isClock = (value: unknown): value is string =>
	typeof value === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(value);

/** "08:00-08:45, 8:55-9:40"; null when one of them cannot be read. */
export function readPeriods(text: string): Period[] | null {
	const periods = text.split(/[,，]/).map((span) => {
		const [from, to] = span.split(/[-–~]/).map((clock) => {
			const said = clock.trim();
			return /^\d:/.test(said) ? `0${said}` : said;
		});
		return { from, to };
	});
	return periods.every((p) => isClock(p.from) && isClock(p.to) && p.from < p.to)
		? periods
		: null;
}

export const minutesOf = (clock: string) =>
	Number(clock.slice(0, 2)) * 60 + Number(clock.slice(3));

export const clockOf = (minutes: number) =>
	`${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;

/** Days as in a calendar, without a time zone: "2027-03-01". */
export const dayOf = (date: Date) =>
	`${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;

export function dateOf(day: string): Date {
	const [year, month, date] = day.split("-").map(Number);
	return new Date(year, month - 1, date);
}

export const isDay = (value: unknown): value is string =>
	typeof value === "string" &&
	/^\d{4}-\d{2}-\d{2}$/.test(value) &&
	dayOf(dateOf(value)) === value;

export function addDays(day: string, days: number): string {
	const date = dateOf(day);
	date.setDate(date.getDate() + days);
	return dayOf(date);
}

/** 1 is Monday. */
export const weekdayOf = (day: string) => dateOf(day).getDay() || 7;

export const mondayOf = (day: string) => addDays(day, 1 - weekdayOf(day));

/** Not by milliseconds alone: a day can have 23 hours. */
const daysBetween = (from: string, to: string) =>
	Math.round((dateOf(to).getTime() - dateOf(from).getTime()) / 86_400_000);

/** Which week a day is in; null before the first and after the last. */
export function weekOf(table: Timetable, day: string): number | null {
	if (!table.start) return null;
	const week = Math.floor(daysBetween(table.start, day) / 7) + 1;
	return week >= 1 && week <= table.weeks ? week : null;
}

/** The date of a weekday in a week; null when it is not known when it starts. */
export const dayIn = (table: Timetable, week: number, day: number) =>
	table.start ? addDays(table.start, (week - 1) * 7 + day - 1) : null;

/* ------------------------------------------------------------------ */
/* Weeks                                                               */
/* ------------------------------------------------------------------ */

export const allWeeks = (table: Pick<Timetable, "weeks">) =>
	Array.from({ length: table.weeks }, (_, i) => i + 1);

/** "1-3,5" → [1, 2, 3, 5]; null when it cannot be read. */
export function readWeeks(text: string): number[] | null {
	const weeks = new Set<number>();
	for (const part of text.split(/[,，、]/)) {
		const found = part.trim().match(/^(\d{1,2})(?:\s*[-–~～]\s*(\d{1,2}))?$/);
		if (!found) return null;
		const from = Number(found[1]);
		const to = Number(found[2] ?? from);
		if (from < 1 || to < from || to > MAX_WEEKS) return null;
		for (let week = from; week <= to; week++) weeks.add(week);
	}
	return [...weeks].sort((a, b) => a - b);
}

/** [1, 2, 3, 5] → "1-3,5" */
export function writeWeeks(weeks: readonly number[]): string {
	const parts: string[] = [];
	for (let i = 0; i < weeks.length; ) {
		let end = i;
		while (weeks[end + 1] === weeks[end] + 1) end++;
		parts.push(end > i ? `${weeks[i]}-${weeks[end]}` : `${weeks[i]}`);
		i = end + 1;
	}
	return parts.join(",");
}

type Weekly = Pick<Slot, "weeks" | "odd">;

export function weeksOf(table: Pick<Timetable, "weeks">, slot: Weekly) {
	const weeks = (slot.weeks && readWeeks(slot.weeks)) || allWeeks(table);
	if (!slot.odd) return weeks;
	const rest = slot.odd === "odd" ? 1 : 0;
	return weeks.filter((week) => week % 2 === rest);
}

/**
 * The shortest way to say it: 2, 4, … 16 is "2-16", even. `exactly`: also where
 * it is every week, so that it stays these when the table gets longer.
 */
export function weeklyOf(
	table: Pick<Timetable, "weeks">,
	weeks: readonly number[],
	exactly = false,
): Weekly {
	const list = [...new Set(weeks)].sort((a, b) => a - b);
	const same = (other: number[]) =>
		other.length === list.length && other.every((week, i) => week === list[i]);
	const all = allWeeks(table);
	if (same(all) && !exactly) return {};
	const [first, last] = [list[0], list[list.length - 1]];
	const step = list.length > 2 && list.every((w, i) => w === first + i * 2);
	if (!step) return { weeks: writeWeeks(list) };
	const odd = first % 2 ? "odd" : "even";
	if (!exactly && same(all.filter((week) => week % 2 === first % 2)))
		return { odd };
	return { weeks: `${first}-${last}`, odd };
}

export const isIn = (table: Timetable, slot: Weekly, week: number) =>
	weeksOf(table, slot).includes(week);

/* ------------------------------------------------------------------ */
/* Lessons: one slot of one course                                     */
/* ------------------------------------------------------------------ */

export interface Lesson {
	course: Course;
	slot: Slot;
	/** Its place among the times of its course. */
	index: number;
}

export const keyOf = ({ course, index }: Lesson) => `${course.id}/${index}`;

/** All that are drawn in the table, in the order of the week. */
export const lessonsOf = (table: Timetable): Lesson[] =>
	table.courses
		.flatMap((course) =>
			course.times.map((slot, index) => ({ course, slot, index })),
		)
		.sort(
			(a, b) =>
				a.slot.day - b.slot.day ||
				a.slot.from - b.slot.from ||
				a.slot.to - b.slot.to,
		);

const overlaps = (a: Slot, b: Slot) =>
	a.day === b.day && a.from <= b.to && b.from <= a.to;

/** What takes place at the same time, in at least one week. */
export function conflictOf(
	table: Timetable,
	slot: Slot,
	except?: string,
): Lesson | null {
	const weeks = new Set(weeksOf(table, slot));
	return (
		lessonsOf(table).find(
			(lesson) =>
				keyOf(lesson) !== except &&
				overlaps(lesson.slot, slot) &&
				weeksOf(table, lesson.slot).some((week) => weeks.has(week)),
		) ?? null
	);
}

/** What one card changes: a lesson, and what its course is called. */
export interface Entry {
	name: string;
	teacher?: string;
	note?: string;
	/** Null: without a fixed time. */
	slot: Slot | null;
	/** Of one without a fixed time. */
	weeks?: string;
}

const clean = <T extends object>(value: T): T =>
	Object.fromEntries(
		Object.entries(value).filter(([, v]) => v !== undefined && v !== ""),
	) as T;

const sameCourse = (a: Course, name: string, teacher?: string) =>
	a.name === name && (!teacher || !a.teacher || a.teacher === teacher);

/**
 * Add a lesson, or change the one with this key. The name, the teacher and the
 * note are of the course: all its lessons have them. Given the name of another
 * course, it becomes one of its lessons.
 */
export function putEntry(
	table: Timetable,
	entry: Entry,
	key?: string,
): Timetable {
	const name = entry.name.trim();
	const facts = clean({
		name,
		teacher: entry.teacher?.trim(),
		note: entry.note?.trim(),
	});
	const slot = entry.slot && clean(entry.slot);
	const [id, at] = key?.split("/") ?? [];
	const was = table.courses.find((course) => course.id === id);
	const other = table.courses.find(
		(course) => course.id !== id && sameCourse(course, name, entry.teacher),
	);
	if (was && !other) {
		const { teacher: _t, note: _n, weeks: _w, ...rest } = was;
		const times = slot
			? at === undefined || !was.times.length
				? [slot]
				: was.times.map((old, i) => (i === Number(at) ? slot : old))
			: [];
		const course = clean<Course>({
			...rest,
			...facts,
			times,
			weeks: slot ? undefined : entry.weeks,
		});
		return replace(table, id, course);
	}
	const left = was ? dropEntry(table, key as string) : table;
	if (other && slot && other.times.length)
		return replace(
			left,
			other.id,
			clean<Course>({ ...other, ...facts, times: [...other.times, slot] }),
		);
	const course = clean<Course>({
		id: newId(),
		...facts,
		times: slot ? [slot] : [],
		weeks: slot ? undefined : entry.weeks,
	});
	return { ...left, courses: [...left.courses, course] };
}

const replace = (table: Timetable, id: string, course: Course): Timetable => ({
	...table,
	courses: table.courses.map((old) => (old.id === id ? course : old)),
});

/** Take one lesson out; a course goes with its last one. */
export function dropEntry(table: Timetable, key: string): Timetable {
	const [id, at] = key.split("/");
	const course = table.courses.find((course) => course.id === id);
	if (!course) return table;
	const times = course.times.filter((_, i) => i !== Number(at));
	if (times.length) return replace(table, id, { ...course, times });
	return { ...table, courses: table.courses.filter((c) => c !== course) };
}

/* ------------------------------------------------------------------ */
/* Two tables into one                                                 */
/* ------------------------------------------------------------------ */

const sayOf = (table: Timetable, course: Course, slot: Slot) =>
	JSON.stringify([
		course.name,
		course.teacher ?? "",
		slot.day,
		slot.from,
		slot.to,
		slot.place ?? "",
		weeksOf(table, slot),
	]);

/** The courses of `added` that `table` does not have yet, or only in part. */
export function newIn(table: Timetable, added: readonly Course[]): Course[] {
	const have = new Set(
		table.courses.flatMap((course) =>
			course.times.length
				? course.times.map((slot) => sayOf(table, course, slot))
				: [course.name],
		),
	);
	const isNew = (say: string) => !have.has(say) && Boolean(have.add(say));
	return added.flatMap((course) => {
		if (!course.times.length) return isNew(course.name) ? [course] : [];
		const times = course.times.filter((slot) =>
			isNew(sayOf(table, course, slot)),
		);
		return times.length ? [{ ...course, times }] : [];
	});
}

/** Put courses in, each with those of the same name and teacher. */
export function addCourses(
	table: Timetable,
	added: readonly Course[],
): Timetable {
	const courses = [...table.courses];
	for (const course of newIn(table, added)) {
		const at = course.times.length
			? courses.findIndex(
					(c) =>
						c.times.length > 0 &&
						c.name === course.name &&
						(c.teacher ?? "") === (course.teacher ?? ""),
				)
			: -1;
		if (at < 0) courses.push(course);
		else
			courses[at] = {
				...courses[at],
				times: [...courses[at].times, ...course.times],
			};
	}
	return { ...table, courses };
}

/* ------------------------------------------------------------------ */
/* What comes from outside                                             */
/* ------------------------------------------------------------------ */

const text = (value: unknown, max = 200) =>
	typeof value === "string"
		? value.trim().slice(0, max) || undefined
		: undefined;

const whole = (value: unknown, from: number, to: number) =>
	typeof value === "number" &&
	Number.isInteger(value) &&
	value >= from &&
	value <= to
		? value
		: undefined;

const weekText = (value: unknown) => {
	const said = text(value);
	return said && readWeeks(said) ? said : undefined;
};

function toSlot(value: unknown, periods: number): Slot | null {
	if (typeof value !== "object" || value === null) return null;
	const raw = value as Record<string, unknown>;
	const day = whole(raw.day, 1, 7);
	const from = whole(raw.from, 1, periods);
	const to = whole(raw.to, 1, periods);
	if (!day || !from || !to || to < from) return null;
	return clean<Slot>({
		day,
		from,
		to,
		weeks: weekText(raw.weeks),
		odd: raw.odd === "odd" || raw.odd === "even" ? raw.odd : undefined,
		place: text(raw.place),
	});
}

const read = new WeakMap<object, Timetable>();

/** Whatever is in a document becomes a table that can be drawn. */
export function toTimetable(value: unknown): Timetable {
	if (typeof value !== "object" || value === null) return emptyTimetable();
	const known = read.get(value);
	if (known) return known;
	const raw = value as Record<string, unknown>;
	const spans = Array.isArray(raw.periods) ? raw.periods : [];
	const given = spans
		.filter(
			(p): p is Period => isClock(p?.from) && isClock(p?.to) && p.from < p.to,
		)
		.slice(0, MAX_PERIODS)
		.map(({ from, to }) => ({ from, to }));
	const periods = given.length ? given : usualPeriods();
	const ids = new Set<string>();
	const courses = (Array.isArray(raw.courses) ? raw.courses : []).flatMap(
		(course: Record<string, unknown> | null): Course[] => {
			const name = text(course?.name);
			if (!course || !name) return [];
			let id = text(course.id, 60)?.replaceAll("/", "-");
			// The same each time it is read, for those who go by it.
			for (let n = ids.size + 1; !id || ids.has(id); n++) id = `c${n}`;
			ids.add(id);
			const times = (Array.isArray(course.times) ? course.times : [])
				.map((slot) => toSlot(slot, periods.length))
				.filter((slot): slot is Slot => slot !== null);
			return [
				clean<Course>({
					id,
					name,
					teacher: text(course.teacher),
					note: text(course.note, 1000),
					times,
					weeks: times.length ? undefined : weekText(course.weeks),
				}),
			];
		},
	);
	const group = whole(raw.group, 2, 4);
	const table = clean<Timetable>({
		name: text(raw.name),
		start: isDay(raw.start) ? mondayOf(raw.start) : undefined,
		weeks: whole(raw.weeks, 1, MAX_WEEKS) ?? 18,
		periods,
		group: group && periods.length % group === 0 ? group : undefined,
		courses,
		lost: Array.isArray(raw.lost)
			? raw.lost.filter((line): line is string => typeof line === "string")
			: undefined,
	});
	if (!table.lost?.length) delete table.lost;
	read.set(value, table);
	return table;
}
