/**
 * What agents ask of a timetable and want of it, for the tools in `tools.ts`. Which week it is and what is at the same time is
 * worked out here, not by a model; what cannot be right is refused as a whole,
 * and said so that it can be put right.
 */
import { endOf, lessonsIn, lessonsOn, startOf } from "./lessons";
import {
	type Course,
	conflictOf,
	dayIn,
	isDay,
	isIn,
	type Lesson,
	MAX_WEEKS,
	type Period,
	readPeriods,
	readWeeks,
	type Slot,
	type Timetable,
	toTimetable,
	weekdayOf,
	weeklyOf,
	weekOf,
	weeksOf,
	writeWeeks,
} from "./model";

type Args = Record<string, unknown>;

class Refused extends Error {}
const refuse = (text: string): never => {
	throw new Refused(text);
};
const orWhy = <T>(work: () => T): T | string => {
	try {
		return work();
	} catch (error) {
		if (error instanceof Refused) return error.message;
		throw error;
	}
};
/** Only what there is. */
const said = (value: Args): Args =>
	Object.fromEntries(
		Object.entries(value).filter(([, v]) => v !== undefined && v !== ""),
	);

/* ------------------------------------------------------------------ */
/* Telling                                                             */
/* ------------------------------------------------------------------ */

const toldLesson = (table: Timetable, { course, slot }: Lesson): Args =>
	said({
		time: `${startOf(table, slot)}-${endOf(table, slot)}`,
		from: slot.from,
		to: slot.to,
		course: course.id,
		name: course.name,
		place: slot.place,
		teacher: course.teacher,
		note: course.note,
	});

/** `today`: the date where the user is, for the week it is in. */
export function tellTimetable(props: Args, args: Args): Args | string {
	return orWhy(() => {
		const table = toTimetable(props);
		const { day, week, today } = args;
		const { name, start, weeks, periods, group, courses, lost } = table;
		const about = said({
			name,
			start,
			this_week: isDay(today) ? weekOf(table, today) : undefined,
		});
		if (day !== undefined) {
			if (!isDay(day)) return refuse("`day` is a date like 2027-03-01.");
			const lessons = lessonsOn(table, day).map((it) => toldLesson(table, it));
			return {
				...about,
				day,
				weekday: weekdayOf(day),
				...(start
					? { week: weekOf(table, day) }
					: {
							note: "The first day of term is not known. These are the lessons of every week; those of some weeks are left out.",
						}),
				lessons,
			};
		}
		if (week !== undefined) {
			const at = Number(week);
			// Not refused: other timetables may be asked at the same time.
			if (at > weeks)
				return { ...about, week: at, note: `It has ${weeks} weeks.`, days: [] };
			const loose = courses.filter(
				(course) =>
					!course.times.length && isIn(table, { weeks: course.weeks }, at),
			);
			return {
				...about,
				week: at,
				days: [1, 2, 3, 4, 5, 6, 7].flatMap((on) => {
					const lessons = lessonsIn(table, at, on);
					if (!lessons.length) return [];
					return said({
						weekday: on,
						day: dayIn(table, at, on) ?? undefined,
						lessons: lessons.map((it) => toldLesson(table, it)),
					});
				}),
				...(loose.length && {
					without_a_time: loose.map(({ id, name }) => ({ course: id, name })),
				}),
			};
		}
		return {
			...about,
			weeks,
			periods: periods.map(({ from, to }) => `${from}-${to}`),
			...(group && { group }),
			courses: courses.map(({ id, ...course }) => ({ course: id, ...course })),
			...(lost && { not_understood: lost }),
		};
	});
}

/* ------------------------------------------------------------------ */
/* Changing                                                            */
/* ------------------------------------------------------------------ */

const NONE = "none";
const wordOf = (value: unknown) =>
	typeof value === "string" && value.trim() !== NONE
		? value.trim() || undefined
		: undefined;

const whenOf = (table: Timetable, slot: Slot) =>
	`day ${slot.day}, period ${slot.from}${slot.to > slot.from ? `-${slot.to}` : ""}, week ${writeWeeks(weeksOf(table, slot))}`;

function weeklyIn(table: Timetable, at: string, args: Args) {
	const text = wordOf(args.weeks);
	const odd = args.odd as Slot["odd"];
	const weeks = text === undefined ? undefined : readWeeks(text);
	if (weeks === null)
		return refuse(
			`${at}: \`weeks\` is like 1-8,10 and at most ${MAX_WEEKS}, not ${JSON.stringify(text)}.`,
		);
	const last = weeks?.[weeks.length - 1] ?? 0;
	if (last > table.weeks)
		refuse(
			`${at}: there is no week ${last}, the timetable has ${table.weeks}. If the term is longer, say its \`weeks\`.`,
		);
	const all = weeksOf(table, { weeks: text, odd });
	if (!all.length) refuse(`${at}: none of these weeks is ${odd}.`);
	return weeklyOf(table, all);
}

function slotsOf(table: Timetable, name: string, times: unknown): Slot[] {
	return ((times ?? []) as Args[]).map((time, i) => {
		const at = `${JSON.stringify(name)}, time ${i + 1}`;
		const from = Number(time.from);
		const to = Number(time.to ?? from);
		if (to < from) refuse(`${at}: \`to\` is before \`from\`.`);
		const place = wordOf(time.place);
		return {
			day: Number(time.day),
			from,
			to,
			...weeklyIn(table, at, time),
			...(place && { place }),
		};
	});
}

function periodsOf(given: unknown): Period[] | undefined {
	if (given === undefined) return undefined;
	const periods = readPeriods((given as string[]).join(","));
	if (!periods) return refuse("`periods` are like 08:00-08:45, each.");
	periods.forEach(({ from }, i) => {
		if (i && from < periods[i - 1].to)
			refuse(`Period ${i + 1} begins before period ${i} is over.`);
	});
	return periods;
}

/** What is said of the table itself; the rest is as it was. */
function factsOf(base: Timetable, args: Args): Timetable {
	const table: Timetable = { ...base };
	const { start } = args;
	if (args.name !== undefined) table.name = wordOf(args.name);
	if (start === NONE) table.start = undefined;
	else if (start !== undefined && start !== "") {
		if (!isDay(start)) return refuse("`start` is a date like 2027-03-01.");
		table.start = start;
	}
	if (args.weeks !== undefined) table.weeks = Number(args.weeks);
	table.periods = periodsOf(args.periods) ?? table.periods;
	if (args.group !== undefined) {
		const group = Number(args.group);
		const { length } = table.periods;
		if (length % group)
			refuse(`${length} periods cannot be in rows of ${group}.`);
		table.group = group;
	}
	return table;
}

/** The lowest that is free: the same wherever and however often it is done. */
export function freeId(taken: ReadonlySet<string>): string {
	let n = 1;
	while (taken.has(`c${n}`)) n++;
	return `c${n}`;
}

function courseOf(table: Timetable, id: string, args: Args): Course {
	const name =
		wordOf(args.name) ?? refuse("Each of the `courses` has to have a `name`.");
	const times = slotsOf(table, name, args.times);
	const teacher = wordOf(args.teacher);
	const note = wordOf(args.note);
	return {
		id,
		name,
		...(teacher && { teacher }),
		...(note && { note }),
		times,
		...(times.length
			? null
			: { weeks: weeklyIn(table, JSON.stringify(name), args).weeks }),
	};
}

const same = (a: Course, b: Course) =>
	a.name === b.name && (a.teacher ?? "") === (b.teacher ?? "");

/** Two of the same name and teacher are one course with more times. */
function withCourse(courses: readonly Course[], course: Course): Course[] {
	const at = course.times.length
		? courses.findIndex((each) => each.times.length && same(each, course))
		: -1;
	if (at < 0) return [...courses, course];
	const times = [...courses[at].times, ...course.times];
	return courses.map((each, i) => (i === at ? { ...each, times } : each));
}

/** All of it, but a course that was there stays the same one. */
function setTo(base: Timetable, args: Args): [Timetable, Set<string>] {
	const table = factsOf({ ...base, courses: [], lost: undefined }, args);
	const left = [...base.courses];
	const taken = new Set(base.courses.map(({ id }) => id));
	let courses: Course[] = [];
	for (const given of args.courses as Args[]) {
		const course = courseOf(table, "", given);
		const at = [
			left.findIndex((was) => same(was, course)),
			left.findIndex((was) => was.name === course.name),
		].find((i) => i >= 0);
		course.id = at === undefined ? freeId(taken) : left[at].id;
		const before = courses.length;
		courses = withCourse(courses, course);
		if (courses.length === before) continue;
		taken.add(course.id);
		if (at !== undefined) left.splice(at, 1);
	}
	return [{ ...table, courses }, new Set(courses.map(({ id }) => id))];
}

function updated(base: Timetable, args: Args): [Timetable, Set<string>] {
	const table = factsOf(base, args);
	const touched = new Set<string>();
	const there = (id: string) =>
		base.courses.find((course) => course.id === id) ??
		refuse(
			`There is no course ${JSON.stringify(id)} in it. Read it with \`read_timetable\`.`,
		);
	const gone = new Set(((args.remove ?? []) as string[]).map(there));
	let courses = base.courses.filter((course) => !gone.has(course));
	for (const given of (args.change ?? []) as Args[]) {
		const was = there(given.course as string);
		if (gone.has(was))
			refuse(`${was.id} is both in \`change\` and in \`remove\`.`);
		const next = courseOf(table, was.id, { ...was, ...given });
		courses = courses.map((course) => (course.id === was.id ? next : course));
		touched.add(was.id);
	}
	const taken = new Set(base.courses.map(({ id }) => id));
	for (const given of (args.add ?? []) as Args[]) {
		const course = courseOf(table, freeId(taken), given);
		taken.add(course.id);
		courses = withCourse(courses, course);
		const into = courses.find(
			(each) => each.id === course.id || same(each, course),
		);
		if (into) touched.add(into.id);
	}
	return [{ ...table, courses }, touched];
}

/** Refused where something cannot be. */
function checked([table, touched]: [Timetable, Set<string>]): Args {
	const { length } = table.periods;
	for (const course of table.courses)
		for (const [i, slot] of course.times.entries()) {
			const at = `${JSON.stringify(course.name)}, time ${i + 1}`;
			if (slot.to > length)
				refuse(
					`${at}: there is no period ${slot.to}, a day has ${length}. If there are more, say all \`periods\`; if you do not know when they begin, ask the user.`,
				);
			if (!weeksOf(table, slot).some((week) => week <= table.weeks))
				refuse(`${at}: it is only after week ${table.weeks}.`);
			if (!touched.has(course.id)) continue;
			const other = conflictOf(table, slot, `${course.id}/${i}`);
			if (other)
				refuse(
					`${at} (${whenOf(table, slot)}) is at the same time as ${JSON.stringify(other.course.name)} (${whenOf(table, other.slot)}). Look at the source again; if it says so, ask the user which one is right.`,
				);
		}
	return { ...toTimetable({ ...table }) };
}

/** All of it anew, or a new one. */
export const setTimetable = (props: Args | null, args: Args): Args | string =>
	orWhy(() => checked(setTo(toTimetable(props), args)));

/** A part of it. */
export const updateTimetable = (
	props: Args | null,
	args: Args,
): Args | string =>
	orWhy(() =>
		props
			? checked(updated(toTimetable(props), args))
			: refuse("There is no timetable here. Begin one with `set_timetable`."),
	);
