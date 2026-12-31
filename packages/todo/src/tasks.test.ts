import { describe, expect, it } from "vitest";
import {
	createBlock,
	parseMarkdown,
	serializeHtml,
	serializeMarkdown,
} from "../../folio/src/core";
import type { Block } from "../../folio/src/model/types";
import { installPlugin } from "../../folio/src/plugin";
import { finishedLists } from "./finished";
import { todoPlugin } from "./plugin";
import {
	addDays,
	collectTasks,
	compareTasks,
	dayLabel,
	dueGroup,
	fromDay,
	isInView,
	monthDays,
	nextMonday,
	stepsOf,
} from "./tasks";

const plugin = todoPlugin();
installPlugin(plugin);

const text = (block: Block) => block.content?.map((run) => run.text).join("");

describe("Markdown", () => {
	it("reads the date and the star out of the text, and writes them back", () => {
		const source = "- [ ] Water the plants 📅 2026-12-30 ⏫\n- [x] Call\n";
		const [first, second] = parseMarkdown(source);
		expect(text(first)).toBe("Water the plants");
		expect(first.props).toMatchObject({ due: "2026-12-30", important: true });
		expect(second.props.due).toBeUndefined();
		expect(serializeMarkdown([first, second])).toBe(source);
	});

	it("takes them in any order, and writes one", () => {
		const [block] = parseMarkdown("- [ ] a ⏫ 📅 2026-12-30\n");
		expect(serializeMarkdown([block])).toBe("- [ ] a 📅 2026-12-30 ⏫\n");
	});

	it("keeps formatting next to them", () => {
		const source = "- [ ] see `code` 📅 2026-12-30\n";
		const [block] = parseMarkdown(source);
		expect(block.content?.at(-1)?.marks?.code).toBe(true);
		expect(block.props.due).toBe("2026-12-30");
		expect(serializeMarkdown([block])).toBe(source);
	});

	it("writes a time as the Reminder plugin of Obsidian does", () => {
		const source =
			"- [ ] Water the plants ⏰ 2026-12-30 09:30 📅 2026-12-30 ⏫\n";
		const [block] = parseMarkdown(source);
		expect(text(block)).toBe("Water the plants");
		expect(block.props).toMatchObject({ due: "2026-12-30", time: "09:30" });
		expect(serializeMarkdown([block])).toBe(source);
	});

	it("reads a time without its date, and in any order", () => {
		for (const source of [
			"- [ ] a ⏰ 2026-12-30 09:30\n",
			"- [ ] a 📅 2026-12-30 ⏰ 2026-12-30 09:30\n",
		])
			expect(serializeMarkdown(parseMarkdown(source))).toBe(
				"- [ ] a ⏰ 2026-12-30 09:30 📅 2026-12-30\n",
			);
	});

	it("leaves a time that is none, or on another day", () => {
		for (const source of [
			"- [ ] a ⏰ 2026-12-30 24:30\n",
			"- [ ] a ⏰ 2026-12-29 09:30 📅 2026-12-30\n",
		]) {
			const [block] = parseMarkdown(source);
			expect(block.props.time).toBeUndefined();
			expect(serializeMarkdown([block])).toBe(source);
		}
	});

	it("leaves what is no date, is code, or is no to-do", () => {
		for (const source of [
			"- [ ] a 📅 2026-02-30\n",
			"- [ ] `📅 2026-12-30`\n",
			"- a 📅 2026-12-30\n",
			"a 📅 2026-12-30\n",
			"- [ ] 📅 2026-12-30 meeting\n",
		]) {
			const [block] = parseMarkdown(source);
			expect(block.props.due).toBeUndefined();
			expect(serializeMarkdown([block])).toBe(source);
		}
	});

	it("keeps the date of a to-do without text", () => {
		const block = createBlock("todo", { due: "2026-12-30" }, []);
		const [read] = parseMarkdown(serializeMarkdown([block]));
		expect(read.type).toBe("todo");
		expect(read.props.due).toBe("2026-12-30");
		expect(text(read) ?? "").toBe("");
	});

	it("says them in HTML too", () => {
		const html = serializeHtml(parseMarkdown("- [ ] a 📅 2026-12-30 ⏫\n"));
		expect(html).toContain("📅 2026-12-30 ⏫");
	});

	it("reads them in pasted to-dos", () => {
		const blocks = [
			createBlock("todo", {}, [{ text: "a 📅 2026-12-30" }]),
			createBlock("paragraph", {}, [{ text: "b" }]),
		];
		const read = plugin.transformPasted(blocks);
		expect(read[0].props.due).toBe("2026-12-30");
		expect(read[1]).toBe(blocks[1]);
		expect(plugin.transformPasted(read)).toBe(read);
	});
});

const outline = parseMarkdown(`- [ ] trip 📅 2026-12-30
  - [x] tickets
  - [ ] pack
    - [x] shoes
  - [ ] hotel ⏫

Some text

- [x] old
  - [ ] rest
- [ ] new
- [x] last
`);
const idOf = (name: string) =>
	outline.find((block) => text(block) === name)?.id ?? "";

describe("tasks", () => {
	it("counts the steps right beneath a to-do", () => {
		expect(stepsOf(outline, 0)).toEqual({ done: 1, total: 3 });
		expect(stepsOf(outline, 2)).toEqual({ done: 1, total: 1 });
		// What lies over the text is not between two steps.
		const over = { id: "over", type: "sticker", props: {} };
		const drawn = [...outline.slice(0, 2), over, ...outline.slice(2)];
		const floats = (block: { id: string }) => block === over;
		expect(stepsOf(drawn, 0, floats)).toEqual({ done: 1, total: 3 });
		expect(stepsOf(drawn, 0).total).toBeLessThan(3);
	});

	it("lists every to-do with what it belongs to", () => {
		const tasks = collectTasks(outline);
		expect(tasks).toHaveLength(9);
		expect(tasks[0]).toEqual({
			id: idOf("trip"),
			text: "trip",
			checked: false,
			due: "2026-12-30",
			steps: { done: 1, total: 3 },
		});
		expect(tasks.find((task) => task.text === "shoes")?.parent).toBe(
			idOf("pack"),
		);
	});

	it("does not lose the steps of a to-do without text", () => {
		const [task, ...others] = collectTasks(
			parseMarkdown("- [ ] \n  - [ ] alone\n"),
		);
		expect(others).toEqual([]);
		expect(task.text).toBe("alone");
		expect(isInView(task, "all")).toBe(true);
	});

	it("shows a step only where its own date or star puts it", () => {
		const tasks = collectTasks(outline);
		const names = (view: Parameters<typeof isInView>[1], now: string) =>
			tasks.filter((task) => isInView(task, view, now)).map((t) => t.text);
		expect(names("all", "2026-12-24")).toEqual(["trip", "old", "new", "last"]);
		expect(names("important", "2026-12-24")).toEqual(["hotel"]);
		expect(names("today", "2026-12-24")).toEqual([]);
		expect(names("today", "2026-12-31")).toEqual(["trip"]);
	});

	it("sorts by date, then importance", () => {
		const task = (id: string, due?: string, important?: boolean) => ({
			id,
			text: id,
			checked: false,
			due,
			important,
		});
		const all = [
			task("none"),
			task("b", "2026-12-30"),
			task("star", "2026-12-30", true),
			task("a", "2026-12-24"),
		];
		expect(all.sort(compareTasks).map((t) => t.id)).toEqual([
			"a",
			"star",
			"b",
			"none",
		]);
	});

	it("finds what is finished, with what is beneath it", () => {
		const lists = finishedLists(outline);
		expect(lists.map((list) => list.done)).toEqual([
			[idOf("tickets"), idOf("shoes")],
			[idOf("old"), idOf("last")],
		]);
		expect(lists[0].last).toBe(idOf("hotel"));
		expect(lists[1].blocks).toEqual([idOf("old"), idOf("rest"), idOf("last")]);
	});

	it("leaves out what stays in its place", () => {
		const lists = finishedLists(outline, (id) => id === idOf("old"));
		expect(lists.map((list) => list.done)).toEqual([
			[idOf("tickets"), idOf("shoes")],
			[idOf("last")],
		]);
	});
});

describe("days", () => {
	it("knows real days only", () => {
		expect(fromDay("2026-02-30")).toBeNull();
		expect(fromDay("2028-02-29")).not.toBeNull();
		expect(fromDay(undefined)).toBeNull();
	});

	it("goes on over the end of a month and a year", () => {
		expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
		expect(addDays("2027-03-01", -1)).toBe("2027-02-28");
	});

	it("finds the next Monday, also from a Monday", () => {
		expect(nextMonday("2026-12-24")).toBe("2026-12-28");
		expect(nextMonday("2026-12-27")).toBe("2026-12-28");
		expect(nextMonday("2026-12-28")).toBe("2027-01-04");
	});

	it("fills a month to whole weeks", () => {
		const days = monthDays("2026-12", 1);
		expect(days[0]).toBe("2026-11-30");
		expect(days.at(-1)).toBe("2027-01-03");
		expect(days.length % 7).toBe(0);
		expect(monthDays("2026-12", 0)[0]).toBe("2026-11-29");
	});

	it("groups and names days as seen from today", () => {
		const now = "2026-12-24";
		expect(
			["2026-12-23", now, "2026-12-25", "2026-12-30", "2026-12-31"].map((day) =>
				dueGroup(day, now),
			),
		).toEqual(["overdue", "today", "tomorrow", "week", "later"]);
		const names = { yesterday: "昨天", today: "今天", tomorrow: "明天" };
		const label = (day: string) => dayLabel(day, { locale: "zh", names, now });
		expect(label("2026-12-25")).toBe("明天");
		expect(label("2026-12-30")).toContain("12月30日");
		expect(label("2027-01-02")).toContain("2027");
	});
});
