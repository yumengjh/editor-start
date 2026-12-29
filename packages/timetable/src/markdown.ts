/**
 * A timetable as text: one line for each lesson, in a fenced block named
 * "timetable". Other programs show it as it is, and people and models can read
 * and write it.
 */
import {
	type Course,
	isClock,
	isDay,
	lessonsOf,
	type Period,
	readWeeks,
	type Slot,
	type Timetable,
	toTimetable,
} from "./model";

const NAMES = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

const cell = (text = "") =>
	text
		.replace(/\s*\n\s*/g, " ")
		.replace(/[\\|]/g, "\\$&")
		.trim();

/** Not a lookbehind: Safari before 16.4 stops at one. */
const cellsOf = (text: string) =>
	(text.match(/(?:\\.|[^\\|])*(?:\||$)/g) ?? []).map((part) =>
		part
			.replace(/\|$/, "")
			.trim()
			.replace(/\\([\\|])/g, "$1"),
	);

const line = (cells: (string | undefined)[]) =>
	cells
		.map(cell)
		.join(" | ")
		.replace(/(\s*\|)+\s*$/, "")
		.trimEnd();

const weekly = ({ weeks, odd }: Pick<Slot, "weeks" | "odd">) =>
	[weeks, odd].filter(Boolean).join(" ");

/** What is inside the fence. */
export function writeTimetable(table: Timetable): string {
	const { name, start, weeks, periods, group, courses, lost = [] } = table;
	return [
		name && `name: ${name.replace(/\s+/g, " ")}`,
		start && `start: ${start}`,
		`weeks: ${weeks}`,
		`periods: ${periods.map(({ from, to }) => `${from}-${to}`).join(", ")}`,
		group && `group: ${group}`,
		...lessonsOf(table).map(({ course, slot }) =>
			line([
				`${NAMES[slot.day - 1]} ${slot.from}${slot.to > slot.from ? `-${slot.to}` : ""}`,
				course.name,
				slot.place,
				course.teacher,
				weekly(slot),
				course.note,
			]),
		),
		...courses
			.filter((course) => !course.times.length)
			.map(({ name, teacher, weeks, note }) =>
				line(["-", name, "", teacher, weeks, note]),
			),
		...lost,
	]
		.filter(Boolean)
		.join("\n");
}

function readPeriods(text: string): Period[] | null {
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

function readWeekly(text: string): Pick<Slot, "weeks" | "odd"> | null {
	const odd = text.match(/\b(odd|even)\b/)?.[1] as Slot["odd"];
	const weeks = text.replace(/\b(odd|even)\b/, "").trim();
	if (weeks && !readWeeks(weeks)) return null;
	return { ...(weeks ? { weeks } : null), ...(odd ? { odd } : null) };
}

/**
 * Read it again. A line that means nothing here is kept in `lost`: nothing
 * that somebody wrote goes away without a word.
 */
export function readTimetable(source: string): Timetable {
	const facts: Record<string, unknown> = {};
	const lost: string[] = [];
	const courses: Course[] = [];
	const spans: [Course, Slot, string][] = [];
	for (const raw of source.split("\n")) {
		const text = raw.trim();
		if (!text) continue;
		const [, key, value] =
			text.match(/^(name|start|weeks|periods|group):\s*(.*)$/) ?? [];
		if (key) {
			const read =
				key === "name"
					? value
					: key === "start"
						? isDay(value) && value
						: key === "periods"
							? readPeriods(value)
							: /^\d+$/.test(value) && Number(value);
			if (read) facts[key] = read;
			else lost.push(text);
			continue;
		}
		const cells = cellsOf(text);
		const [when, name, place, teacher, weeks = "", note] = cells;
		const at = when.match(/^(\w{3})\w*\s+(\d{1,2})(?:\s*-\s*(\d{1,2}))?$/);
		const day = at
			? NAMES.findIndex((d) => d.toLowerCase() === at[1].toLowerCase()) + 1
			: 0;
		const said = readWeekly(weeks);
		if (!name || !said || (when !== "-" && !day)) {
			lost.push(text);
			continue;
		}
		const about = {
			name,
			...(teacher ? { teacher } : null),
			...(note ? { note } : null),
		};
		if (when === "-") {
			const id = `c${courses.length + 1}`;
			courses.push({ id, ...about, times: [], ...(said.weeks ? said : null) });
			continue;
		}
		const from = Number(at?.[2]);
		const slot: Slot = {
			day,
			from,
			to: Number(at?.[3] ?? from),
			...said,
			...(place ? { place } : null),
		};
		let course = courses.find(
			(c) =>
				c.times.length > 0 &&
				c.name === name &&
				(c.teacher ?? "") === (teacher ?? ""),
		);
		if (!course) {
			course = { id: `c${courses.length + 1}`, ...about, times: [] };
			courses.push(course);
		}
		course.times.push(slot);
		if (note) course.note ??= note;
		spans.push([course, slot, text]);
	}
	// Periods that are not there: said, not drawn. Their course goes with them,
	// or it would be one without a fixed time.
	const { length } = toTimetable(facts).periods;
	for (const [course, slot, text] of spans)
		if (slot.to > length || slot.from < 1 || slot.to < slot.from) {
			lost.push(text);
			course.times.splice(course.times.indexOf(slot), 1);
			if (!course.times.length) courses.splice(courses.indexOf(course), 1);
		}
	const table = toTimetable({ ...facts, courses });
	return lost.length ? { ...table, lost } : table;
}
