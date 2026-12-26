import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Event, Job } from "./host";
import { createEditorCore } from "./talk.fixture";

beforeEach(() => {
	vi.stubGlobal("document", { hidden: true });
	vi.stubGlobal("cancelAnimationFrame", () => {});
	vi.stubGlobal("localStorage", {
		getItem: () => null,
		setItem: () => {},
	});
});

const settle = () => new Promise((resolve) => setTimeout(resolve, 5));
const edit = async (job: Job, old: string, next: string, more = {}) =>
	job.tools
		.find(({ name }) => name === "edit_note")
		?.run({ edits: [{ old, new: next }], why: "shorter", ...more }, job.signal);
const says = (job: Job, text: string) => {
	const all: Event[] = [{ kind: "says", delta: text }, { kind: "said" }];
	for (const each of all) job.onEvent(each);
};

describe("a conversation", () => {
	it("proposes, and the document has nothing of it before that is accepted", async () => {
		const { talk, editor, shown, decide } = createEditorCore(async (job) => {
			await edit(job, "The first one.", "First.");
			says(job, "Done.");
		});
		talk.send({ text: "shorter" });
		await settle();
		const [run] = talk.runs();
		expect(run.state).toBe("done");
		expect(run.changes[0]).toMatchObject({ block: "a", about: "shorter" });
		expect(editor.text("a")).toBe("The first one.");
		expect(shown()).toEqual(["a"]);
		expect(talk.tally(run)).toEqual({
			left: 1,
			accepted: 0,
			rejected: 0,
			withdrawn: 0,
		});
		decide(run.id, true);
		expect(talk.tally(run)).toEqual({
			left: 0,
			accepted: 1,
			rejected: 0,
			withdrawn: 0,
		});
		decide(run.id, null);
		expect(talk.tally(run).left).toBe(1);
	});

	it("shows a place when the next one is begun, and the rest at the end", async () => {
		const seen: string[][] = [];
		const { talk, shown } = createEditorCore(async (job) => {
			await edit(job, "The first one.", "One.");
			seen.push(shown());
			await edit(job, "One.", "Uno.");
			seen.push(shown());
			await edit(job, "The second one.", "Two.");
			seen.push(shown());
		});
		talk.send({ text: "shorter" });
		await settle();
		expect(seen).toEqual([[], [], ["a"]]);
		expect(shown()).toEqual(["a", "b"]);
	});

	it("goes on from what it proposed before, which the new one replaces", async () => {
		const read: string[] = [];
		const { talk, shown, words } = createEditorCore(async (job) => {
			const text = await job.tools
				.find(({ name }) => name === "read_note")
				?.run({}, job.signal);
			read.push(text?.text ?? "");
			if (read.length === 1) await edit(job, "The first one.", "One.");
			else await edit(job, "One.", "Uno.");
		});
		talk.send({ text: "shorter" });
		await settle();
		talk.send({ text: "even shorter" });
		await settle();
		expect(read[1]).toContain("One.");
		expect(shown()).toEqual(["a"]);
		expect(words()).toEqual(["The first one. > Uno."]);
		const [first, second] = talk.runs();
		expect(talk.tally(first).left).toBe(0);
		expect(talk.tally(second).left).toBe(1);
	});

	it("stopped, nothing more of it comes; what was proposed stays", async () => {
		let go = () => {};
		const { talk, shown } = createEditorCore(async (job) => {
			await edit(job, "The first one.", "One.");
			await new Promise<void>((resolve) => {
				go = resolve;
			});
			await edit(job, "The second one.", "Two.").catch(() => {});
			says(job, "late");
		});
		talk.send({ text: "shorter" });
		await settle();
		talk.stop();
		const [run] = talk.runs();
		expect(run.state).toBe("stopped");
		go();
		await settle();
		expect(shown()).toEqual(["a"]);
		expect(run.steps.some(({ kind }) => kind === "said")).toBe(false);
	});

	it("without a key it waits, and goes on when there is one", async () => {
		const jobs: Job[] = [];
		const { talk, connection } = createEditorCore(
			async (job) => {
				jobs.push(job);
			},
			{ connected: false },
		);
		talk.send({ text: "hello" });
		await settle();
		expect(talk.runs()).toEqual([]);
		expect(talk.connection()).toBeNull();
		expect(await talk.connect(connection)).toBeNull();
		await settle();
		expect(jobs[0].messages[0].content).toContain("hello");
	});

	it("says what was decided, and what still waits", async () => {
		const asked: string[] = [];
		const { talk, decide } = createEditorCore(async (job) => {
			asked.push(job.messages[job.messages.length - 1].content);
			if (asked.length > 1) return;
			await edit(job, "The first one.", "One.");
			await edit(job, "The second one.", "Two.");
		});
		talk.send({ text: "shorter" });
		await settle();
		decide(talk.runs()[0].id, false, 0);
		talk.send({ text: "why" });
		await settle();
		expect(asked[1]).toMatch(/已拒绝：.*a/);
		expect(asked[1]).toMatch(/还在等用户决定.*\[b\]/);
	});

	it("a mark goes when all that was done for it is accepted, and comes back", async () => {
		const { talk, decide, marks } = createEditorCore(
			async (job) => {
				await edit(job, "The first one.", "One.", { mark: 1 });
			},
			{ marked: ["a"] },
		);
		talk.send({ text: "", marks: ["m1"] });
		await settle();
		const [run] = talk.runs();
		expect(run.marks).toHaveLength(1);
		// It waits to be decided on: not to be done once more.
		expect(talk.marks()).toEqual([]);
		decide(run.id, true);
		expect(marks()).toEqual([]);
		decide(run.id, null);
		expect(marks()).toEqual(["m1"]);
	});

	it("working through marks, it cannot change anything else", async () => {
		const results: unknown[] = [];
		const { talk, shown } = createEditorCore(
			async (job) => {
				results.push(await edit(job, "The second one.", "Two."));
			},
			{ marked: ["a"] },
		);
		talk.send({ text: "", marks: ["m1"] });
		await settle();
		expect(results[0]).toMatchObject({ wrong: true, said: { key: "outside" } });
		expect(shown()).toEqual([]);
	});

	it("asks, and goes on with the answer", async () => {
		const heard: unknown[] = [];
		const { talk } = createEditorCore(async (job) => {
			const ask = job.tools.find(({ name }) => name === "ask_user");
			heard.push(
				await ask?.run({ question: "Which?", choices: ["x", "y"] }, job.signal),
			);
		});
		talk.send({ text: "ask" });
		await settle();
		const [run] = talk.runs();
		const step = run.steps.find(({ kind }) => kind === "asked");
		if (step?.kind !== "asked") throw new Error("not asked");
		talk.answer(run.id, step.id, "y");
		await settle();
		expect(heard[0]).toMatchObject({ text: expect.stringContaining("y") });
		expect(run.state).toBe("done");
	});

	it("tells a model the same of what was before, however often", async () => {
		const jobs: Job[] = [];
		const { talk } = createEditorCore(async (job) => {
			jobs.push(job);
			says(job, `answer ${jobs.length}`);
		});
		for (const text of ["one", "two", "three"]) {
			talk.send({ text });
			await settle();
		}
		const [, second, third] = jobs.map(({ messages }) => messages);
		expect(third.slice(0, 2)).toEqual(second.slice(0, 2));
		expect(third.map(({ role }) => role)).toEqual([
			"user",
			"assistant",
			"user",
			"assistant",
			"user",
		]);
	});
});
