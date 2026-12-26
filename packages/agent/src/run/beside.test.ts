import { beforeEach, describe, expect, it, vi } from "vitest";
import type { DocBlock, Place } from "../types";
import type { Event, Job } from "./host";
import { placesIn } from "./shown";
import { createEditorCore } from "./talk.fixture";

beforeEach(() => {
	vi.stubGlobal("document", { hidden: true });
	vi.stubGlobal("cancelAnimationFrame", () => {});
	vi.stubGlobal("localStorage", { getItem: () => null, setItem: () => {} });
});

const settle = () => new Promise((resolve) => setTimeout(resolve, 5));
const use = (job: Job, name: string, args: object) =>
	job.tools.find((tool) => tool.name === name)?.run({ ...args }, job.signal);
const edit = (job: Job, old: string, next: string) =>
	use(job, "edit_note", { edits: [{ old, new: next }], why: "shorter" });
const says = (job: Job, text: string) => {
	const all: Event[] = [{ kind: "says", delta: text }, { kind: "said" }];
	for (const each of all) job.onEvent(each);
};
const last = (job: Job) => job.messages[job.messages.length - 1].content;

/** A model that waits until it is told to go on. */
function held(does: (job: Job, at: number) => Promise<void>) {
	const waiting: (() => void)[] = [];
	const jobs: Job[] = [];
	return {
		jobs,
		go: async (at = 0) => {
			waiting[at]?.();
			await settle();
		},
		model: async (job: Job) => {
			const at = jobs.push(job) - 1;
			await new Promise<void>((resolve) => {
				waiting[at] = resolve;
			});
			if (!job.signal.aborted) await does(job, at);
		},
	};
}

describe("beside the text", () => {
	it("changes only its place, and is said in the same conversation", async () => {
		const results: (string | undefined)[] = [];
		const { talk, shown } = createEditorCore(
			async (job) => {
				results.push((await edit(job, "The second one.", "Two."))?.text);
				await edit(job, "The first one.", "One.");
				says(job, "Done.");
			},
			{ marked: ["a"] },
		);
		talk.send({ at: "m1", text: "shorter" });
		await settle();
		expect(shown()).toEqual(["a"]);
		expect(results[0]).toMatch(/ask_user|outside|allowed/i);
		const [run] = talk.runs();
		expect(run).toMatchObject({ where: "card", state: "done" });
		expect(talk.at("m1")).toEqual([run]);
		expect(talk.waitsFor("m1")).toEqual(["a"]);
	});

	it("goes on from its own words, which the new ones replace", async () => {
		const asked: string[] = [];
		const { talk, words, busy, decide, marks } = createEditorCore(
			async (job) => {
				asked.push(last(job));
				if (asked.length === 1)
					await edit(job, "The first one.", "Number one.");
				else await edit(job, "Number one.", "One.");
			},
			{ marked: ["a"] },
		);
		talk.send({ at: "m1", text: "shorter" });
		await settle();
		talk.send({ at: "m1", text: "even shorter" });
		// The old one stands there, but is not to be accepted any more.
		expect(busy()).toEqual(["a"]);
		expect(words()).toEqual(["The first one. > Number one."]);
		await settle();
		expect(asked[1]).toContain("Number one.");
		expect(words()).toEqual(["The first one. > One."]);
		expect(busy()).toEqual([]);
		const [, second] = talk.at("m1");
		decide(second.id, true);
		expect(marks()).toEqual([]);
		decide(second.id, null);
		expect(marks()).toEqual(["m1"]);
	});

	it("several at once; the same block one after the other", async () => {
		const { model, jobs, go } = held(async (job, at) => {
			await edit(
				job,
				["The first one.", "The second one.", "One."][at],
				["One.", "Two.", "Uno."][at],
			);
		});
		const { talk, words, decide, marks } = createEditorCore(model, {
			marked: ["a", "b", "a"],
		});
		for (const at of ["m1", "m2", "m3"]) talk.send({ at, text: "shorter" });
		await settle();
		expect(jobs).toHaveLength(2);
		expect(talk.worksOn("m3")).toMatchObject({ state: "waiting", after: 1 });
		expect(last(jobs[1])).toContain("1 The first one.");
		await go(1);
		expect(words()).toEqual(["The second one. > Two."]);
		await go(0);
		expect(jobs).toHaveLength(3);
		expect(talk.worksOn("m3")?.state).toBe("running");
		expect(last(jobs[2])).toContain("One.");
		await go(2);
		expect(words()).toContain("The first one. > Uno.");
		// To accept it once is enough for both marks.
		const [third] = talk.at("m3");
		decide(third.id, true);
		expect(marks()).toEqual(["m2"]);
	});

	it("at most three are at work, the next begins by itself", async () => {
		const { model, jobs, go } = held(async () => {});
		const { talk } = createEditorCore(model, { marked: ["a", "b", "c"] });
		talk.send({ text: "all of it" });
		for (const at of ["m1", "m2", "m3"]) talk.send({ at, text: "shorter" });
		await settle();
		expect(jobs).toHaveLength(3);
		expect(talk.worksOn("m3")?.state).toBe("waiting");
		await go(0);
		expect(jobs).toHaveLength(4);
	});

	it("the conversation keeps off what is being done beside it", async () => {
		const results: string[] = [];
		const { model, go } = held(async (job, at) => {
			if (at === 0) return void (await edit(job, "The first one.", "One."));
			results.push((await edit(job, "The first one.", "1."))?.text ?? "");
			await edit(job, "The second one.", "Two.");
		});
		const { talk, words } = createEditorCore(model, { marked: ["a"] });
		talk.send({ at: "m1", text: "shorter" });
		talk.send({ text: "all shorter" });
		await settle();
		await go(1);
		expect(words()).toEqual(["The second one. > Two."]);
		await go(0);
		expect(words()).toContain("The first one. > One.");
		expect(results[0]).not.toBe("");
	});

	it("asks before it changes more, and then may", async () => {
		const { talk, shown } = createEditorCore(
			async (job) => {
				await use(job, "ask_user", { question: "There, too?", blocks: ["b"] });
				await edit(job, "The second one.", "Two.");
			},
			{ marked: ["a"] },
		);
		talk.send({ at: "m1", text: "shorter" });
		await settle();
		const [run] = talk.at("m1");
		const step = run.steps.find(({ kind }) => kind === "asked");
		if (step?.kind !== "asked") throw new Error("Not asked");
		expect(step.quotes).toEqual(["The second one."]);
		talk.answer(run.id, step.id, step.options?.[0] ?? "");
		await settle();
		expect(shown()).toEqual(["b"]);
		expect(talk.waitsFor("m1")).toEqual(["b"]);
	});

	it("no, and it stays where it is", async () => {
		const { talk, shown } = createEditorCore(
			async (job) => {
				await use(job, "ask_user", { question: "There, too?", blocks: ["b"] });
				await edit(job, "The second one.", "Two.");
			},
			{ marked: ["a"] },
		);
		talk.send({ at: "m1", text: "shorter" });
		await settle();
		const [run] = talk.at("m1");
		const step = run.steps.find(({ kind }) => kind === "asked");
		if (step?.kind !== "asked") throw new Error("Not asked");
		talk.answer(run.id, step.id, step.options?.[1] ?? "");
		await settle();
		expect(shown()).toEqual([]);
	});

	it("is told by the way what others have done", async () => {
		let read = "";
		const { model, go } = held(async (job, at) => {
			if (at === 1) return void (await edit(job, "The second one.", "Two."));
			await new Promise((resolve) => setTimeout(resolve, 20));
			read = (await use(job, "read_note", {}))?.text ?? "";
		});
		const { talk } = createEditorCore(model, { marked: ["a", "b"] });
		talk.send({ at: "m1", text: "shorter" });
		talk.send({ at: "m2", text: "shorter" });
		await settle();
		void go(0);
		await go(1);
		await new Promise((resolve) => setTimeout(resolve, 40));
		expect(read).toContain("标记 2 那里改好了：shorter");
	});

	it("without its mark it stops", async () => {
		const { model, go } = held(
			(job) => edit(job, "The first one.", "1.") as never,
		);
		const { talk, remove, shown } = createEditorCore(model, { marked: ["a"] });
		talk.send({ at: "m1", text: "shorter" });
		await settle();
		remove("m1");
		expect(talk.runs()[0].state).toBe("stopped");
		await go();
		expect(shown()).toEqual([]);
	});
});

describe("whatever one does", () => {
	/** The same each time, so that one that fails can be looked at. */
	const random = (seed: number) => () => {
		seed = (seed * 1103515245 + 12345) & 0x7fffffff;
		return seed / 0x7fffffff;
	};
	it.each(
		Array.from({ length: 60 }, (_, i) => i + 1),
	)("the rules hold (%i)", async (seed) => {
		const next = random(seed);
		const pick = <T>(all: readonly T[]) => all[Math.floor(next() * all.length)];
		const working = new Map<string, readonly string[]>();
		let most = 0;
		let count = 0;
		const core = createEditorCore(
			async (job) => {
				const id = String(count++);
				const at = /said at mark (\d)/.exec(last(job))?.[1];
				const mine = at ? [["a"], ["b"], ["a", "c"]][Number(at) - 1] : [];
				for (const other of working.values())
					for (const block of mine) expect(other).not.toContain(block);
				working.set(id, mine);
				most = Math.max(most, working.size);
				try {
					for (let i = 0; i < 3; i++) {
						await new Promise((resolve) => setTimeout(resolve, next() * 3));
						if (job.signal.aborted) return;
						const block = pick(["a", "b", "c"]);
						const before = core.shown();
						await use(job, "update_blocks", {
							updates: [{ id: block, markdown: `Words ${count}-${i}.` }],
							why: "other words",
						});
						// Nothing is shown before it goes on to the next place.
						if (at && !mine.includes(block))
							expect(core.shown()).toEqual(before);
					}
					says(job, `Answer ${id}`);
				} finally {
					working.delete(id);
				}
			},
			{ marked: ["a", "b", "a"] },
		);
		const { talk } = core;
		const text = () => ["a", "b", "c"].map(core.editor.text).join("|");
		let doc = text();
		for (let i = 0; i < 14; i++) {
			const what = next();
			if (what < 0.5)
				talk.send(
					next() < 0.7
						? { at: pick(["m1", "m2", "m3"]), text: `ask ${i}` }
						: { text: `ask ${i}` },
				);
			else if (what < 0.6) {
				const run = pick(talk.runs());
				if (run) {
					talk.stop(run.id);
					expect(["running", "waiting"]).not.toContain(run.state);
				}
			} else if (what < 0.75) {
				const run = pick(talk.runs());
				const busy = core.busy();
				if (run && !core.blocksOf(run.id).some((id) => busy.includes(id))) {
					core.decide(run.id, next() < 0.5);
					doc = text();
				}
			} else await new Promise((resolve) => setTimeout(resolve, next() * 6));
			// Only by accepting it does the document change.
			expect(text()).toBe(doc);
		}
		await vi.waitFor(() =>
			expect(
				talk.runs().every(({ state }) => !/running|waiting/.test(state)),
			).toBe(true),
		);
		expect(most).toBeLessThanOrEqual(3);
		expect(core.busy()).toEqual([]);
		// A block has one proposal at the most.
		const shown = core.shown();
		expect(new Set(shown).size).toBe(shown.length);
		for (const run of talk.runs())
			for (const step of run.steps)
				if (step.kind === "did") expect(step.state).not.toBe("doing");
		expect(text()).toBe(doc);
	});
});

describe("where a place is in what is proposed", () => {
	const block = (id: string, text: string): DocBlock => ({
		id,
		type: "paragraph",
		props: {},
		content: [{ text }],
	});
	const words = (blocks: DocBlock[], [place]: Place[]) => {
		const text = blocks
			.find(({ id }) => id === place.block)
			?.content?.map((run) => run.text)
			.join("");
		return place.kind === "text" ? text?.slice(place.from, place.to) : text;
	};
	const place: Place = { kind: "text", block: "a", from: 5, to: 13 };
	it.each([
		["One. It is so. Two.", "It is so"],
		["One. That. Two.", "That"],
		["Zero one. Is it so. Two.", "Is it so"],
		["One. Two.", undefined],
	])("%s", (text, found) => {
		const before = [block("a", "One. It is so. Two.")];
		const after = [block("a", text)];
		const at = placesIn([place], before, after);
		if (found === undefined) expect(at).toHaveLength(1);
		else expect(words(after, at)).toContain(found);
	});
	it("what was added for it belongs to it", () => {
		const before = [block("a", "One.")];
		const after = [block("a", "One."), block("n", "New.")];
		expect(
			placesIn([{ kind: "block", block: "a" }], before, after, ["a", "n"]),
		).toEqual([
			{ kind: "block", block: "a" },
			{ kind: "block", block: "n" },
		]);
	});

	it("puts an answer on the card of the mark it is for", async () => {
		const { talk, marks } = createEditorCore(
			async (job) => {
				await use(job, "answer_mark", { mark: 2, text: "Because of that." });
				says(job, "Answered.");
			},
			{ marked: ["a", "b"] },
		);
		const states: string[] = [];
		talk.subscribe(() => states.push(talk.at("m2")[0]?.state ?? "–"));
		talk.send({ text: "", marks: ["m1", "m2"] });
		await settle();
		expect(talk.at("m1")).toHaveLength(0);
		expect(talk.at("m2")).toMatchObject([
			{
				where: "card",
				state: "done",
				steps: [{ kind: "said", text: "Because of that.", done: true }],
			},
		]);
		// It is seen as something new only when it was at work before.
		expect(states).toContain("running");
		expect(marks()).toEqual(["m1", "m2"]);
	});

	it("says it right there when it is at work at that mark", async () => {
		const { talk } = createEditorCore(
			(job) =>
				Promise.resolve(use(job, "answer_mark", { mark: 1, text: "So." })).then(
					() => {},
				),
			{ marked: ["a"] },
		);
		talk.send({ at: "m1", text: "Why?" });
		await settle();
		expect(talk.at("m1")).toHaveLength(1);
		expect(talk.at("m1")[0].steps).toMatchObject([
			{ kind: "said", text: "So." },
		]);
	});

	it("removes the mark it is at only when it is done, and does not end by it", async () => {
		const told: (string | undefined)[] = [];
		const { talk, marks } = createEditorCore(
			async (job) => {
				told.push((await use(job, "remove_marks", { marks: [1, 2] }))?.text);
				told.push(marks().join());
				says(job, "Gone.");
			},
			{ marked: ["a", "b"] },
		);
		talk.send({ at: "m1", text: "Remove both marks" });
		await settle();
		expect(told).toEqual(['{"removed":[2],"when_you_are_done":[1]}', "m1"]);
		expect(marks()).toEqual([]);
		expect(talk.runs()[0].state).toBe("done");
	});

	it("takes back what it proposed before, and goes on from the words that are there", async () => {
		const told: (string | undefined)[] = [];
		const { talk, shown, words } = createEditorCore(
			async (job) => {
				if (job.messages.length === 1) {
					await edit(job, "The second one.", "Two.");
					return;
				}
				told.push(
					(await use(job, "withdraw_changes", { blocks: ["b"] }))?.text,
				);
				told.push((await use(job, "list_changes", {}))?.text);
				if (last(job).includes("again"))
					await edit(job, "The second one.", "Number two.");
			},
			{ marked: ["b"] },
		);
		talk.send({ at: "m1", text: "shorter" });
		await settle();
		expect(shown()).toEqual(["b"]);
		talk.send({ at: "m1", text: "take it back" });
		await settle();
		expect(told).toEqual(['{"withdrawn":["b"]}', '{"changes":[]}']);
		expect(shown()).toEqual([]);
		const [first, second] = talk.runs();
		expect(talk.tally(first)).toMatchObject({ left: 0, withdrawn: 1 });
		expect(second.changes).toEqual([]);
		expect(talk.waitsFor("m1")).toEqual([]);

		talk.send({ at: "m1", text: "shorter" });
		await settle();
		// The third time: with nothing there it says so, and proposes anew.
		talk.send({ at: "m1", text: "again" });
		await settle();
		expect(words()).toEqual(["The second one. > Number two."]);
	});
});
