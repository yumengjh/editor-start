import { expect, test } from "vitest";
import type { Command, Mention, Run } from "../run/types";
import {
	atOf,
	findCommands,
	groupRuns,
	lineOf,
	mentionsIn,
	promptOf,
	shortCount,
	slashOf,
	stretchesOf,
	workOf,
} from "./words";

const commands: Command[] = [
	{ name: "精简", also: ["shorter", "jingjian"], hint: "", prompt: "改短" },
	{ name: "几个版本", also: ["versions"], hint: "", prompt: "几个" },
	{ name: "停下", also: ["stop"], hint: "", run() {} },
];
const names = (typed: string) =>
	findCommands(commands, typed).map(({ name }) => name);
const run = (id: string, more: Partial<Run> = {}): Run => ({
	id,
	chat: "c",
	at: 0,
	where: "card",
	marks: [{ id: "m", no: 2, quote: "字" }],
	ask: "",
	steps: [],
	state: "done",
	changes: [],
	model: "m",
	...more,
});
const t = (key: string, vars?: Record<string, string | number>) =>
	[key.replace("agent.chat.", ""), ...Object.values(vars ?? {})].join(" ");
const none = { left: 0, accepted: 0, rejected: 0, withdrawn: 0 };

test("a command is only at the beginning, and until there is a space", () => {
	expect(slashOf("/", 1)).toBe("");
	expect(slashOf("／精", 2)).toBe("精");
	expect(slashOf("/精简 一", 5)).toBeNull();
	expect(slashOf("a/", 2)).toBeNull();
});

test("commands are found by any of their names, the closest first", () => {
	expect(names("")).toEqual(["精简", "几个版本", "停下"]);
	expect(names("SHO")).toEqual(["精简"]);
	expect(names("版")).toEqual(["几个版本"]);
	expect(names("s")).toEqual(["精简", "停下", "几个版本"]);
	expect(names("x")).toEqual([]);
});

test("a command and what is said after it", () => {
	expect(promptOf(commands, "/精简")).toBe("改短");
	expect(promptOf(commands, "/shorter 日期别动")).toBe("改短\n日期别动");
	expect(promptOf(commands, "/停下")).toBeUndefined();
	expect(promptOf(commands, "精简")).toBeUndefined();
});

test("@ points at something, but not in an address", () => {
	expect(atOf("看 @第", 4)).toEqual({ from: 2, typed: "第" });
	expect(atOf("看@", 2)).toEqual({ from: 1, typed: "" });
	expect(atOf("me@a", 4)).toBeNull();
	expect(atOf("@第二节 改", 6)).toBeNull();
	const all: Mention = { id: "all", label: "全文", kind: "all", places: "all" };
	expect(mentionsIn([all, all], "看 @全文")).toEqual([all]);
	expect(mentionsIn([all], "看")).toEqual([]);
});

test("what was done beside the text is one group, until something is said", () => {
	const groups = groupRuns([
		run("a"),
		run("b"),
		run("c", { where: "side" }),
		run("d"),
	]);
	expect(groups.map(({ id }) => id)).toEqual(["cards a", "c", "cards d"]);
});

test("in one line, how far it is", () => {
	expect(lineOf(run("a", { state: "waiting", after: 1 }), none, t)).toBe(
		"waitsFor 1",
	);
	const changes = [{ set: "s", changes: ["1", "2"], block: "b", about: "" }];
	expect(lineOf(run("a", { changes }), { ...none, left: 2 }, t)).toBe(
		"changed 2commaleft 2",
	);
	expect(lineOf(run("a", { changes }), { ...none, accepted: 2 }, t)).toBe(
		"changed 2commaaccepted",
	);
	expect(lineOf(run("a", { state: "stopped" }), none, t)).toBe("stopped");
	const label = "读了这一节";
	expect(
		lineOf(
			run("a", {
				state: "running",
				steps: [{ kind: "did", id: "1", tool: "x", label, state: "doing" }],
			}),
			none,
			t,
		),
	).toBe(label);
});

test("many steps that are behind it are one line", () => {
	const thought = { kind: "thought", text: "", ms: 1400, done: true } as const;
	const did = (state: "done" | "failed" = "done") =>
		({ kind: "did", id: "1", tool: "x", label: "read", state }) as const;
	const said = { kind: "said", text: "Hello", done: false } as const;
	const work = [thought, did(), thought, did("failed")];
	const at = (state: Run["state"], steps: Run["steps"]) =>
		stretchesOf(run("a", { state, steps }));

	// While it is at work one sees each of them.
	expect(at("running", work)).toEqual([]);
	expect(at("running", [...work, said])).toEqual([{ from: 0, to: 4 }]);
	expect(at("stopped", work)).toEqual([{ from: 0, to: 4 }]);
	// A few say it themselves, and what is said stays between them.
	expect(at("done", [...work.slice(1), said])).toEqual([]);
	expect(at("done", [did(), said, ...work, said])).toEqual([
		{ from: 2, to: 6 },
	]);
	expect(workOf(work, t)).toBe("did 2dotdidSome 1dotthought 3");
	expect(workOf([did(), did()], t)).toBe("did 2");
});

test("counts of tokens", () => {
	expect([940, 3420, 12800].map(shortCount)).toEqual(["940", "3.4k", "12k"]);
});
