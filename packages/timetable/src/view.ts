/**
 * The timetable itself: a week or a day of it, in whatever width it is given.
 * Plain DOM; it is drawn anew after each change, which is some hundred small
 * elements.
 */
import { openCard } from "./card";
import { type Compared, compareTimetables } from "./compare";
import { icons } from "./icons";
import type { Found } from "./import";
import { withFound } from "./import";
import { calm, isDark, type Layer } from "./layer";
import { endOf, lessonsIn, startOf } from "./lessons";
import { type Translate, translator } from "./locale";
import {
	addCourses,
	type Course,
	conflictOf,
	dateOf,
	dayIn,
	dayOf,
	dropEntry,
	type Entry,
	isIn,
	keyOf,
	type Lesson,
	lessonsOf,
	minutesOf,
	newIn,
	putEntry,
	type Slot,
	type Timetable,
	weekdayOf,
	weekOf,
} from "./model";
import { openAsk, openImport, openSettings } from "./settings";
import { escapeHtml as esc, shortPlace, wordsOf } from "./words";

export interface TimetableOptions {
	table: Timetable;
	readOnly?: boolean;
	/**
	 * What it was, where this is only proposed: what is different is drawn on it.
	 * Each lesson can still be changed; new ones are not added there.
	 */
	was?: Timetable;
	/** "zh", "en". Default: of the page. */
	locale?: string;
	/** Words from elsewhere, asked for as "timetable.add". */
	translate?: Translate;
	/** Take the height of the element, with the whole week in it where it fits. */
	fill?: boolean;
	/** Its own buttons for settings and "+". Default true. */
	actions?: boolean;
	now?(): Date;
	onChange?(table: Timetable): void;
	/**
	 * Something an assistant is to make a timetable of, as it was pasted. With
	 * this there is a button for it.
	 */
	onAsk?(text: string): void;
	/**
	 * A card covers the page. `close` closes it: for an app whose back button does
	 * not reach the page.
	 */
	onOpen?(close: () => void): void;
	onClose?(): void;
}

export interface TimetableView {
	update(options: Partial<TimetableOptions>): void;
	/** The same as its own buttons; the card comes out of `from`. */
	add(from?: Element): void;
	settings(from?: Element): void;
	importSchool(from?: Element): void;
	/** Only with `onAsk`. */
	ask(from?: Element): void;
	destroy(): void;
}

const COLORS = 11;
/** Widths of its own element, not of the page. */
const sizeOf = (width: number) =>
	width >= 1080 ? "l" : width >= 700 ? "m" : "s";

/** `found`: read from a school's page, and not in the table yet. */
type State = "found" | "new" | "changed" | "gone";
interface Placed {
	lesson: Lesson;
	state?: State;
	/** Beside others at the same time. */
	lane: number;
	lanes: number;
	/** So many more have no room. */
	more: number;
}

export function createTimetable(
	host: HTMLElement,
	given: TimetableOptions,
): TimetableView {
	let options = { ...given };
	const root = document.createElement("div");
	host.append(root);
	const now = () => options.now?.() ?? new Date();
	const locale = () =>
		options.locale ?? (document.documentElement.lang || navigator.language);
	const words = () =>
		wordsOf(options.translate ?? translator(locale()), locale());

	let table = options.table;
	let size = "s";
	let mode: "week" | "day" = "week";
	let evening = false;
	let found: Found | null = null;
	let layer: Layer | null = null;
	let undo: { from: Timetable; to: Timetable } | null = null;
	let undoTimer: ReturnType<typeof setTimeout> | undefined;
	let drawnAt = "";
	let known: { was: Timetable; now: Timetable; compared: Compared } | null =
		null;

	/** With what is only proposed. */
	const drawn = () => (found ? withFound(table, found) : table);
	const fresh = () => (found ? newIn(drawn(), found.courses) : []);
	const freshLessons = () =>
		lessonsOf({ ...drawn(), courses: fresh() as Course[] });
	const compared = (): Compared | null => {
		const { was } = options;
		if (!was) return null;
		if (known?.was !== was || known.now !== table)
			known = { was, now: table, compared: compareTimetables(was, table) };
		return known.compared;
	};
	const columns = () =>
		[...lessonsOf(table), ...freshLessons(), ...(compared()?.gone ?? [])].some(
			({ slot }) => slot.day > 5,
		)
			? 7
			: 5;
	const today = () => dayOf(now());
	const thisWeek = () => weekOf(drawn(), today());
	const start = () => {
		const at = drawn();
		const day = weekdayOf(today());
		return {
			week:
				weekOf(at, today()) ?? (at.start && today() > at.start ? at.weeks : 1),
			day: day > columns() ? 1 : day,
		};
	};
	let { week, day } = start();

	/* -------------------------------------------------------------- */
	/* Drawing                                                         */
	/* -------------------------------------------------------------- */

	/** By name, in the order the courses are in: next to each other never the same. */
	const colors = () => {
		const names = [
			...new Set(
				[
					...table.courses,
					...fresh(),
					...(compared()?.gone ?? []).map(({ course }) => course),
				].map((course) => course.name),
			),
		];
		return (name: string) => `tt-c${names.indexOf(name) % COLORS}`;
	};
	const shows = (lesson: Lesson) =>
		!drawn().start || isIn(drawn(), lesson.slot, week);
	const isPast = (slot: Slot) => {
		const date = dayIn(drawn(), week, slot.day);
		if (!date) return false;
		if (date !== today()) return date < today();
		const time = now().getHours() * 60 + now().getMinutes();
		return minutesOf(endOf(drawn(), slot)) <= time;
	};

	/** Those at the same time stand beside each other, two at most. */
	function placedOn(on: number): Placed[] {
		const lessons = [
			...lessonsOf(table).map((lesson) => ({
				lesson,
				state: compared()?.states.get(keyOf(lesson)) as State | undefined,
			})),
			...freshLessons().map((lesson) => ({ lesson, state: "found" as State })),
			...(compared()?.gone ?? [])
				// The day may be shorter now.
				.filter(({ slot }) => slot.to <= table.periods.length)
				.map((lesson) => ({ lesson, state: "gone" as State })),
		]
			.filter(
				({ lesson, state }) =>
					lesson.slot.day === on && (state || shows(lesson)),
			)
			.sort((a, b) => a.lesson.slot.from - b.lesson.slot.from);
		const placed: Placed[] = [];
		let group: Placed[] = [];
		let end = 0;
		const finish = () => {
			const lanes = Math.min(2, Math.max(0, ...group.map((p) => p.lane)) + 1);
			const over = group.filter((p) => p.lane > 1).length;
			for (const item of group) {
				if (item.lane > 1) continue;
				placed.push({ ...item, lanes, more: item.lane === 1 ? over : 0 });
			}
			group = [];
		};
		for (const item of lessons) {
			const { from, to } = item.lesson.slot;
			if (from > end) finish();
			let lane = 0;
			while (group.some((p) => p.lane === lane && p.lesson.slot.to >= from))
				lane++;
			group.push({ ...item, lane, lanes: 1, more: 0 });
			end = Math.max(end, to);
		}
		finish();
		return placed;
	}

	const weekday = (on: number, attributes = "") => {
		const w = words();
		const date = dayIn(drawn(), week, on);
		const isToday = date ? date === today() : weekdayOf(today()) === on;
		return `<button type="button" class="tt-day" data-do="day:${on}" ${isToday ? 'data-today=""' : ""} ${on === day ? 'data-picked=""' : ""} ${attributes}><span>${w.day(on)}</span>${date ? `<b>${dateOf(date).getDate()}</b>` : ""}`;
	};

	/** The rows of the grid: which period is on which line. */
	function rowsOf() {
		const { periods, group = 1 } = drawn();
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

	function grid(): string {
		const at = drawn();
		const w = words();
		const { t } = w;
		const { readOnly } = options;
		const n = columns();
		const color = colors();
		const all = Array.from({ length: n }, (_, i) => placedOn(i + 1)).flat();
		const rows = rowsOf();
		const night = rows.find((row) => row.part === 2);
		const folded =
			!evening &&
			night !== undefined &&
			night !== rows[0] &&
			!all.some(({ lesson }) => lesson.slot.to >= night.from);

		const lines = ["var(--tt-head)"];
		const line: Record<number, number> = {};
		const parts: string[] = [];
		const cells: string[] = [];
		let gaps = 0;
		let fold = 0;
		for (const part of [0, 1, 2]) {
			const mine = rows.filter((row) => row.part === part);
			if (!mine.length) continue;
			lines.push(gaps++ ? "8px" : "4px");
			if (part === 2 && folded) {
				lines.push("36px");
				fold = lines.length;
				continue;
			}
			const first = lines.length + 1;
			for (const row of mine) {
				if (row !== mine[0])
					parts.push(
						`<i class="tt-line" style="grid-area:${lines.length + 1}/2/auto/-1"></i>`,
					);
				const from = lines.length + 1;
				for (let period = row.from; period <= row.to; period++) {
					lines.push("var(--tt-row)");
					line[period] = lines.length;
				}
				const span = `${from}/1/${lines.length + 1}/auto`;
				const label =
					row.to > row.from ? `${row.from}–${row.to}` : `${row.from}`;
				cells.push(
					`<div class="tt-period" style="grid-area:${span}">${label}<small>${at.periods[row.from - 1].from}</small></div>`,
				);
				if (readOnly || options.was) continue;
				for (let on = 1; on <= n; on++)
					cells.push(
						`<button type="button" class="tt-cell" tabindex="-1" data-do="cell:${on},${row.from},${row.to}" style="grid-area:${from}/${on + 1}/${lines.length + 1}/auto" aria-label="${esc(t("addAt", { day: w.day(on), period: label }))}">${icons.plus}</button>`,
					);
			}
			parts.unshift(
				`<i class="tt-part" style="grid-area:${first}/2/${lines.length + 1}/-1"></i>`,
			);
		}
		const last = Object.values(line).length;
		const isToday = at.start ? thisWeek() === week : true;
		const on = weekdayOf(today());
		if (isToday && on <= n)
			parts.push(
				`<i class="tt-today" style="grid-area:3/${on + 1}/${line[last] + 1}/auto"></i>`,
			);
		const clock = now().getHours() * 60 + now().getMinutes();
		const running = at.periods.findIndex(
			({ to }, i) => clock < minutesOf(to) && line[i + 1],
		);
		// Before the first one there is no place for it.
		const begun = clock >= minutesOf(at.periods[0].from);
		if (isToday && at.start && on <= n && running >= 0 && begun) {
			const { from, to } = at.periods[running];
			const part =
				(clock - minutesOf(from)) / (minutesOf(to) - minutesOf(from));
			parts.push(
				`<i class="tt-now" style="grid-area:${line[running + 1]}/${on + 1};margin-top:calc(var(--tt-row)*${Math.max(0, part).toFixed(3)} - 1px)"></i>`,
			);
		}
		const lessons = all.map(({ lesson, state, lane, lanes, more }) => {
			const { slot, course } = lesson;
			const beside =
				lanes > 1
					? `;width:calc(${100 / lanes}% - 2px);justify-self:${lane ? "end" : "start"}`
					: "";
			const say = [
				state && state !== "found" && t(`is.${state}`),
				course.name,
				w.day(slot.day),
				w.periods(slot),
				slot.place,
				w.weeks(at, slot),
			]
				.filter(Boolean)
				.join("，");
			return `<button type="button" class="tt-course ${color(course.name)}" data-do="${state === "found" ? "fresh" : state === "gone" ? "gone" : "lesson"}:${esc(keyOf(lesson))}" ${state ? `data-new="${state}"` : isPast(slot) ? 'data-past=""' : ""} ${shows(lesson) ? "" : 'data-off=""'} ${lanes > 1 ? 'data-beside=""' : ""} aria-label="${esc(say)}" style="grid-area:${line[slot.from]}/${slot.day + 1}/${line[slot.to] + 1}/auto${beside}"><b>${esc(course.name)}</b>${slot.place ? `<span>${esc(shortPlace(slot.place))}</span>` : ""}${course.teacher ? `<span class="tt-more">${esc(course.teacher)}</span>` : ""}${more ? `<em>+${more}</em>` : ""}</button>`;
		});
		return `<div class="tt-week" ${at.group ? 'data-grouped=""' : ""} data-count="${n}" data-rows="${last}" data-fixed="${4 + (gaps - 1) * 8 + (folded ? 36 : 0)}" style="grid-template-columns:var(--tt-times) repeat(${n},minmax(0,1fr));grid-template-rows:${lines.join(" ")}">
		${parts.join("")}${Array.from({ length: n }, (_, i) => `${weekday(i + 1, `style="grid-area:1/${i + 2}"`)}</button>`).join("")}
		${cells.join("")}${fold ? `<button type="button" class="tt-fold" data-do="evening" style="grid-area:${fold}/2/auto/-1">${t("evening")}${icons.down}</button>` : ""}
		${lessons.join("")}</div>`;
	}

	function dayList(): string {
		const at = drawn();
		const w = words();
		const { t } = w;
		const color = colors();
		const list = at.start
			? lessonsIn(table, week, day)
			: lessonsOf(table).filter(({ slot }) => slot.day === day);
		if (!list.length) return `<p class="tt-none">${t("noLessons")}</p>`;
		const isToday = dayIn(at, week, day) === today();
		const clock = now().getHours() * 60 + now().getMinutes();
		const next = list.find(({ slot }) => minutesOf(startOf(at, slot)) > clock);
		return `<div class="tt-lessons">${list
			.map((lesson, i) => {
				const { slot, course } = lesson;
				const from = minutesOf(startOf(at, slot));
				const to = minutesOf(endOf(at, slot));
				const before = list[i - 1];
				const free = before ? from - minutesOf(endOf(at, before.slot)) : 0;
				const state = !isToday
					? ""
					: clock >= from && clock < to
						? t("on", { time: w.long(to - clock) })
						: lesson === next
							? t("in", { time: w.long(from - clock) })
							: "";
				return `${before ? `<div class="tt-gap">${free > 30 ? t("free", { time: w.long(free) }) : ""}</div>` : ""}<button type="button" class="tt-lesson" data-do="lesson:${esc(keyOf(lesson))}" ${isPast(slot) ? 'data-past=""' : ""}><time>${startOf(at, slot)}<small>${endOf(at, slot)}</small></time><span class="tt-about ${color(course.name)}"><b>${esc(course.name)}</b>${slot.place || course.teacher ? `<span>${esc([slot.place, course.teacher].filter(Boolean).join("，"))}</span>` : ""}<span>${w.periods(slot)}，${w.weeks(at, slot)}</span>${state ? `<i>${state}</i>` : ""}</span></button>`;
			})
			.join("")}</div>`;
	}

	function head(): string {
		const at = drawn();
		const w = words();
		const { t } = w;
		const { readOnly, actions = true } = options;
		const isNow = thisWeek() === week;
		const from = dayIn(at, week, 1);
		const to = dayIn(at, week, columns());
		const range = from && to ? `${w.date(from)} – ${w.date(to)}` : "";
		const button = (name: string, act: string, icon: string, more = "") =>
			`<button type="button" class="tt-icon" data-do="${act}" aria-label="${t(name)}" title="${t(name)}" ${more}>${icon}</button>`;
		const title = at.start
			? `<button type="button" class="tt-title" data-do="now" title="${t("toNow")}"><b>${t("week", { week })}</b><small>${esc([at.name, isNow && t("thisWeek"), range].filter(Boolean).join("，"))}</small></button>`
			: `<div class="tt-title"><b>${esc(at.name ?? t("name"))}</b>${readOnly || found || options.was ? "" : `<button type="button" class="tt-link" data-do="settings">${t("setStart")}</button>`}</div>`;
		return `<header class="tt-header">${title}
		${found || options.was ? "" : `<div class="tt-seg tt-modes" role="group" aria-label="${t("view")}">${(["week", "day"] as const).map((m) => `<button type="button" data-do="mode:${m}" aria-pressed="${m === mode}">${t(m === "week" ? "byWeek" : "byDay")}</button>`).join("")}</div>`}
		${at.start ? `<div class="tt-arrows">${button("previousWeek", "week:-1", icons.back, week <= 1 ? "disabled" : "")}${button("nextWeek", "week:1", icons.next, week >= at.weeks ? "disabled" : "")}</div>` : ""}
		${readOnly || !actions || found || options.was ? "" : `<div class="tt-actions">${options.onAsk ? button("ask", "ask", icons.spark) : ""}${button("more", "settings", icons.more)}${button("add", "add", icons.plus)}</div>`}</header>`;
	}

	function below(): string {
		const at = drawn();
		const w = words();
		const { t } = w;
		const loose = at.courses
			.concat(fresh().filter((course) => !course.times.length))
			.filter(
				(course) =>
					!course.times.length &&
					(!at.start ||
						compared()?.states.has(`${course.id}/0`) ||
						isIn(at, { weeks: course.weeks }, week)),
			);
		const isNew = new Set(fresh().map((course) => course.id));
		const chip = (course: Course, act: string, state?: State) =>
			`<button type="button" data-do="${act}:${esc(course.id)}/0" ${state ? `data-new="${state}"` : ""}>${esc(course.name)}<small>${w.weeks(at, { weeks: course.weeks })}</small></button>`;
		const gone = compared()?.loose ?? [];
		return `${loose.length + gone.length ? `<div class="tt-loose"><span>${t("loose")}</span>${loose.map((course) => (isNew.has(course.id) ? chip(course, "fresh", "found") : chip(course, "loose", compared()?.states.get(`${course.id}/0`)))).join("")}${gone.map((course) => chip(course, "gone", "gone")).join("")}</div>` : ""}
		${at.lost?.length ? `<div class="tt-lost"><span>${t("lost")}</span>${at.lost.map((line) => `<code>${esc(line)}</code>`).join("")}</div>` : ""}`;
	}

	/** Nothing in it yet: both ways to begin. */
	const empty = () => {
		const { t } = words();
		return table.courses.length || found || options.readOnly || options.was
			? ""
			: `<div class="tt-begin"><button type="button" data-do="add">${icons.plus}${t("startEmpty")}</button><button type="button" data-do="import">${icons.table}${t("importEmpty")}</button>${options.onAsk ? `<button type="button" data-do="ask">${icons.spark}${t("ask")}</button>` : ""}</div>`;
	};

	/** In words what is different, and what the colors mean. */
	function told(): string {
		const { was } = options;
		const all = compared();
		if (!was || !all) return "";
		const w = words();
		const { t } = w;
		const facts: string[] = [];
		const fact = (name: string, from?: string, to?: string) => {
			if (from !== to)
				facts.push(
					`${t(name)}：${from ? `<del>${esc(from)}</del> → ` : ""}${esc(to ?? t("nothingSaid"))}`,
				);
		};
		const clock = (at: Timetable) =>
			at.periods.map(({ from, to }) => `${from}–${to}`).join("、");
		fact("called", was.name, table.name);
		fact(
			"start",
			was.start && w.date(was.start),
			table.start && w.date(table.start),
		);
		fact("length", `${was.weeks}`, `${table.weeks}`);
		if (clock(was) !== clock(table)) facts.push(t("clockChanged"));
		const counts = (["new", "changed", "gone"] as const).flatMap((state) =>
			all.count[state]
				? `<span data-new="${state}">${t(`count.${state}`, { count: all.count[state] })}</span>`
				: [],
		);
		return `<div class="tt-told">${counts.join("")}${facts.map((text) => `<p>${text}</p>`).join("")}</div>`;
	}

	function draw(slide = 0) {
		const at = drawn();
		week = Math.min(Math.max(week, 1), at.weeks);
		day = Math.min(day, columns());
		const large = size === "l";
		const oneDay = mode === "day" && !large && !found && !options.was;
		const active = root.contains(document.activeElement)
			? (document.activeElement as HTMLElement).dataset.do
			: undefined;
		const main = root.querySelector(".tt-main");
		const scrolled = main?.scrollTop ?? 0;
		root.className = "tt";
		root.dataset.size = size;
		root.toggleAttribute("data-fill", Boolean(options.fill));
		root.toggleAttribute("data-dark", isDark(root));
		root.toggleAttribute("data-readonly", Boolean(options.readOnly));
		root.toggleAttribute(
			"data-actions",
			!options.readOnly && !found && !options.was && options.actions !== false,
		);
		const w = words();
		const { t } = w;
		const date = dayIn(at, week, day);
		const count =
			freshLessons().length + fresh().filter((c) => !c.times.length).length;
		root.innerHTML = `<div class="tt-main">${head()}${
			oneDay
				? `<div class="tt-days">${Array.from({ length: columns() }, (_, i) => `${weekday(i + 1, `aria-pressed="${i + 1 === day}"`)}<i ${(at.start ? lessonsIn(table, week, i + 1) : lessonsOf(table).filter(({ slot }) => slot.day === i + 1)).length ? "" : 'data-none=""'}></i></button>`).join("")}</div><div class="tt-moves">${dayList()}</div>`
				: `${empty()}${told()}${grid()}`
		}${below()}${
			found
				? `<div class="tt-found"><span>${t("found", { count })}<small>${t("foundHint")}</small></span><button type="button" data-do="none">${t("none")}</button><button type="button" data-do="all">${t("all")}</button></div>`
				: ""
		}</div>${
			large
				? `<aside class="tt-side"><h3>${date === today() ? t("today") : w.day(day)}</h3><p>${date ? w.date(date) : ""}${date === today() ? `，${w.day(day)}` : ""}</p>${dayList()}</aside>`
				: ""
		}<div class="tt-toast" role="status"></div>`;
		fit();
		const again = root.querySelector(".tt-main");
		if (again) again.scrollTop = scrolled;
		if (active)
			root
				.querySelector<HTMLElement>(`[data-do="${CSS.escape(active)}"]`)
				?.focus({ preventScroll: true });
		drawnAt = `${today()} ${now().getHours()}:${now().getMinutes()}`;
		if (undo) toast(null);
		if (slide && !calm())
			root.querySelector(".tt-week, .tt-moves")?.animate(
				[
					{ transform: `translateX(${slide * 60}px)`, opacity: 0 },
					{ transform: "none", opacity: 1 },
				],
				{ duration: 300, easing: "cubic-bezier(0.32, 0.72, 0, 1)" },
			);
	}

	/** The whole week in sight, as long as a lesson can still be read. */
	function fit() {
		const el = root.querySelector<HTMLElement>(".tt-week");
		if (!el) return;
		const { group = 1 } = drawn();
		const { count, rows, fixed } = el.dataset;
		const small = size === "s";
		const least =
			(small ? (Number(count) > 5 ? 56 : 48) : 48) * (group > 1 ? 1.25 : 1);
		let row = (small ? 54 : 60) * (group > 1 ? 1.25 : 1);
		const main = root.querySelector<HTMLElement>(".tt-main");
		if (options.fill && main) {
			const top =
				el.getBoundingClientRect().top -
				main.getBoundingClientRect().top +
				main.scrollTop;
			const after = [...main.children]
				.slice([...main.children].indexOf(el) + 1)
				.reduce(
					(sum, child) => sum + child.getBoundingClientRect().height + 10,
					0,
				);
			const style = getComputedStyle(main);
			const room =
				main.clientHeight -
				top -
				after -
				Number.parseFloat(style.paddingBottom) -
				Number.parseFloat(getComputedStyle(el).getPropertyValue("--tt-head")) -
				Number(fixed);
			row = Math.min(
				Math.max(least, Math.floor((room / Number(rows)) * group)),
				(small ? 78 : 104) * (group > 1 ? 1.4 : 1),
			);
		}
		el.style.setProperty("--tt-row", `${row / group}px`);
	}

	/* -------------------------------------------------------------- */
	/* Changing                                                        */
	/* -------------------------------------------------------------- */

	function toast(text: string | null) {
		const el = root.querySelector<HTMLElement>(".tt-toast");
		if (!el) return;
		if (text !== null) said = text;
		el.innerHTML = `<span>${esc(said)}</span><button type="button" data-do="undo">${words().t("undo")}</button>`;
		if (text === null) el.style.transition = "none";
		el.getBoundingClientRect();
		el.dataset.on = "";
	}
	let said = "";

	function change(next: Timetable, text: string) {
		if (options.was) {
			// Only proposed: the review around it has the way back.
			table = next;
			draw();
			options.onChange?.(next);
			return;
		}
		undo = { from: table, to: next };
		table = next;
		clearTimeout(undoTimer);
		undoTimer = setTimeout(() => {
			undo = null;
			delete root.querySelector<HTMLElement>(".tt-toast")?.dataset.on;
		}, 5000);
		draw();
		toast(text);
		options.onChange?.(next);
	}
	const covering = (label: string, from?: Element | null) => ({
		home: root,
		from,
		label,
		words: words(),
		onOpen: options.onOpen,
		onClose: () => {
			layer = null;
			for (const el of root.querySelectorAll("[data-on]:not(.tt-toast)"))
				el.removeAttribute("data-on");
			options.onClose?.();
		},
	});

	function edit(
		entry: Entry,
		from?: Element | null,
		of: { key?: string; fresh?: string } = {},
	) {
		if (layer) return;
		const { t } = words();
		from?.setAttribute("data-on", "");
		const { key } = of;
		layer = openCard({
			...covering(t(key ? "editLesson" : "newLesson"), from),
			table: of.fresh ? drawn() : table,
			entry,
			key: of.fresh ?? key,
			found: Boolean(of.fresh),
			readOnly: options.readOnly,
			save(made) {
				const next = putEntry(of.fresh ? drawn() : table, made, key);
				if (made.slot) {
					day = made.slot.day;
					// Seen as soon as it is there, also where it is not on this week.
					const first = made.slot;
					if (next.start && !isIn(next, first, week))
						week =
							Array.from({ length: next.weeks }, (_, i) => i + 1).find(
								(at) => at >= week && isIn(next, first, at),
							) ?? week;
				}
				if (of.fresh && found) {
					const left = dropEntry({ ...table, courses: fresh() }, of.fresh);
					found = left.courses.length
						? { ...found, courses: left.courses }
						: null;
				}
				change(next, t(key ? "changed" : "added", { name: made.name }));
			},
			remove: key
				? () =>
						change(dropEntry(table, key), t("removed", { name: entry.name }))
				: undefined,
			again: ({ name, teacher, note }) =>
				requestAnimationFrame(() =>
					edit({ name, teacher, note, slot: free() }, from),
				),
		});
	}

	/** The next place on the chosen day where nothing is yet. */
	function free(): Slot {
		const rows = rowsOf();
		const pair = (table.group ?? 1) > 1 ? 0 : 1;
		for (const { from, to } of rows) {
			const end = Math.min(to + pair, table.periods.length);
			if (pair && from % 2 === 0) continue;
			const slot = { day, from, to: end };
			if (!conflictOf(table, slot)) return slot;
		}
		return { day, from: 1, to: rows[0].to };
	}
	const add = (from?: Element) => edit({ name: "", slot: free() }, from);
	function settings(from?: Element) {
		if (layer) return;
		const { t } = words();
		layer = openSettings({
			...covering(t("settings"), from),
			table,
			save(next) {
				change(next, t("changed", { name: next.name ?? t("name") }));
				({ week, day } = start());
				draw();
			},
			toImport: () => requestAnimationFrame(() => importSchool(from)),
		});
	}
	function importSchool(from?: Element) {
		if (layer) return;
		layer = openImport({
			...covering(words().t("import"), from),
			table,
			now,
			show(read) {
				found = read;
				week = read.read[read.read.length - 1] ?? start().week;
				draw();
			},
		});
	}

	function ask(from?: Element) {
		const { onAsk } = options;
		if (layer || !onAsk) return;
		layer = openAsk({ ...covering(words().t("ask"), from), send: onAsk });
	}

	/* -------------------------------------------------------------- */
	/* Moving about                                                    */
	/* -------------------------------------------------------------- */

	function go(to: number, on = day) {
		const next = drawn().start
			? Math.min(Math.max(to, 1), drawn().weeks)
			: week;
		const by = Math.sign((next - week) * 10 + on - day);
		if (!by) return;
		week = next;
		day = on;
		draw(by);
	}
	function step(by: number) {
		if (mode === "week" || found || options.was || size === "l")
			return go(week + by);
		const to = day + by;
		if (to >= 1 && to <= columns()) return go(week, to);
		if (!drawn().start || week + by < 1 || week + by > drawn().weeks) return;
		go(week + by, by > 0 ? 1 : columns());
	}

	const lessonAt = (key: string, from: readonly Course[]) => {
		const [id, at] = key.split("/");
		const course = from.find((c) => c.id === id);
		if (!course) return null;
		const slot = course.times[Number(at)] ?? null;
		const { name, teacher, note, weeks } = course;
		return { name, teacher, note, slot, weeks };
	};

	function act(what: string, from: Element) {
		const [verb, ...rest] = what.split(":");
		const arg = rest.join(":");
		switch (verb) {
			case "week":
				return go(week + Number(arg));
			case "now": {
				const at = start();
				return go(at.week, at.day);
			}
			case "mode":
				mode = arg as typeof mode;
				return draw();
			case "day": {
				const by = Math.sign(Number(arg) - day);
				const was = mode;
				if (size !== "l") mode = "day";
				day = Number(arg);
				return draw(size !== "l" && was === "day" ? by : 0);
			}
			case "evening":
				evening = true;
				return draw();
			case "add":
				return add(from);
			case "settings":
				return settings(from);
			case "import":
				return importSchool(from);
			case "cell": {
				const [on, first, last] = arg.split(",").map(Number);
				return fill({ day: on, from: first, to: last }, from);
			}
			case "lesson":
			case "loose": {
				const entry = lessonAt(arg, table.courses);
				if (entry) edit(entry, from, { key: arg });
				return;
			}
			case "gone": {
				if (layer) return;
				const all = compared();
				const entry = lessonAt(arg, [
					...(all?.gone ?? []).map(({ course }) => course),
					...(all?.loose ?? []),
				]);
				if (!entry || !options.was) return;
				layer = openCard({
					...covering(entry.name, from),
					table: options.was,
					entry,
					readOnly: true,
					save() {},
				});
				return;
			}
			case "ask":
				return ask(from);
			case "fresh": {
				const entry = lessonAt(arg, fresh());
				if (entry) edit(entry, from, { fresh: arg });
				return;
			}
			case "none":
				found = null;
				return draw();
			case "all": {
				const all = fresh();
				const count = all.reduce((n, c) => n + Math.max(1, c.times.length), 0);
				const next = addCourses(drawn(), all);
				found = null;
				return change(next, words().t("addedMany", { count }));
			}
			case "undo":
				if (undo) {
					const { from: before } = undo;
					undo = null;
					clearTimeout(undoTimer);
					table = before;
					draw();
					options.onChange?.(before);
				}
		}
	}

	/** Pressed once, most lessons take two periods: so much is offered. */
	function fill(slot: Slot, from: Element, exactly = false) {
		const both = { ...slot, to: slot.to + 1 };
		const double =
			!exactly &&
			(table.group ?? 1) === 1 &&
			slot.from % 2 === 1 &&
			both.to <= table.periods.length &&
			!taken(both);
		const made = double ? both : slot;
		day = slot.day;
		edit({ name: "", slot: made }, from);
		// All that it will take up, not only what was pressed.
		for (const el of root.querySelectorAll<HTMLElement>(".tt-cell")) {
			const { day: on, from: first, to } = spanAt(el);
			if (on === made.day && first >= made.from && to <= made.to)
				el.setAttribute("data-on", "");
		}
	}
	/** In the week that is shown. */
	const taken = (slot: Slot) =>
		lessonsOf(table).some(
			(lesson) =>
				lesson.slot.day === slot.day &&
				lesson.slot.from <= slot.to &&
				lesson.slot.to >= slot.from &&
				shows(lesson),
		);

	/** A click that ends a swipe or a drag is none. */
	let quiet = false;
	const onClick = (e: MouseEvent) => {
		if (quiet && e.detail) {
			quiet = false;
			return;
		}
		const button = (e.target as Element).closest<HTMLElement>("[data-do]");
		if (button?.dataset.do && root.contains(button))
			act(button.dataset.do, button);
	};

	/** A mouse draws over several cells, a finger pushes the week aside. */
	const onPointerDown = (e: PointerEvent) => {
		quiet = false;
		if (e.button || layer) return;
		const cell = (e.target as Element).closest<HTMLElement>(".tt-cell");
		if (e.pointerType === "mouse") {
			if (cell) drag(cell, e);
		} else {
			const el = (e.target as Element).closest<HTMLElement>(
				".tt-week, .tt-moves",
			);
			if (el) push(el, e);
		}
	};
	const follow = (
		move: (e: PointerEvent) => void,
		end: (e: PointerEvent | null) => void,
	) => {
		const stop = (e: PointerEvent) => {
			removeEventListener("pointermove", move);
			removeEventListener("pointerup", stop);
			removeEventListener("pointercancel", stop);
			end(e.type === "pointerup" ? e : null);
		};
		addEventListener("pointermove", move);
		addEventListener("pointerup", stop);
		addEventListener("pointercancel", stop);
	};
	const spanAt = (cell: HTMLElement) => {
		const [on, from, to] = (cell.dataset.do ?? "")
			.replace("cell:", "")
			.split(",")
			.map(Number);
		return { day: on, from, to };
	};
	function drag(cell: HTMLElement, e: PointerEvent) {
		e.preventDefault();
		const first = spanAt(cell);
		let slot: Slot = first;
		const mark = () => {
			for (const el of root.querySelectorAll<HTMLElement>(".tt-cell")) {
				const { day: on, from, to } = spanAt(el);
				el.toggleAttribute(
					"data-in",
					on === slot.day && from >= slot.from && to <= slot.to,
				);
			}
		};
		root.dataset.drag = "";
		mark();
		follow(
			(move) => {
				const over = document
					.elementFromPoint(move.clientX, move.clientY)
					?.closest<HTMLElement>(".tt-cell");
				if (!over || !root.contains(over)) return;
				const at = spanAt(over);
				const next = {
					day: first.day,
					from: Math.min(first.from, at.from),
					to: Math.max(first.to, at.to),
				};
				// Not over a lesson that is there.
				if (at.day !== first.day || taken(next)) return;
				slot = next;
				mark();
			},
			(up) => {
				delete root.dataset.drag;
				// The click that follows would open it a second time.
				quiet = true;
				setTimeout(() => {
					quiet = false;
				});
				if (up) fill(slot, cell, slot.to > first.to || slot.from < first.from);
				for (const el of root.querySelectorAll(".tt-cell[data-in]"))
					el.removeAttribute("data-in");
			},
		);
	}
	function push(el: HTMLElement, e: PointerEvent) {
		if (!drawn().start && mode === "week") return;
		let by = 0;
		let on = false;
		follow(
			(move) => {
				const x = move.clientX - e.clientX;
				const y = move.clientY - e.clientY;
				if (!on && Math.abs(x) > 12 && Math.abs(x) > Math.abs(y) * 1.4) {
					on = true;
					quiet = true;
				}
				if (!on) return;
				by = x;
				el.style.transform = `translateX(${x * 0.6}px)`;
			},
			(up) => {
				if (!on) return;
				el.style.transform = "";
				setTimeout(() => {
					quiet = false;
				}, 50);
				const before = `${week}/${day}`;
				if (up && Math.abs(by) > 56) step(by < 0 ? 1 : -1);
				if (before === `${week}/${day}` && !calm())
					el.animate(
						[{ transform: `translateX(${by * 0.6}px)` }, { transform: "none" }],
						{ duration: 260, easing: "cubic-bezier(0.34, 1.2, 0.42, 1)" },
					);
			},
		);
	}

	const onKey = (e: KeyboardEvent) => {
		if (layer || e.metaKey || e.ctrlKey || e.altKey || e.isComposing) return;
		const { target } = e;
		if (
			target instanceof Element &&
			target.closest("input, textarea, [contenteditable=true]")
		)
			return;
		const within = target instanceof Node && root.contains(target);
		if (!within && !(options.fill && target === document.body)) return;
		if (e.key === "ArrowLeft") step(-1);
		else if (e.key === "ArrowRight") step(1);
		else if (e.key === "t") act("now", root);
		else if (e.key === "n" && !options.readOnly && !options.was) add();
		else return;
		e.preventDefault();
		e.stopPropagation();
	};

	/* -------------------------------------------------------------- */
	/* What changes around it                                          */
	/* -------------------------------------------------------------- */

	const measure = () => {
		const next = sizeOf(root.clientWidth);
		if (next !== size) {
			size = next;
			draw();
		} else fit();
		root.toggleAttribute("data-tight", root.clientWidth < 360);
	};
	const watcher = new ResizeObserver(measure);
	const dark = matchMedia("(prefers-color-scheme: dark)");
	const repaint = () => root.toggleAttribute("data-dark", isDark(root));
	const themed = new MutationObserver(repaint);
	/** The red line goes on, and at midnight the day. */
	const tick = setInterval(() => {
		const at = `${today()} ${now().getHours()}:${now().getMinutes()}`;
		if (at === drawnAt || document.hidden || layer || "drag" in root.dataset)
			return;
		if (!root.querySelector(":active")) draw();
	}, 15_000);

	size = sizeOf(host.clientWidth);
	draw();
	watcher.observe(root);
	dark.addEventListener("change", repaint);
	const theme = root.closest("[data-theme]");
	if (theme) themed.observe(theme, { attributeFilter: ["data-theme"] });
	root.addEventListener("click", onClick);
	root.addEventListener("pointerdown", onPointerDown);
	document.addEventListener("keydown", onKey, true);

	return {
		update(next) {
			const before = table;
			options = { ...options, ...next };
			if (next.table && next.table !== before) {
				table = next.table;
				// Changed elsewhere: taking back would take that with it.
				if (undo && undo.to !== table) undo = null;
			}
			if (
				Object.entries(next).some(
					([name, value]) =>
						typeof value !== "function" &&
						(name !== "table" || value !== before),
				)
			)
				draw();
		},
		add,
		settings,
		importSchool,
		ask,
		destroy() {
			layer?.close();
			clearInterval(tick);
			clearTimeout(undoTimer);
			watcher.disconnect();
			themed.disconnect();
			dark.removeEventListener("change", repaint);
			document.removeEventListener("keydown", onKey, true);
			root.remove();
		},
	};
}
