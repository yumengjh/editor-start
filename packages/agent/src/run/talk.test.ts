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

const call = (job: Job, name: string, args: Record<string, unknown>) =>
	job.tools.find((tool) => tool.name === name)?.run(args, job.signal);

describe("a conversation", () => {
	it("can be removed with all that was said in it, and comes back", async () => {
		const seen: string[] = [];
		const { talk, shown } = createEditorCore(async (job) => {
			seen.push(JSON.stringify(job.messages));
			if (!seen[1]) await edit(job, "The first one.", "First.");
			says(job, "Done.");
		});
		talk.send({ text: "shorter" });
		await settle();
		const first = talk.chat();
		talk.newChat();
		talk.send({ text: "and what is this about?" });
		await settle();
		const second = talk.chat();
		expect(talk.chats().map(({ id }) => id)).toEqual([second, first]);

		talk.removeChat(first);
		expect(talk.chats().map(({ id }) => id)).toEqual([second]);
		expect(talk.chat()).toBe(second);
		// It is in the document, to be decided on there.
		expect(shown()).toEqual(["a"]);

		const back = talk.removeChat(second);
		expect(talk.chats()).toEqual([]);
		expect(talk.runs()).toEqual([]);
		expect(talk.chat()).not.toBe(second);
		back();
		back();
		expect(talk.chats().map(({ id }) => id)).toEqual([second]);
		talk.openChat(second);
		talk.send({ text: "go on" });
		await settle();
		// The model knows what was said before.
		expect(seen[2]).toContain("and what is this about?");
	});

	it("gives another answer as another version, and goes back to the first", async () => {
		const seen: string[] = [];
		const { talk, words } = createEditorCore(async (job) => {
			seen.push(JSON.stringify(job.messages));
			const no = seen.length;
			await edit(job, "The first one.", `Answer ${no}.`);
			says(job, `Answer ${no}.`);
		});
		talk.send({ text: "a title for it?" });
		await settle();
		const [first] = talk.runs();
		expect(talk.version(first.id)).toEqual({ at: 0, of: 1 });
		talk.another(first.id);
		// It is at work: a second press is not one more.
		talk.another(first.id);
		await settle();
		expect(talk.runs().map(({ ask }) => ask)).toEqual(["a title for it?"]);
		const [second] = talk.runs();
		expect(second).not.toBe(first);
		expect(talk.version(second.id)).toEqual({ at: 1, of: 2 });
		// It knows nothing of the other one, and there is only its own to accept.
		expect(seen).toHaveLength(2);
		expect(seen[1]).not.toContain("Answer 1.");
		expect(words()).toEqual(["The first one. > Answer 2."]);

		talk.send({ text: "go on" });
		await settle();
		expect(seen[2]).toContain("Answer 2.");
		expect(talk.runs()).toHaveLength(2);
		talk.turn(second.id, -1);
		await settle();
		expect(talk.runs()).toEqual([first]);
		expect(words()).toEqual(["The first one. > Answer 1."]);
		talk.turn(first.id, -1);
		expect(talk.runs()).toEqual([first]);
		talk.turn(first.id, 1);
		await settle();
		expect(talk.runs().map(({ ask }) => ask)).toEqual([
			"a title for it?",
			"go on",
		]);
		expect(words()).toEqual(["The first one. > Answer 2."]);
	});

	it("lets each be decided on alone, also when what is above comes later", async () => {
		const core = createEditorCore(async (job) => {
			await edit(job, "The third one.", "Third.");
			await edit(job, "The second one.", "Second.");
			await edit(job, "The first one.", "First.");
			says(job, "Done.");
		});
		core.talk.send({ text: "shorter" });
		await settle();
		expect(core.shown().sort()).toEqual(["a", "b", "c"]);
		expect(new Set(core.groups()).size).toBe(3);
	});

	it("shows what it changed while it goes on reading, but not what it tries at a mark", async () => {
		const seen: string[][] = [];
		for (const marked of [[], ["a"]]) {
			const core = createEditorCore(
				async (job) => {
					await edit(job, "The first one.", "First.");
					for (let i = 0; i < 2; i++) {
						await new Promise((resolve) => setTimeout(resolve, 1000));
						seen.push(core.shown());
					}
					says(job, "Done.");
				},
				{ marked },
			);
			vi.useFakeTimers();
			core.talk.send({ text: "shorter", ...(marked.length && { at: "m1" }) });
			await vi.advanceTimersByTimeAsync(3000);
			vi.useRealTimers();
			expect(core.shown()).toEqual(["a"]);
		}
		expect(seen).toEqual([[], ["a"], [], []]);
	});

	it("counts how its tools go, and how many tries they took", async () => {
		const { talk } = createEditorCore(async (job) => {
			const outputs = ["There is no `a` here.", "There is no `b` here.", ""];
			for (const [i, output] of outputs.entries()) {
				const said = { key: "changes" };
				const id = `${i}`;
				job.onEvent({ kind: "does", id, tool: "edit_note", said });
				job.onEvent({ kind: "did", id, said, wrong: Boolean(output), output });
			}
			says(job, "Done.");
		});
		talk.send({ text: "shorter" });
		await settle();
		expect(talk.uses()).toEqual([
			expect.objectContaining({
				tool: "edit_note",
				calls: 3,
				failed: 2,
				again: 1,
				most: 3,
				why: { "There is no … here": 2 },
			}),
		]);
		talk.clearUses();
		expect(talk.uses()).toEqual([]);
	});

	it("says it anew where it broke off, and keeps what was complete", async () => {
		const { talk } = createEditorCore(async (job) => {
			says(job, "I read it first.");
			job.onEvent({
				kind: "does",
				id: "1",
				tool: "read_note",
				said: { key: "reading" },
			});
			job.onEvent({
				kind: "did",
				id: "1",
				said: { key: "reading" },
				wrong: false,
			});
			job.onEvent({ kind: "says", delta: "It is" });
			job.onEvent({ kind: "said" });
			job.onEvent({ kind: "again" });
			says(job, "It is short.");
		});
		talk.send({ text: "is it short?" });
		await settle();
		expect(
			talk
				.runs()[0]
				.steps.flatMap((step) => (step.kind === "said" ? step.text : [])),
		).toEqual(["I read it first.", "It is short."]);
	});

	it("can be said otherwise in the middle of it", async () => {
		const seen: string[] = [];
		const { talk } = createEditorCore(async (job) => {
			seen.push(JSON.stringify(job.messages));
			says(job, `Answer ${seen.length}.`);
		});
		for (const text of ["one", "two", "three"]) {
			talk.send({ text });
			await settle();
		}
		const [, two] = talk.runs();
		talk.send({ text: "two, but better", instead: two.id });
		await settle();
		expect(talk.runs().map(({ ask }) => ask)).toEqual([
			"one",
			"two, but better",
		]);
		expect(seen[3]).toContain("Answer 1.");
		expect(seen[3]).not.toContain("Answer 2.");
		expect(seen[3]).not.toContain("Answer 3.");
		talk.turn(talk.runs()[1].id, -1);
		expect(talk.runs().map(({ ask }) => ask)).toEqual(["one", "two", "three"]);
	});

	it("stops what is at work when that is said otherwise", async () => {
		const states: string[] = [];
		const { talk } = createEditorCore(
			(job) =>
				new Promise((resolve, reject) => {
					if (JSON.stringify(job.messages).includes("better")) return resolve();
					job.signal.addEventListener("abort", () => {
						states.push("stopped");
						reject(new Error("aborted"));
					});
				}),
		);
		talk.send({ text: "one" });
		await settle();
		const [one] = talk.runs();
		talk.send({ text: "better", instead: one.id });
		await settle();
		expect(states).toEqual(["stopped"]);
		expect(talk.runs().map(({ ask, state }) => [ask, state])).toEqual([
			["better", "done"],
		]);
	});

	it("goes on from a place in a conversation of its own", async () => {
		const seen: string[] = [];
		const { talk, shown } = createEditorCore(async (job) => {
			seen.push(JSON.stringify(job.messages));
			if (seen.length === 1) await edit(job, "The first one.", "First.");
			says(job, `Answer ${seen.length}.`);
		});
		for (const text of ["one", "two", "three"]) {
			talk.send({ text });
			await settle();
		}
		const from = talk.chat();
		talk.fork(talk.runs()[1].id);
		expect(talk.chat()).not.toBe(from);
		expect(talk.runs().map(({ ask }) => ask)).toEqual(["one", "two"]);
		expect(talk.chats()).toHaveLength(2);
		talk.send({ text: "four" });
		await settle();
		expect(seen[3]).toContain("Answer 2.");
		expect(seen[3]).not.toContain("Answer 3.");
		// What was proposed is still there once, and to be decided on.
		expect(shown()).toEqual(["a"]);
		talk.openChat(from);
		expect(talk.runs().map(({ ask }) => ask)).toEqual(["one", "two", "three"]);
	});

	it("keeps what was accepted when another version is opened", async () => {
		let no = 0;
		const core = createEditorCore(async (job) => {
			no++;
			if (no === 1) await edit(job, "The first one.", "First.");
			else await edit(job, "The second one.", "Second.");
			says(job, "Done.");
		});
		const { talk } = core;
		talk.send({ text: "shorter" });
		await settle();
		const [first] = talk.runs();
		core.decide(first.id, true);
		talk.another(first.id);
		await settle();
		expect(core.editor.text("a")).toBe("First.");
		expect(core.shown()).toEqual(["b"]);
		talk.turn(talk.runs()[0].id, -1);
		await settle();
		expect(core.editor.text("a")).toBe("First.");
		expect(core.shown()).toEqual([]);
		expect(talk.tally(first)).toMatchObject({ accepted: 1, left: 0 });
	});

	it("goes on until somebody else finds nothing", async () => {
		const told: (string | null)[] = [];
		const systems: string[] = [];
		let checks = 0;
		const { talk } = createEditorCore(async (job) => {
			systems.push(job.system);
			if (job.tools.some(({ name }) => name === "report_check")) {
				expect(job.tools.some(({ name }) => name === "edit_note")).toBe(false);
				expect(job.messages[0].content).toContain("make it short");
				expect(job.messages[0].content).toContain("now: First.");
				const met = ++checks > 1;
				await call(job, "report_check", {
					met,
					gaps: met ? [] : ["The second one is still long."],
				});
				return;
			}
			expect(job.turns).toBeGreaterThan(40);
			const plan = (state: string) =>
				call(job, "update_plan", { tasks: [{ text: "cut", state }] });
			await plan("doing");
			await edit(job, "The first one.", "First.");
			await plan("done");
			told.push((await job.goesOn?.()) ?? null);
			await call(job, "read_note", {});
			told.push((await job.goesOn?.()) ?? null);
			await edit(job, "The second one.", "Second.");
			await call(job, "read_note", {});
			told.push((await job.goesOn?.()) ?? null);
			says(job, "Done.");
		});
		talk.send({ text: "make it short", persists: true });
		await settle();
		expect(told[0]).toContain("not read it again");
		expect(told[1]).toContain("- The second one is still long.");
		expect(told[2]).toBeNull();
		const [run] = talk.runs();
		expect(run.state).toBe("done");
		expect(run.persists).toBe(true);
		expect(run.steps.find(({ kind }) => kind === "plan")).toMatchObject({
			tasks: [{ text: "cut", state: "done" }],
		});
		expect(
			run.steps.flatMap((step) =>
				step.kind === "checked" ? [[step.round, step.state, step.gaps]] : [],
			),
		).toEqual([
			[1, "open", ["The second one is still long."]],
			[2, "met", []],
		]);
		expect(systems[0]).toContain("update_plan");
	});

	it("shows as one thought what only the plan came between", async () => {
		const { talk } = createEditorCore(async (job) => {
			const think = (delta: string) => {
				job.onEvent({ kind: "thinks", delta });
				job.onEvent({ kind: "thought" });
			};
			think("First this.");
			await call(job, "update_plan", {
				tasks: [{ text: "cut", state: "doing" }],
			});
			think("Then that.");
			await call(job, "update_plan", {
				tasks: [{ text: "cut", state: "done" }],
			});
			think("And that.");
			says(job, "Done.");
		});
		talk.send({ text: "make it short", persists: true });
		await settle();
		expect(
			talk
				.runs()[0]
				.steps.flatMap((step) => (step.kind === "thought" ? step.text : [])),
		).toEqual(["First this.", "Then that.\n\nAnd that."]);
	});

	it("does not go on by itself where that was not wanted", async () => {
		let job: Job | undefined;
		const { talk } = createEditorCore(async (each) => {
			job = each;
			says(each, "Done.");
		});
		talk.send({ text: "shorter" });
		await settle();
		expect(job?.goesOn).toBeUndefined();
		expect(job?.tools.some(({ name }) => name === "update_plan")).toBe(false);
	});

	it("gives another answer at a mark, about that place only", async () => {
		const { talk, shown, words } = createEditorCore(
			async (job) => {
				const again = JSON.stringify(job.messages).includes("和前面的不一样");
				const now = again ? "First." : "The first one.";
				await edit(job, now, again ? "One." : "First.");
				await edit(job, "The second one.", "No.");
				says(job, "Done.");
			},
			{ marked: ["a"] },
		);
		talk.send({ text: "shorter", at: "m1" });
		await settle();
		expect(words()).toEqual(["The first one. > First."]);
		talk.another(talk.at("m1")[0].id);
		await settle();
		expect(talk.at("m1")).toHaveLength(2);
		// Another one for the same place, not two.
		expect(shown()).toEqual(["a"]);
		expect(words()).toEqual(["The first one. > One."]);
	});

	it("stops when it is removed while it is at work", async () => {
		let aborted = false;
		const { talk } = createEditorCore(
			(job) =>
				new Promise((_, reject) => {
					job.signal.addEventListener("abort", () => {
						aborted = true;
						reject(new Error("aborted"));
					});
				}),
		);
		talk.send({ text: "shorter" });
		await settle();
		talk.removeChat(talk.chat());
		await settle();
		expect(aborted).toBe(true);
		expect(talk.chats()).toEqual([]);
	});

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
