import { describe, expect, it } from "vitest";
import { createGoal, MOST_ROUNDS, reportTool, type Verdict } from "./persist";
import type { Task } from "./types";

const signal = new AbortController().signal;

function begin(verdicts: (Verdict | null)[] = []) {
	const plans: Task[][] = [];
	const checked: [number, Verdict | null][] = [];
	const goal = createGoal({
		writes: new Set(["edit_note"]),
		reads: new Set(["read_note"]),
		onPlan: (tasks) => plans.push(tasks),
		check: async (round) => {
			const verdict = verdicts[round - 1];
			return verdict === undefined ? { met: true, gaps: [] } : verdict;
		},
		onChecked: (round, verdict) => checked.push([round, verdict]),
	});
	const plan = async (...tasks: [string, string][]) => {
		await goal.tool.run(
			{ tasks: tasks.map(([text, state]) => ({ text, state })) },
			signal,
		);
		goal.did("update_plan");
	};
	return { goal, plan, plans, checked };
}

describe("one that goes on until it is done", () => {
	it("wants a plan, then all of it done, then that it was read again", async () => {
		const { goal, plan, checked } = begin();
		expect(await goal.goesOn()).toContain("no plan yet");
		await plan(["cut", "doing"], ["dates", "todo"]);
		expect(await goal.goesOn()).toContain("- cut\n- dates");
		goal.did("edit_note");
		await plan(["cut", "done"], ["dates", "dropped"]);
		expect(await goal.goesOn()).toContain("not read it again");
		expect(checked).toEqual([]);
		goal.did("read_note");
		expect(await goal.goesOn()).toBeNull();
		expect(checked).toEqual([[1, { met: true, gaps: [] }]]);
	});

	it("is told what somebody else found, until that finds nothing", async () => {
		const { goal, plan, checked } = begin([
			{ met: false, gaps: ["The date is missing."] },
			{ met: false, gaps: ["The date is wrong."] },
		]);
		await plan(["dates", "done"]);
		expect(await goal.goesOn()).toContain("- The date is missing.");
		goal.did("edit_note");
		// Also then it has to look again first.
		expect(await goal.goesOn()).toContain("not read it again");
		goal.did("read_note");
		expect(await goal.goesOn()).toContain("- The date is wrong.");
		goal.did("edit_note");
		goal.did("read_note");
		expect(await goal.goesOn()).toBeNull();
		expect(checked.map(([round]) => round)).toEqual([1, 2, 3]);
	});

	it("ends when the same is found again, or the check does not work", async () => {
		const gap = { met: false, gaps: ["Too long."] };
		const one = begin([gap, gap]);
		await one.plan(["cut", "done"]);
		expect(await one.goal.goesOn()).toContain("Too long.");
		expect(await one.goal.goesOn()).toBeNull();
		const two = begin([null]);
		await two.plan(["cut", "done"]);
		expect(await two.goal.goesOn()).toBeNull();
		expect(two.checked).toEqual([[1, null]]);
	});

	it("never goes round for ever", async () => {
		const { goal, checked } = begin(
			Array.from({ length: 20 }, (_, i) => ({ met: false, gaps: [`No ${i}`] })),
		);
		let told = 0;
		while (await goal.goesOn()) told++;
		expect(checked).toHaveLength(MOST_ROUNDS);
		expect(told).toBeLessThan(12);
	});

	it("says what is wrong with a plan, and keeps the one before", async () => {
		const { goal, plan, plans } = begin();
		await plan(["cut", "sometime"]);
		expect(plans[0]).toEqual([{ text: "cut", state: "todo" }]);
		const result = await goal.tool.run({ tasks: [{ text: " " }] }, signal);
		expect(result.wrong).toBe(true);
		expect(plans).toHaveLength(1);
	});

	it("wants to know how it was seen when all is said to be done at once", async () => {
		const { goal, plans } = begin();
		const tasks = ["cut", "add a line"].map((text) => ({
			text,
			state: "done",
		}));
		const run = (tasks: object[]) => goal.tool.run({ tasks }, signal);
		const result = await run(tasks);
		expect(result.wrong).toBe(true);
		expect(result.text).toContain("- add a line");
		expect(plans).toHaveLength(0);
		const seen = await run(
			tasks.map((task) => ({ ...task, note: "Read it." })),
		);
		expect(seen.wrong).toBeUndefined();
		expect(plans).toHaveLength(1);
	});

	it("does not believe that all is well when something is told", async () => {
		const taken: Verdict[] = [];
		const tool = reportTool((verdict) => taken.push(verdict));
		await tool.run({ met: true, gaps: ["The title is gone."] }, signal);
		await tool.run({ met: true, gaps: [] }, signal);
		await tool.run({ met: false, gaps: [] }, signal);
		expect(taken).toEqual([
			{ met: false, gaps: ["The title is gone."] },
			{ met: true, gaps: [] },
			{ met: false, gaps: [] },
		]);
	});
});
