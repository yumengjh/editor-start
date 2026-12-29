import { describe, expect, it } from "vitest";
import { setTimetable, tellTimetable, updateTimetable } from "./ask";
import { compareTimetables } from "./compare";
import { type Found, readSchool, tellWeek, withFound } from "./import";
import { collectTimetables, currentOf, lessonsOn } from "./lessons";
import { readTimetable, writeTimetable } from "./markdown";
import {
	addCourses,
	allWeeks,
	conflictOf,
	dropEntry,
	emptyTimetable,
	keyOf,
	lessonsOf,
	newIn,
	putEntry,
	readWeeks,
	type Timetable,
	toTimetable,
	weeklyOf,
	weekOf,
	weeksOf,
	writeWeeks,
} from "./model";
import { timetableTools } from "./tools";

const TABLE: Timetable = toTimetable({
	start: "2027-03-01",
	weeks: 18,
	courses: [
		{
			id: "a",
			name: "高等数学",
			teacher: "张老师",
			times: [
				{ day: 1, from: 1, to: 2, weeks: "1-16", place: "A201" },
				{ day: 3, from: 3, to: 4, weeks: "1-16", place: "A201" },
			],
		},
		{
			id: "b",
			name: "大学物理",
			times: [{ day: 2, from: 1, to: 2, weeks: "2-16", odd: "even" }],
		},
		{ id: "c", name: "英语", times: [{ day: 2, from: 3, to: 4 }] },
		{ id: "d", name: "社会实践", weeks: "1-8", times: [] },
	],
});

const names = (table: Timetable, day: string) =>
	lessonsOn(table, day).map(({ course }) => course.name);

describe("weeks", () => {
	it("reads and writes them", () => {
		expect(readWeeks("2-4,6,9-11")).toEqual([2, 3, 4, 6, 9, 10, 11]);
		expect(readWeeks("3，1")).toEqual([1, 3]);
		expect(readWeeks("8-2")).toBeNull();
		expect(readWeeks("每周")).toBeNull();
		expect(writeWeeks([2, 3, 4, 6, 9, 10])).toBe("2-4,6,9-10");
	});

	it("says them as shortly as it can", () => {
		const table = { weeks: 18 };
		expect(weeklyOf(table, allWeeks(table))).toEqual({});
		expect(weeklyOf(table, allWeeks(table), true)).toEqual({ weeks: "1-18" });
		expect(weeklyOf(table, [2, 4, 6, 8])).toEqual({
			weeks: "2-8",
			odd: "even",
		});
		const odd = allWeeks(table).filter((week) => week % 2);
		expect(weeklyOf(table, odd)).toEqual({ odd: "odd" });
		expect(weeksOf(table, weeklyOf(table, odd))).toEqual(odd);
		expect(weeklyOf(table, [5, 7])).toEqual({ weeks: "5,7" });
	});
});

describe("what there is on a day", () => {
	it("knows the week, and odd from even ones", () => {
		expect(weekOf(TABLE, "2027-03-01")).toBe(1);
		expect(weekOf(TABLE, "2027-03-14")).toBe(2);
		expect(weekOf(TABLE, "2027-02-28")).toBeNull();
		expect(weekOf(TABLE, "2027-07-05")).toBeNull();
		expect(names(TABLE, "2027-03-02")).toEqual(["英语"]);
		expect(names(TABLE, "2027-03-09")).toEqual(["大学物理", "英语"]);
		expect(names(TABLE, "2027-06-21")).toEqual([]);
	});

	it("knows what is every week without the first Monday", () => {
		const { start: _, ...table } = TABLE;
		expect(names(table, "2027-03-02")).toEqual(["英语"]);
	});

	it("tells what is on and what is next", () => {
		const at = (time: string) => {
			const { on, next } = currentOf(TABLE, new Date(`2027-03-09T${time}:00`));
			return [
				on?.lesson.course.name,
				on?.minutes,
				next?.lesson.course.name,
				next?.minutes,
			];
		};
		expect(at("07:30")).toEqual([undefined, undefined, "大学物理", 30]);
		expect(at("09:20")).toEqual(["大学物理", 20, "英语", 40]);
		expect(at("10:50")).toEqual(["英语", 50, undefined, undefined]);
		expect(at("11:40")).toEqual([undefined, undefined, undefined, undefined]);
	});

	it("finds the tables of a document", () => {
		const found = collectTimetables([
			{ id: "1", type: "paragraph", props: {} },
			{ id: "2", type: "timetable", props: { ...TABLE } },
		]);
		expect(found).toHaveLength(1);
		expect(found[0].table.courses).toHaveLength(4);
	});
});

describe("changing it", () => {
	const lesson = (table: Timetable, name: string, at = 0) =>
		lessonsOf(table).filter(({ course }) => course.name === name)[at];

	it("puts a lesson with the course it belongs to", () => {
		const slot = { day: 5, from: 1, to: 2 };
		const table = putEntry(TABLE, { name: " 英语 ", slot });
		expect(table.courses).toHaveLength(4);
		expect(table.courses[2].times).toHaveLength(2);
		const other = putEntry(table, { name: "体育", slot });
		expect(other.courses).toHaveLength(5);
		// Another teacher, another course.
		const third = putEntry(TABLE, {
			name: "高等数学",
			teacher: "王老师",
			slot,
		});
		expect(third.courses).toHaveLength(5);
	});

	it("renames the course, and moves only the one lesson", () => {
		const it = lesson(TABLE, "高等数学", 1);
		const table = putEntry(
			TABLE,
			{ name: "高数", slot: { ...it.slot, day: 4 } },
			keyOf(it),
		);
		expect(table.courses[0].name).toBe("高数");
		expect(table.courses[0].teacher).toBeUndefined();
		expect(table.courses[0].times.map((slot) => slot.day)).toEqual([1, 4]);
	});

	it("moves a lesson to the course whose name it was given", () => {
		const it = lesson(TABLE, "大学物理");
		const table = putEntry(TABLE, { name: "英语", slot: it.slot }, keyOf(it));
		expect(table.courses.map((c) => c.name)).toEqual([
			"高等数学",
			"英语",
			"社会实践",
		]);
		expect(table.courses[1].times).toHaveLength(2);
	});

	it("takes a course away with its last lesson", () => {
		const once = dropEntry(TABLE, "a/0");
		expect(once.courses[0].times).toHaveLength(1);
		expect(dropEntry(once, "a/0").courses.map((c) => c.id)).toEqual([
			"b",
			"c",
			"d",
		]);
		expect(dropEntry(TABLE, "d/0").courses).toHaveLength(3);
	});

	it("finds what is at the same time in the same week", () => {
		const slot = { day: 2, from: 2, to: 3 };
		expect(conflictOf(TABLE, slot)?.course.name).toBe("大学物理");
		expect(conflictOf(TABLE, { ...slot, odd: "odd" })?.course.name).toBe(
			"英语",
		);
		expect(
			conflictOf(TABLE, { day: 2, from: 1, to: 2, odd: "odd" }),
		).toBeNull();
		expect(conflictOf(TABLE, { day: 2, from: 3, to: 4 }, "c/0")).toBeNull();
	});

	it("puts two tables into one, everything once", () => {
		expect(newIn(TABLE, TABLE.courses)).toEqual([]);
		const more = addCourses(TABLE, [
			{
				id: "x",
				name: "英语",
				times: [
					{ day: 2, from: 3, to: 4 },
					{ day: 4, from: 1, to: 2 },
				],
			},
		]);
		expect(more.courses).toHaveLength(4);
		expect(more.courses[2].times).toHaveLength(2);
	});
});

describe("what a document has in it", () => {
	it("is made into a table that can be drawn", () => {
		const table = toTimetable({
			start: "2027-03-04",
			weeks: 400,
			group: 3,
			periods: [{ from: "8", to: "9" }],
			courses: [
				null,
				{ name: "" },
				{
					id: "a/b",
					name: "体育",
					times: [
						{ day: 9, from: 1, to: 2 },
						{ day: 1, from: 9, to: 99 },
						null,
					],
				},
			],
		});
		expect(table.start).toBe("2027-03-01");
		expect(table.weeks).toBe(18);
		expect(table.group).toBeUndefined();
		expect(table.periods).toHaveLength(10);
		expect(table.courses).toEqual([{ id: "a-b", name: "体育", times: [] }]);
		expect(toTimetable(null).courses).toEqual([]);
	});

	it("is the same after it was Markdown", () => {
		const source = writeTimetable(TABLE);
		expect(source).toContain(
			"Mon 1-2 | 高等数学 | A201 | 张老师 | 1-16\nTue 1-2 | 大学物理 |  |  | 2-16 even\nTue 3-4 | 英语\n",
		);
		expect(source).toContain("- | 社会实践 |  |  | 1-8");
		expect(writeTimetable(readTimetable(source))).toBe(source);
		const odd = putEntry(emptyTimetable(), {
			name: "C | C\\C++",
			note: "两行\n字",
			slot: { day: 7, from: 10, to: 10, place: "一\\|二" },
		});
		const again = readTimetable(writeTimetable(odd));
		expect(again.courses[0]).toMatchObject({
			name: "C | C\\C++",
			note: "两行 字",
			times: [{ day: 7, from: 10, to: 10, place: "一\\|二" }],
		});
	});

	it("keeps the lines that it cannot read", () => {
		const source =
			"weeks: 18\nroom: 3\nMon 1-2 | 英语 | | | 每周\nFri 9-30 | 体育\n周一 1-2 | 语文";
		const table = readTimetable(source);
		// Not a course without a fixed time, either.
		expect(table.courses).toEqual([]);
		expect(table.lost).toEqual([
			"room: 3",
			"Mon 1-2 | 英语 | | | 每周",
			"周一 1-2 | 语文",
			"Fri 9-30 | 体育",
		]);
		expect(writeTimetable(table)).toContain("\nroom: 3\n");
	});
});

/* ------------------------------------------------------------------ */
/* A school's page. Built like a real one, with made-up courses.       */
/* ------------------------------------------------------------------ */

const li = (
	name: string,
	who: string,
	span: string,
	when: string,
	where: string,
) =>
	`<li class="x-item"><div class="x-title">${name}</div><div>
	<div class="x-detail" style="display:none;"></div><div class="x-detail">教师：${who}</div>
	<div class="x-detail">${span}节</div><div class="x-detail">[${when.split(" ")[0]}周] ${when.split(" ")[1]}</div>
	<div class="x-detail">${where}</div><div style="display:none;" name="wkxx"></div></div></li>`;
const td = (rows: number, inside = "") =>
	`<td rowspan="${rows}" width="13%"><div><ul>${inside}</ul></div></td>`;
const row = (nth: string, span: string, time: string, cells: string[]) =>
	`<tr><td width="122px"><div><div class="index-title">第${nth}大节</div><div>
	(${span}小节)</div><div><iconpark-icon name="time"></iconpark-icon><span> ${time}</span></div></div></td>${cells.join("\r\n")}</tr>`;
const head = (dates: string[]) =>
	`<thead><tr><th>节次</th>${dates.map((d, i) => `<th><span>周${"一二三四五六日"[i]}<br /></span><span>\n\n${d}\n</span></th>`).join("")}</tr></thead>`;

/** The eighteenth week: on Monday evening one lesson reaches over two rows. */
const WEEK_18 = `<table border="1" id="timetable">${head(["12-28", "12-29", "12-30", "12-31", "01-01", "01-02", "01-03"])}<tbody>
${row("一", "01、02", "08:30~10:00", [td(1), td(1), td(1, li("农业概论", "赵一", "01~02", "16-18 星期三", "实验楼实302")), td(1), td(1), td(1), td(1)])}
${row("二", "03、04", "10:20~11:50", [td(1), td(1), td(1), td(1), td(1), td(1), td(1)])}
${row("三", "05、06", "14:00~15:20", [td(1), td(1), td(1), td(1, li("信息技术", "钱二", "05~06", "11-12,14-18 星期四", "图书馆图书馆206阅览室")), td(1), td(1), td(1)])}
${row("四", "07、08", "15:30~16:50", [td(1), td(1), td(1), td(1, li("信息技术", "钱二", "07~08", "11-12,14-18 星期四", "图书馆图书馆206阅览室")), td(1), td(1), td(1)])}
${row("五", "09、10", "18:30~19:50", [td(2, li("程序设计", "孙三", "09~12", "18 星期一", "综合楼综-210")), td(1), td(1, li("信息技术", "钱二", "09~10", "18 星期三", "综合楼综-208")), td(1), td(1), td(1), td(1)])}
${row("六", "11、12", "20:00~21:20", [td(1), td(1, li("信息技术", "钱二", "11~12", "18 星期三", "综合楼综-208")), td(1), td(1), td(1), td(1)])}
</tbody><tfoot><tr><td>备注</td><td colspan="7"><div>\n社会实践“劳动”  1-8周;\n</div></td></tr></tfoot></table>
<script>var no = "<td>周一 1-2节 1-3周</td>";</script>`;

const DECEMBER = `<ul><li class='first-title'><span>第十四周</span></li><li><span> </span></li>${[1, 2, 3, 4, 5, 6].map((d) => `<li><span>0${d}</span></li>`).join("")}</ul>
<ul><li class='first-title'><span>第十五周</span></li>${[7, 8, 9, 10, 11, 12, 13].map((d) => `<li><span>${String(d).padStart(2, "0")}</span></li>`).join("")}</ul>
<ul><li class='first-title'><span class="isActiveWeek">第十八周</span></li>${[28, 29, 30, 31].map((d) => `<li><span>${d}</span></li>`).join("")}</ul><script></script>`;

const NOW = new Date("2026-12-29T09:00:00");
const said = (found: Found | null) =>
	lessonsOf({ ...emptyTimetable(), courses: found?.courses ?? [] }).map(
		({ course, slot }) =>
			`${slot.day} ${slot.from}-${slot.to} ${course.name} ${slot.weeks} ${slot.place}`,
	);

describe("from the school's own system", () => {
	it("reads what its interface returned", () => {
		const found = readSchool({ text: WEEK_18 }, null, NOW) as Found;
		expect(said(found)).toEqual([
			"1 9-12 程序设计 18 综合楼综-210",
			"3 1-2 农业概论 16-18 实验楼实302",
			// Second in its row, but below one that reaches down: it is Wednesday's.
			"3 9-12 信息技术 18 综合楼综-208",
			"4 5-8 信息技术 11-12,14-18 图书馆图书馆206阅览室",
		]);
		expect(found.courses.find((c) => c.name === "信息技术")?.teacher).toBe(
			"钱二",
		);
		expect(found.courses.find((c) => !c.times.length)).toMatchObject({
			name: "社会实践“劳动”",
			weeks: "1-8",
		});
		expect(found.group).toBe(2);
		expect(found.periods).toHaveLength(12);
		expect(found.periods?.slice(4, 6)).toEqual([
			{ from: "14:00", to: "14:40" },
			{ from: "14:40", to: "15:20" },
		]);
		// Only one week is in all of them.
		expect(found.read).toEqual([18]);
		expect(found.start).toBe("2026-08-31");
		expect(found.ask).toBeUndefined();
	});

	it("goes by the columns where the words do not tell", () => {
		const plain = `<table><tr><td></td><td>星期一</td><td>星期二</td><td>星期三</td></tr>
		<tr><td>1</td><td rowspan="2">语文<br>1-16周<br>李四<br>B201</td><td></td><td>数学<br>1-15周(单)<br>王五<br>A101</td></tr>
		<tr><td>2</td><td>英语<br>{第2-16周|双周}<br>C3教室</td><td></td></tr></table>`;
		expect(said(readSchool({ html: plain, text: "语文" }, null, NOW))).toEqual([
			"1 1-2 语文 1-16 B201",
			"2 2-2 英语 2-16 C3教室",
			"3 1-1 数学 1-15 A101",
		]);
	});

	it("asks for the week when nothing tells it, and takes the answer", () => {
		const first = WEEK_18.replaceAll("[18周]", "[17-18周]");
		const found = readSchool({ text: first }, null, NOW) as Found;
		expect(found.ask).toEqual([17, 18]);
		expect(found.start).toBeUndefined();
		const told = tellWeek(found, 18, NOW);
		expect(told.start).toBe("2026-08-31");
		expect(told.read).toEqual([18]);
		expect(told.ask).toBeUndefined();
	});

	it("reads the week out of the request, or the calendar", () => {
		const first = WEEK_18.replaceAll("[18周]", "[17-18周]");
		const request =
			"curl 'https://school.example/loadkb?zc=18&xnxq01id=2026-2027-1' -b 'session=secret'";
		const one = readSchool({ text: `${request}\n${first}` }, null, NOW);
		expect(one?.start).toBe("2026-08-31");
		// One after the other, in any order; and nothing of the session is kept.
		const clue = readSchool({ text: request }, null, NOW);
		const two = readSchool({ text: first }, clue, NOW);
		expect(two?.start).toBe("2026-08-31");
		expect(JSON.stringify([clue, two])).not.toContain("secret");
		// The calendar has no month: the head of the table does.
		const table = readSchool({ text: first }, null, NOW);
		expect(readSchool({ text: DECEMBER }, table, NOW)).toMatchObject({
			start: "2026-08-31",
			read: [18],
		});
		const calendar = readSchool(
			{ text: `https://school.example/calendar?ny=2026-12\n${DECEMBER}` },
			null,
			NOW,
		);
		expect(calendar?.start).toBe("2026-08-31");
		expect(calendar?.courses).toEqual([]);
	});

	it("puts several weeks into one table", () => {
		const other = WEEK_18.replaceAll("12-28", "12-21")
			.replaceAll("[18周]", "[17周]")
			.replaceAll("程序设计", "网页设计");
		const one = readSchool({ text: WEEK_18 }, null, NOW);
		const both = readSchool({ text: other }, one, NOW) as Found;
		expect(both.read).toEqual([17, 18]);
		expect(both.start).toBe("2026-08-31");
		const table = withFound(emptyTimetable(), both);
		const full = addCourses(table, both.courses);
		expect(
			lessonsOf(full).filter(({ course }) => course.name === "农业概论"),
		).toHaveLength(1);
		expect(full.courses.filter((c) => !c.times.length)).toHaveLength(1);
		expect(newIn(full, both.courses)).toEqual([]);
	});

	it("takes the school's periods only into an empty table", () => {
		const found = readSchool({ text: WEEK_18 }, null, NOW) as Found;
		expect(withFound(emptyTimetable(), found)).toMatchObject({
			start: "2026-08-31",
			weeks: 18,
			group: 2,
		});
		const mine = withFound(TABLE, found);
		expect(mine.start).toBe("2027-03-01");
		expect(mine.periods.slice(0, 10)).toEqual(TABLE.periods);
		expect(mine.periods).toHaveLength(12);
		expect(mine.group).toBeUndefined();
	});

	it("says so when there is no timetable in it", () => {
		expect(readSchool({ text: "你好，明天见" }, null, NOW)).toBeNull();
		expect(
			readSchool({ html: "<table><tr><td>价格</td></tr></table>" }, null, NOW),
		).toBeNull();
		expect(readSchool({}, null, NOW)).toBeNull();
	});
});

describe("for agents", () => {
	it("says in the first sentence what a list of objects takes", () => {
		for (const { name, about, fields } of timetableTools)
			for (const { items } of Object.values(fields)) {
				const first = about.slice(0, about.search(/\.(?: |$)/));
				for (const key of items?.required ?? [])
					expect(first, `${name}: ${key}`).toContain(`"${key}":`);
			}
	});

	const time = { day: 1, from: 1, to: 2 };
	const set = (args: object, base: object | null = null) =>
		setTimetable(base as never, args as never);
	const update = (base: object, args: object) =>
		updateTimetable(base as never, args as never);
	const base = set({
		start: "2027-03-03",
		courses: [
			{
				name: "物理",
				teacher: "陈",
				times: [{ ...time, weeks: "2-16", odd: "even" }],
			},
			{ name: "英语", times: [{ day: 2, from: 3, to: 4 }] },
		],
	}) as unknown as Timetable;

	it("makes one, with the week its first day is in", () => {
		expect(base).toMatchObject({ start: "2027-03-01", weeks: 18 });
		expect(base.courses.map(({ id }) => id)).toEqual(["c1", "c2"]);
		expect(base.courses[0].times).toEqual([
			{ ...time, weeks: "2-16", odd: "even" },
		]);
	});

	it("refuses what cannot be, and says which", () => {
		const one = (slot: object, more = {}) =>
			set({
				courses: [{ name: "化学", times: [{ ...time, ...slot }] }],
				...more,
			});
		expect(one({ from: 11, to: 12 })).toMatch(
			/"化学", time 1: there is no period 12, a day has 10/,
		);
		expect(one({ weeks: "1-20" })).toMatch(/no week 20.*18/);
		expect(one({ weeks: "1-20" }, { weeks: 20 })).toMatchObject({ weeks: 20 });
		expect(one({ weeks: "上半学期" })).toMatch(/`weeks` is like/);
		expect(one({ weeks: "2", odd: "odd" })).toMatch(/none of these weeks/);
		expect(one({ from: 3 })).toMatch(/before `from`/);
		expect(one({}, { start: "开学" })).toMatch(/`start` is a date/);
		expect(one({}, { periods: ["08:00-08:45", "08:30-09:00"] })).toMatch(
			/Period 2 begins before/,
		);
		expect(
			update(base, {
				add: [{ name: "化学", times: [{ ...time, weeks: "4" }] }],
			}),
		).toMatch(/"化学".*same time as "物理"/);
		// Only in other weeks at that time.
		expect(
			update(base, {
				add: [{ name: "化学", times: [{ ...time, odd: "odd" }] }],
			}),
		).toMatchObject({
			courses: { length: 3 },
		});
		expect(update(base, { periods: ["08:00-08:45"] })).toMatch(
			/there is no period/,
		);
		expect(update(base, { change: [{ course: "c9" }] })).toMatch(
			/no course "c9"/,
		);
	});

	it("keeps a course the same one when all is set anew", () => {
		const next = set(
			{
				courses: [
					{ name: "英语", times: [time] },
					{ name: "物理", teacher: "陈", times: [{ ...time, day: 3 }] },
					{ name: "体育", times: [] },
				],
			},
			base,
		) as unknown as Timetable;
		expect(next.courses.map(({ id, name }) => [id, name])).toEqual([
			["c2", "英语"],
			["c1", "物理"],
			["c3", "体育"],
		]);
		expect(next.start).toBe("2027-03-01");
	});

	it("tells what there is on a day", () => {
		const on = (day: string) =>
			tellTimetable(base as never, { day, today: "2027-03-08" });
		expect(on("2027-03-08")).toMatchObject({
			week: 2,
			this_week: 2,
			lessons: [{ name: "物理", time: "08:00-09:40", from: 1, to: 2 }],
		});
		expect(on("2027-03-01")).toMatchObject({ week: 1, lessons: [] });
		expect(tellTimetable(base as never, { week: 2 })).toMatchObject({
			days: [{ weekday: 1, day: "2027-03-08" }, { weekday: 2 }],
		});
		expect(tellTimetable(base as never, { week: 30 })).toMatchObject({
			note: "It has 18 weeks.",
			days: [],
		});
		expect(tellTimetable(base as never, {})).toMatchObject({
			courses: [{ course: "c1" }, { course: "c2" }],
		});
	});

	it("tells what is different", () => {
		const moved = update(base, {
			change: [{ course: "c2", times: [{ day: 4, from: 3, to: 4 }] }],
			add: [{ name: "体育", times: [{ day: 5, from: 1 }] }],
			remove: ["c1"],
		}) as unknown as Timetable;
		const { states, gone, count } = compareTimetables(base, moved);
		expect([...states]).toEqual([
			["c2/0", "changed"],
			["c3/0", "new"],
		]);
		expect(gone.map(({ course, slot }) => [course.name, slot.day])).toEqual([
			["英语", 2],
			["物理", 1],
		]);
		expect(count).toEqual({ new: 1, changed: 1, gone: 1 });
		const longer = { ...base, weeks: 20 };
		expect(compareTimetables(base, longer).count).toMatchObject({ changed: 0 });
		expect(compareTimetables(base, base).count).toEqual({
			new: 0,
			changed: 0,
			gone: 0,
		});
	});
});
