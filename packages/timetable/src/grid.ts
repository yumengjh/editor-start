/**
 * The week as a grid, as HTML: once for the view, whose parts can be pressed,
 * and once for a page without scripts. Nothing here needs a document.
 */
import { icons } from "./icons";
import { type Lesson, minutesOf, type Slot, type Timetable } from "./model";
import { escapeHtml as esc, shortPlace, type Words } from "./words";

const COLORS = 11;

/** `found`: read from a school's page, and not in the table yet. */
export type State = "found" | "new" | "changed" | "gone";
export interface Placed {
	lesson: Lesson;
	state?: State;
	/** Beside others at the same time. */
	lane: number;
	lanes: number;
	/** So many more have no room. */
	more: number;
}

/** By name, in the order the courses are in: next to each other never the same. */
export function colorsOf(names: readonly string[]) {
	const all = [...new Set(names)];
	return (name: string) => `tt-c${all.indexOf(name) % COLORS}`;
}

/** Those at the same time stand beside each other, `most` at once. */
export function placed(
	lessons: readonly { lesson: Lesson; state?: State }[],
	most = 2,
): Placed[] {
	const all: Placed[] = [];
	let group: Placed[] = [];
	let end = 0;
	const finish = () => {
		const lanes = Math.min(most, Math.max(0, ...group.map((p) => p.lane)) + 1);
		const over = group.filter((p) => p.lane >= most).length;
		for (const item of group) {
			if (item.lane >= most) continue;
			all.push({ ...item, lanes, more: item.lane === most - 1 ? over : 0 });
		}
		group = [];
	};
	for (const item of [...lessons].sort(
		(a, b) => a.lesson.slot.from - b.lesson.slot.from,
	)) {
		const { from, to } = item.lesson.slot;
		if (from > end) finish();
		let lane = 0;
		while (group.some((p) => p.lane === lane && p.lesson.slot.to >= from))
			lane++;
		group.push({ ...item, lane, lanes: 1, more: 0 });
		end = Math.max(end, to);
	}
	finish();
	return all;
}

/** The rows of the grid: which period is on which line. */
export function rowsOf({ periods, group = 1 }: Timetable) {
	const partOf = (period: number) => {
		const clock = periods[period - 1].from;
		return clock < "12:00" ? 0 : clock < "18:00" ? 1 : 2;
	};
	const rows: { from: number; to: number; part: number }[] = [];
	for (let from = 1; from <= periods.length; from += group)
		rows.push({
			from,
			to: Math.min(from + group - 1, periods.length),
			part: partOf(from),
		});
	return rows;
}

export interface GridOptions {
	at: Timetable;
	words: Words;
	/** Five days, or seven. */
	count: number;
	/** The name of each day, on top. */
	head(day: number, style: string): string;
	/** Of all days. */
	lessons: readonly Placed[];
	lesson(placed: Placed, style: string): string;
	/** The column of today. */
	today?: number;
	/** Minutes of the day: a line there, in the column of today. */
	clock?: number;
	/** Also where there are no lessons in the evening. */
	evening: boolean;
	/** Empty places can be pressed. */
	cells: boolean;
	/** Rows become as high as what is in them, where that is more. */
	grows?: boolean;
}

const HEAD = 6;
const GAP = 9;
const FOLD = 36;
/** Below the last lesson, as in the styles. */
const FOOT = 4;

export function drawGrid(options: GridOptions): string {
	const { at, words, count, lessons, today, clock } = options;
	const { t } = words;
	const rows = rowsOf(at);
	const night = rows.find((row) => row.part === 2);
	const folded =
		!options.evening &&
		night !== undefined &&
		night !== rows[0] &&
		!lessons.some(({ lesson }) => lesson.slot.to >= night.from);

	const row = options.grows ? "minmax(var(--tt-row),auto)" : "var(--tt-row)";
	const lines = ["var(--tt-head)"];
	const line: Record<number, number> = {};
	const parts: string[] = [];
	const cells: string[] = [];
	let gaps = 0;
	let fold = 0;
	for (const part of [0, 1, 2]) {
		const mine = rows.filter((each) => each.part === part);
		if (!mine.length) continue;
		// A step between the parts of the day, with its line in the middle.
		lines.push(`${gaps ? GAP : HEAD}px`);
		parts.push(
			`<i class="tt-line" data-part="" style="grid-area:${lines.length}/1/auto/-1"></i>`,
		);
		gaps++;
		if (part === 2 && folded) {
			lines.push(`${FOLD}px`);
			fold = lines.length;
			continue;
		}
		for (const each of mine) {
			if (each !== mine[0])
				parts.push(
					`<i class="tt-line" style="grid-area:${lines.length + 1}/2/auto/-1"></i>`,
				);
			const from = lines.length + 1;
			for (let period = each.from; period <= each.to; period++) {
				lines.push(row);
				line[period] = lines.length;
			}
			const label =
				each.to > each.from ? `${each.from}–${each.to}` : `${each.from}`;
			cells.push(
				`<div class="tt-period" style="grid-area:${from}/1/${lines.length + 1}/auto">${label}<small>${at.periods[each.from - 1].from}</small></div>`,
			);
			if (!options.cells) continue;
			for (let on = 1; on <= count; on++)
				cells.push(
					`<button type="button" class="tt-cell" tabindex="-1" data-do="cell:${on},${each.from},${each.to}" style="grid-area:${from}/${on + 1}/${lines.length + 1}/auto" aria-label="${esc(t("addAt", { day: words.day(on), period: label }))}">${icons.plus}</button>`,
				);
		}
	}
	const last = Object.values(line).length;
	if (today && today <= count) {
		parts.unshift(
			`<i class="tt-today" style="grid-area:1/${today + 1}/-1/auto"></i>`,
		);
		if (clock !== undefined) {
			const running = at.periods.findIndex(
				({ to }, i) => clock < minutesOf(to) && line[i + 1],
			);
			// Before the first one there is no place for it.
			if (running >= 0 && clock >= minutesOf(at.periods[0].from)) {
				const from = minutesOf(at.periods[running].from);
				const part = Math.max(
					0,
					(clock - from) / (minutesOf(at.periods[running].to) - from),
				);
				parts.push(
					`<i class="tt-now" style="grid-area:${line[running + 1]}/${today + 1};margin-top:calc(var(--tt-row)*${part.toFixed(3)} - 1px)"></i>`,
				);
			}
		}
	}
	const drawn = lessons.map((each) => {
		const { slot } = each.lesson;
		const { lane, lanes } = each;
		const beside =
			lanes > 1
				? `;width:calc(${100 / lanes}% - 2px);${lane ? `margin-left:calc(${(100 / lanes) * lane}% + 1px)` : ""}`
				: "";
		return options.lesson(
			each,
			`grid-area:${line[slot.from]}/${slot.day + 1}/${line[slot.to] + 1}/auto${beside}`,
		);
	});
	const heads = Array.from({ length: count }, (_, i) =>
		options.head(i + 1, `grid-area:1/${i + 2}`),
	);
	return `<div class="tt-week" ${at.group ? 'data-grouped=""' : ""} data-count="${count}" data-rows="${last}" data-fixed="${HEAD + (gaps - 1) * GAP + (folded ? FOLD : 0) + FOOT}" style="grid-template-columns:var(--tt-times) repeat(${count},minmax(0,1fr));grid-template-rows:${lines.join(" ")}">
		${parts.join("")}${heads.join("")}
		${cells.join("")}${fold ? (!options.grows ? `<button type="button" class="tt-fold" data-live="" data-do="evening" style="grid-area:${fold}/2/auto/-1">${t("evening")}${icons.down}</button>` : `<div class="tt-fold" style="grid-area:${fold}/2/auto/-1">${t("evening")}</div>`) : ""}
		${drawn.join("")}</div>`;
}

/** What stands in a lesson. */
export const lessonText = (
	{ course, slot }: { course: Lesson["course"]; slot: Slot },
	more = "",
) =>
	`<b>${esc(course.name)}</b>${slot.place ? `<span>${esc(shortPlace(slot.place))}</span>` : ""}${course.teacher ? `<span class="tt-more">${esc(course.teacher)}</span>` : ""}${more}`;
