/**
 * Reads the timetable of a school's own system, without a model and without a
 * request: what was copied from its page, or what its interface returned.
 *
 * It goes by the words and not by class names or columns. Tried with what the
 * systems of Qiangzhi ("强智") give out; any table of weekdays and periods can
 * be read as far as it says the same things.
 */
import {
	addCourses,
	addDays,
	type Course,
	clockOf,
	dayOf,
	emptyTimetable,
	isClock,
	MAX_PERIODS,
	MAX_WEEKS,
	minutesOf,
	mondayOf,
	newId,
	type Period,
	readWeeks,
	type Slot,
	type Timetable,
	usualPeriods,
	weekdayOf,
	weeklyOf,
	writeWeeks,
} from "./model";

/** What was read so far. Several pastes go into one. */
export interface Found {
	courses: Course[];
	periods?: Period[];
	group?: number;
	/** The Monday of the first week. */
	start?: string;
	/** The weeks whose lessons were read. A school gives out one at a time. */
	read: number[];
	/** One of these is the week that was read last: only the user knows. */
	ask?: number[];
	/** What had no meaning here, to be shown. */
	lost: string[];
	/** Kept for the next paste. */
	clues: Clues;
}

interface Clues {
	/** The week a request asked for. */
	week?: number;
	/** The first year of a school year, and which half of it. */
	term?: [year: number, half: number];
	/** Month and day of a Monday: the head of the table that was read. */
	monday?: string;
	/** A Monday of the school's calendar: its week, its day, perhaps its month. */
	calendar?: { week: number; date: number; month?: string }[];
	/** The month a request asked for, "2026-12". */
	month?: string;
	/** The weeks that all lessons of one table have in common. */
	common?: number[];
}

/* ------------------------------------------------------------------ */
/* Markup into cells                                                   */
/* ------------------------------------------------------------------ */

interface Line {
	text: string;
	hidden: boolean;
}
interface Cell {
	rows: number;
	columns: number;
	/** One for each lesson in it. */
	items: Line[][];
}

const ENTITIES: Record<string, string> = {
	amp: "&",
	lt: "<",
	gt: ">",
	quot: '"',
	nbsp: " ",
	ldquo: "“",
	rdquo: "”",
	middot: "·",
};
const decode = (text: string) =>
	text.replace(/&(#x?[\da-f]+|\w+);/gi, (all, name: string) => {
		if (name[0] !== "#") return ENTITIES[name.toLowerCase()] ?? all;
		const code =
			name[1].toLowerCase() === "x"
				? Number.parseInt(name.slice(2), 16)
				: Number(name.slice(1));
		return code > 0 && code < 0x110000 ? String.fromCodePoint(code) : "";
	});

const TOKENS =
	/<!--[\s\S]*?-->|<(script|style)\b[\s\S]*?<\/\1\s*>|<(\/?)([a-z][\w-]*)((?:"[^"]*"|'[^']*'|[^>"'])*)>|[^<]+|</gi;
const VOID = /^(br|img|input|hr|meta|link|col|wbr)$/;
const BREAKS = /^(br|div|p|li|ul|ol|td|th|tr|hr|h\d)$/;

/** All tables of a page, one row after the other. Scripts are never run. */
function rowsOf(html: string): Cell[][] {
	const rows: Cell[][] = [];
	const stack: { tag: string; hidden: boolean }[] = [];
	let cell: Cell | null = null;
	let text = "";
	const hidden = () => stack.some((el) => el.hidden);
	const flush = () => {
		const said = decode(text).replace(/\s+/g, " ").trim();
		text = "";
		if (said && cell)
			cell.items[cell.items.length - 1].push({ text: said, hidden: hidden() });
	};
	for (const [token, script, close, name, rest] of html.matchAll(TOKENS)) {
		if (script || token.startsWith("<!--")) continue;
		if (!name) {
			text += token;
			continue;
		}
		const tag = name.toLowerCase();
		if (BREAKS.test(tag)) flush();
		if (close) {
			const at = stack.map((el) => el.tag).lastIndexOf(tag);
			if (at >= 0) stack.length = at;
			if (tag === "td" || tag === "th") cell = null;
			continue;
		}
		if (tag === "tr") rows.push([]);
		if (tag === "td" || tag === "th") {
			const span = (of: string) =>
				Math.min(
					Math.max(
						Number(rest.match(new RegExp(`${of}=["']?(\\d+)`, "i"))?.[1] ?? 1),
						1,
					),
					60,
				);
			cell = { rows: span("rowspan"), columns: span("colspan"), items: [[]] };
			if (!rows.length) rows.push([]);
			rows[rows.length - 1].push(cell);
		}
		if (tag === "li" && cell?.items[cell.items.length - 1].length)
			cell.items.push([]);
		if (!VOID.test(tag))
			stack.push({ tag, hidden: /display:\s*none/i.test(rest) });
	}
	flush();
	return rows;
}

/** Where each cell really is: one above can reach down into its row. */
function placed(rows: Cell[][]): { cell: Cell; row: number; column: number }[] {
	const taken = new Set<string>();
	return rows.flatMap((cells, row) => {
		let column = 0;
		return cells.map((cell) => {
			while (taken.has(`${row},${column}`)) column++;
			for (let r = 0; r < cell.rows; r++)
				for (let c = 0; c < cell.columns; c++)
					taken.add(`${row + r},${column + c}`);
			return { cell, row, column };
		});
	});
}

/* ------------------------------------------------------------------ */
/* Words                                                               */
/* ------------------------------------------------------------------ */

const DAY = /(?:星期|周|礼拜)([一二三四五六日天])/;
const dayOfWord = (word: string) => "一二三四五六日".indexOf(word) + 1 || 7;

const WEEKS =
	/[[{(（]?\s*第?\s*(\d{1,2}(?:\s*[-~–]\s*\d{1,2})?(?:\s*[,，、]\s*\d{1,2}(?:\s*[-~–]\s*\d{1,2})?)*)\s*(?:周|[(（]周[)）])\s*[\]})）]?\s*(?:[|(（[]?\s*(单|双)\s*周?\s*[)）\]}]?)?/;
const PERIODS =
	/第?\s*[[(（]?\s*(\d{1,2}(?:\s*[-~–、,]\s*\d{1,2})*)\s*[\])）]?\s*(?:小节|节)/;
const SPAN = /(\d{1,2}[:：]\d{2})\s*[-~–至]+\s*(\d{1,2}[:：]\d{2})/;
const TEACHER = /^(?:任课|授课|主讲)?(?:教师|老师)\s*[:：]\s*(.*)$/;
const PLACE = /^(?:上课)?(?:地点|教室|场地|校区教室)\s*[:：]\s*(.*)$/;
const PLACE_LIKE = /\d{2,}|楼|室|馆|场|机房|中心|校区|线上/;

function weeksIn(text: string): number[] | null {
	const found = text.match(WEEKS);
	const weeks = found && readWeeks(found[1].replace(/\s+/g, ""));
	if (!weeks) return null;
	const rest = found[2] === "单" ? 1 : found[2] === "双" ? 0 : -1;
	return rest < 0 ? weeks : weeks.filter((week) => week % 2 === rest);
}

function spanIn(text: string): [number, number] | null {
	const numbers = text.match(PERIODS)?.[1].match(/\d+/g)?.map(Number);
	if (!numbers) return null;
	const [from, to] = [Math.min(...numbers), Math.max(...numbers)];
	return from >= 1 && to <= MAX_PERIODS ? [from, to] : null;
}

const clock = (text: string) => {
	const said = text.replace("：", ":").padStart(5, "0");
	return isClock(said) ? said : null;
};

interface Row {
	span: [number, number] | null;
	time: Period | null;
}

/** "第一大节 (01、02小节) 08:30~10:00", "3 10:00-10:45", "第3节" */
function rowOf(text: string): Row {
	const times = text.match(SPAN);
	const [from, to] = [times && clock(times[1]), times && clock(times[2])];
	const plain = text.replace(SPAN, "").match(/^\D*(\d{1,2})\D*$/);
	const only = Number(plain?.[1]);
	return {
		span:
			spanIn(text) ?? (only >= 1 && only <= MAX_PERIODS ? [only, only] : null),
		time: from && to && from < to ? { from, to } : null,
	};
}

interface Raw {
	name: string;
	teacher?: string;
	place?: string;
	note?: string;
	day: number;
	from: number;
	to: number;
	weeks: number[];
}

/** One lesson out of its lines; what it does not say is where it stands. */
function lessonOf(
	lines: Line[],
	at: { day?: number; span?: [number, number] | null },
): Raw | null {
	const free: string[] = [];
	const notes: string[] = [];
	let teacher: string | undefined;
	let place: string | undefined;
	let weeks: number[] | null = null;
	let span: [number, number] | null = null;
	let day: number | undefined;
	for (const { text, hidden } of lines) {
		if (hidden) {
			notes.push(text);
			continue;
		}
		const said = { teacher: text.match(TEACHER), place: text.match(PLACE) };
		if (said.teacher) teacher = said.teacher[1] || undefined;
		else if (said.place) place = said.place[1] || undefined;
		else {
			// What is left when all that is understood is taken out is a word of its own.
			let rest = text;
			const taken = weeksIn(rest);
			if (taken) {
				weeks ??= taken;
				rest = rest.replace(WEEKS, " ");
			}
			const periods = spanIn(rest);
			if (periods) {
				span ??= periods;
				rest = rest.replace(PERIODS, " ");
			}
			const word = (taken || periods) && rest.match(DAY);
			if (word || /^(?:星期|周)[一二三四五六日天]$/.test(rest.trim())) {
				day ??= dayOfWord((word || (rest.match(DAY) as string[]))[1]);
				rest = rest.replace(DAY, " ");
			}
			rest = rest.replace(/^[\s,，;；|/]+|[\s,，;；|/]+$/g, "");
			if (/[\p{L}\d]/u.test(rest)) free.push(rest);
		}
	}
	const name = free.shift();
	day ??= at.day;
	span ??= at.span ?? null;
	if (!name || !day || !span || !weeks) return null;
	for (const word of free)
		if (!place && PLACE_LIKE.test(word)) place = word;
		else if (!teacher && word.length <= 4) teacher = word;
		else notes.push(word);
	return {
		name,
		teacher,
		place,
		note: notes.join("，") || undefined,
		day,
		from: span[0],
		to: span[1],
		weeks,
	};
}

/* ------------------------------------------------------------------ */
/* One table                                                           */
/* ------------------------------------------------------------------ */

const textIn = (cell: Cell) =>
	cell.items
		.flat()
		.filter((line) => !line.hidden)
		.map((line) => line.text)
		.join(" ");

function readTable(html: string) {
	const cells = placed(rowsOf(html));
	const days = new Map<number, number>();
	const rows = new Map<number, Row>();
	const raws: Raw[] = [];
	const loose: { name: string; weeks: number[] }[] = [];
	const lost: string[] = [];
	let monday: string | undefined;
	const labels = new Set<Cell>();
	// First what the rows and columns are: a lesson can reach into rows below it.
	for (const { cell, row, column } of cells) {
		const text = textIn(cell);
		const head = !weeksIn(text) && text.match(DAY);
		if (head && text.length < 20) {
			labels.add(cell);
			const day = dayOfWord(head[1]);
			days.set(column, day);
			const date = text.match(/(\d{1,2})[-/.月](\d{1,2})/);
			if (date && day === 1)
				monday = `${date[1].padStart(2, "0")}-${date[2].padStart(2, "0")}`;
		} else if (!days.has(column) && !/^备注/.test(text)) {
			const label = rowOf(text);
			if (!label.span && !label.time) continue;
			labels.add(cell);
			for (let r = row; r < row + cell.rows; r++)
				if (!rows.get(r)?.span) rows.set(r, label);
		}
	}
	for (const { cell, row, column } of cells) {
		if (labels.has(cell)) continue;
		for (const lines of cell.items) {
			if (!lines.some((line) => !line.hidden)) continue;
			const last = rows.get(row + cell.rows - 1)?.span;
			const first = rows.get(row)?.span;
			const raw = lessonOf(lines, {
				day: days.get(column),
				span: first && last ? [first[0], last[1]] : first,
			});
			if (raw) raws.push(raw);
			else if (days.size && (cell.columns > 1 || days.has(column)))
				// Below the table: "Name 1-8周; Name 3周"
				for (const part of lines
					.map((line) => line.text)
					.join(" ")
					.split(/[;；]/)) {
					const weeks = weeksIn(part);
					const name = part.replace(WEEKS, " ").replace(/\s+/g, " ").trim();
					if (weeks && name) loose.push({ name, weeks });
					else if (name) lost.push(name);
				}
		}
	}
	return { raws, loose, lost, rows: [...rows.values()], monday };
}

const same = (a: readonly number[], b: readonly number[]) =>
	a.length === b.length && a.every((value, i) => value === b[i]);

/** Two double lessons after each other are one: the table only has rows. */
function joined(raws: Raw[]): Raw[] {
	const out: Raw[] = [];
	for (const raw of [...raws].sort(
		(a, b) => a.day - b.day || a.from - b.from,
	)) {
		const before = out.find(
			(other) =>
				other.day === raw.day &&
				other.to + 1 >= raw.from &&
				other.from <= raw.from &&
				other.name === raw.name &&
				other.teacher === raw.teacher &&
				other.place === raw.place &&
				same(other.weeks, raw.weeks),
		);
		if (before) before.to = Math.max(before.to, raw.to);
		else out.push({ ...raw });
	}
	return out;
}

function toCourses({ raws, loose }: ReturnType<typeof readTable>): Course[] {
	const courses: Course[] = [];
	for (const raw of joined(raws)) {
		let course = courses.find(
			(c) => c.name === raw.name && c.teacher === raw.teacher,
		);
		if (!course) {
			course = {
				id: newId(),
				name: raw.name,
				...(raw.teacher ? { teacher: raw.teacher } : null),
				...(raw.note ? { note: raw.note } : null),
				times: [],
			};
			courses.push(course);
		}
		const slot: Slot = {
			day: raw.day,
			from: raw.from,
			to: raw.to,
			...weeklyOf({ weeks: MAX_WEEKS }, raw.weeks, true),
			...(raw.place ? { place: raw.place } : null),
		};
		course.times.push(slot);
	}
	for (const { name, weeks } of loose)
		courses.push({
			id: newId(),
			name,
			times: [],
			weeks: writeWeeks(weeks),
		});
	return courses;
}

/** Rows of several periods only tell when they begin and end as a whole. */
function periodsOf(rows: Row[]): Pick<Found, "periods" | "group"> {
	const known = rows
		.filter((r): r is { span: [number, number]; time: Period } =>
			Boolean(r.span && r.time),
		)
		.filter((r, i, all) => all.findIndex((o) => same(o.span, r.span)) === i)
		.sort((a, b) => a.span[0] - b.span[0]);
	const periods: Period[] = [];
	for (const { span, time } of known) {
		// Not one after the other: half a list would put lessons at wrong times.
		if (span[0] !== periods.length + 1) return {};
		const count = span[1] - span[0] + 1;
		const from = minutesOf(time.from);
		const each = (minutesOf(time.to) - from) / count;
		for (let i = 0; i < count; i++)
			periods.push({
				from: clockOf(Math.round(from + each * i)),
				to: clockOf(Math.round(from + each * (i + 1))),
			});
	}
	if (!periods.length) return {};
	const sizes = new Set(known.map(({ span }) => span[1] - span[0] + 1));
	const [size] = sizes;
	return {
		periods,
		...(sizes.size === 1 && size > 1 && size <= 4 ? { group: size } : null),
	};
}

/* ------------------------------------------------------------------ */
/* Weeks and dates                                                     */
/* ------------------------------------------------------------------ */

const DIGITS = "零一二三四五六七八九";
function numberOf(word: string): number {
	if (/^\d+$/.test(word)) return Number(word);
	const [tens, ones] = word.includes("十") ? word.split("十") : ["", word];
	const ten = word.includes("十") ? (tens ? DIGITS.indexOf(tens) : 1) : 0;
	return ten * 10 + (ones ? DIGITS.indexOf(ones) : 0);
}

/**
 * The school's own calendar of a month: "第十八周 28 29 30 31". The first row can
 * begin with empty days and the last one just ends, so only a week that has all
 * its seven days, or begins after another one, tells its Monday.
 */
function readCalendar(source: string, month?: string): Clues["calendar"] {
	const text = decode(source.replace(TOKENS, (t) => (t[0] === "<" ? " " : t)));
	const parts = text.split(/第([一二三四五六七八九十\d]{1,3})周/).slice(1);
	const mondays: NonNullable<Clues["calendar"]> = [];
	for (let i = 0; i + 1 < parts.length; i += 2) {
		const dates = (parts[i + 1].match(/\d{1,2}/g) ?? []).map(Number);
		const running = dates.every((d, n) => !n || d === dates[n - 1] + 1);
		if (!dates.length || !running) continue;
		if (dates.length === 7 || i > 0)
			mondays.push({ week: numberOf(parts[i]), date: dates[0], month });
	}
	return mondays.length > 1 ? mondays : undefined;
}

/** The year is nowhere: the term has it, or the weekday and what is near. */
function mondayFrom(date: string, clues: Clues, now: Date): string | null {
	const month = Number(date.slice(0, 2));
	if (clues.term) {
		const [year, half] = clues.term;
		const day = `${half === 1 && month >= 7 ? year : year + 1}-${date}`;
		if (weekdayOf(day) === 1) return day;
	}
	const year = now.getFullYear();
	const today = dayOf(now);
	const far = (day: string) =>
		Math.abs(new Date(day).getTime() - new Date(today).getTime());
	return (
		[year, year - 1, year + 1]
			.map((y) => `${y}-${date}`)
			.filter((day) => weekdayOf(day) === 1)
			.sort((a, b) => far(a) - far(b))[0] ?? null
	);
}

function startFrom(clues: Clues, now: Date): string | undefined {
	const { monday, week, calendar = [] } = clues;
	for (const { week: nth, date, month } of calendar) {
		const day = String(date).padStart(2, "0");
		if (month) return addDays(mondayOf(`${month}-${day}`), (1 - nth) * 7);
		if (monday?.endsWith(`-${day}`)) {
			const first = mondayFrom(monday, clues, now);
			if (first) return addDays(first, (1 - nth) * 7);
		}
	}
	const first = monday && week && mondayFrom(monday, clues, now);
	return first ? addDays(first, (1 - week) * 7) : undefined;
}

/** What a request says of what it asked for. Its cookies are not looked at. */
function cluesIn(text: string): Clues {
	const week = Number(text.match(/[?&]zc=(\d{1,2})\b/)?.[1]);
	const term = text.match(/[?&]xnxq01id=(\d{4})-\d{4}-(\d)/);
	const month = text.match(/[?&]ny=(\d{4}-\d{2})\b/)?.[1];
	return {
		...(week >= 1 && week <= MAX_WEEKS ? { week } : null),
		...(term ? { term: [Number(term[1]), Number(term[2])] as const } : null),
		...(month ? { month } : null),
	} as Clues;
}

/* ------------------------------------------------------------------ */
/* All of it                                                           */
/* ------------------------------------------------------------------ */

export interface Source {
	/** The text/html of the clipboard. */
	html?: string;
	text?: string;
}

/**
 * Read one more paste. Null: there is nothing of a timetable in it. `week` is
 * the user's answer to `ask`.
 */
export function readSchool(
	source: Source,
	before?: Found | null,
	now = new Date(),
): Found | null {
	const text = source.text ?? "";
	const html = /<(table|ul|td)\b/i.test(text) ? text : (source.html ?? "");
	const said = cluesIn(text);
	const table = readTable(html);
	const calendar = table.raws.length
		? undefined
		: readCalendar(html || text, said.month ?? before?.clues.month);
	const courses = toCourses(table);
	if (!courses.length && !calendar && !Object.keys(said).length) return null;

	const clues: Clues = { ...before?.clues, ...said };
	if (calendar) clues.calendar = calendar;
	if (table.raws.length) {
		if (table.monday) clues.monday = table.monday;
		// A new table, a new week: the one before does not count any more.
		if (!said.week && before?.courses.length) delete clues.week;
		clues.common = table.raws
			.map((raw) => raw.weeks)
			.reduce((all, weeks) => all.filter((week) => weeks.includes(week)));
	}
	return settle(
		{
			courses: addCourses(
				{ ...emptyTimetable(), courses: before?.courses ?? [] },
				courses,
			).courses,
			...(before?.periods
				? { periods: before.periods, group: before.group }
				: periodsOf(table.rows)),
			start: before?.start,
			read: before?.read ?? [],
			lost: [...new Set([...(before?.lost ?? []), ...table.lost])],
			clues,
		},
		now,
	);
}

/** Which week it is, as far as anything tells. */
function settle(found: Found, now: Date): Found {
	const { clues } = found;
	const { ask: _, ...rest } = found;
	const { common = [], monday } = clues;
	let start = startFrom(clues, now) ?? found.start;
	let week = clues.week;
	const first = monday && mondayFrom(monday, clues, now);
	if (start && first && !week)
		week =
			Math.round(
				(new Date(first).getTime() - new Date(start).getTime()) / 604_800_000,
			) + 1;
	// A table of one week only has lessons of that week.
	if (!week && monday && common.length === 1) week = common[0];
	if (week && !start) start = startFrom({ ...clues, week }, now);
	const next: Found = { ...rest, clues: { ...clues, week } };
	if (start) next.start = start;
	if (week && found.courses.length)
		next.read = [...new Set([...found.read, week])].sort((a, b) => a - b);
	else if (monday && common.length > 1) next.ask = common;
	return next;
}

/** The user said which week it is. */
export const tellWeek = (found: Found, week: number, now = new Date()) =>
	settle({ ...found, clues: { ...found.clues, week } }, now);

/**
 * The table as it would be with what was found. In one without courses the
 * school's own periods and dates take the place of those it began with.
 */
export function withFound(table: Timetable, found: Found): Timetable {
	const fresh = table.courses.length === 0;
	const last = Math.max(
		1,
		...found.read,
		...found.courses.flatMap(({ times, weeks }) =>
			[...times.map((slot) => slot.weeks), weeks].flatMap(
				(said) => (said && readWeeks(said)?.at(-1)) || 1,
			),
		),
	);
	const used = Math.max(
		1,
		...found.courses.flatMap((c) => c.times.map((slot) => slot.to)),
	);
	const same = found.periods?.length === table.periods.length;
	const periods = [
		...((fresh || same ? found.periods : undefined) ?? table.periods),
	];
	const more = found.periods ?? usualPeriods();
	while (periods.length < used) {
		const next = more[periods.length];
		const end = minutesOf(periods[periods.length - 1].to);
		periods.push(
			next && minutesOf(next.from) >= end
				? next
				: {
						from: clockOf(Math.min(end + 10, 1438)),
						to: clockOf(Math.min(end + 55, 1439)),
					},
		);
	}
	const group = fresh || same ? (found.group ?? table.group) : table.group;
	const { group: _, ...rest } = table;
	return {
		...rest,
		weeks: fresh ? Math.max(last, 1) : Math.max(table.weeks, last),
		periods,
		...(group && periods.length % group === 0 ? { group } : null),
		...(found.start && (fresh || !table.start) ? { start: found.start } : null),
	};
}
