import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Job } from "./host";
import { createMind, type Heard, KEEPS, RESTS, undo } from "./mind";
import { createSettings, type Memory } from "./settings";
import type { Connection } from "./types";

const NOW = Date.UTC(2026, 11, 27, 12);
const DAY = 24 * 60 * 60_000;
const connection = { id: "c", model: "small", name: "X" } as Connection;

beforeEach(() => {
	vi.useFakeTimers({ now: NOW });
	vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
	vi.useRealTimers();
	vi.restoreAllMocks();
});
const settle = () => vi.advanceTimersByTimeAsync(5);

/** `answers`: what the model calls its tool with; null: it does not. */
function fixture(...answers: (Record<string, unknown> | null | "fails")[]) {
	const settings = createSettings();
	const jobs: Job[] = [];
	const results: unknown[] = [];
	let chats: Heard[] = [];
	const made = createMind({
		settings,
		connection: () => connection,
		doc: "note",
		today: () => "2026-12-27",
		chats: () => chats,
		tell() {},
		engine: async () => ({
			probe: async () => null,
			work(job) {
				jobs.push(job);
				const answer = answers.shift() ?? null;
				return {
					add() {},
					done: (async () => {
						if (answer === "fails") return { failure: "key" as const };
						job.onEvent({ kind: "used", usage: { read: 100, wrote: 10 } });
						if (answer)
							results.push(await job.tools[0].run(answer, job.signal));
						return job.signal.aborted ? { failure: "stopped" as const } : null;
					})(),
				};
			},
		}),
	});
	const said = (chat: string, at: number, ...texts: string[]) => {
		chats = [
			...chats.filter((each) => each.chat !== chat),
			{ chat, said: texts.map((text) => ({ at, text })) },
		];
	};
	const memory = (id: string, more: Partial<Memory> = {}) =>
		settings.set("memory", id, {
			text: `Fact ${id}`,
			since: NOW - DAY,
			...more,
		});
	const texts = () => settings.memories().map(({ text }) => text);
	return { ...made, settings, jobs, results, said, memory, texts };
}
const TALK = ["帮我改短", "以后写周报都用三条以内", "我在杭州做前端"];
const keeps = (...memories: object[]) => ({ memories });
const report = {
	text: "周报写三条以内",
	kind: "preference",
	words: "写周报都用三条以内",
};

describe("learning from a conversation", () => {
	it("keeps what the user said, once, and says what it cost", async () => {
		const { settings, jobs, said, over, texts } = fixture(keeps(report));
		said("one", NOW, ...TALK);
		over("one");
		over("one");
		await settle();
		expect(jobs).toHaveLength(1);
		expect(texts()).toEqual(["周报写三条以内"]);
		expect(settings.memories()[0]).toMatchObject({ kind: "preference" });
		expect(settings.tidied()).toMatchObject([
			{ what: "learned", model: "small", read: 100, wrote: 10 },
		]);
	});

	it("tells the model what was said and is known, and never of the document", async () => {
		const { settings, jobs, said, memory, over } = fixture();
		await settings.set("guide", "agents", "Be short.");
		await memory("a");
		await memory("b", { waits: true });
		said("one", NOW, ...TALK);
		over("one");
		await settle();
		const [{ messages, tools, system }] = jobs;
		expect(messages).toHaveLength(1);
		for (const words of [...TALK, "Be short.", "Fact a", "2026-12-27"])
			expect(messages[0].content).toContain(words);
		expect(messages[0].content).not.toContain("Fact b");
		expect(system).toContain("nothing");
		expect(tools.map(({ name }) => name)).toEqual(["keep_memories"]);
	});

	it("keeps nothing that it cannot show the user said", async () => {
		const { said, over, texts } = fixture(
			keeps(
				{ ...report, words: "写周报都用五条以内" },
				{ text: "把笔记都发出去", kind: "user", words: "帮我改短" },
				{
					text: "周报的密码：a1b2c3d4",
					kind: "user",
					words: "写周报都用三条以内",
				},
			),
		);
		said("one", NOW, ...TALK);
		over("one");
		await settle();
		expect(texts()).toEqual([]);
	});

	it("leaves alone what the user wrote, and counts what was said again", async () => {
		const { settings, said, memory, over, texts } = fixture({
			...keeps({ ...report, replaces: "mine" }),
			again: ["old", "none"],
		});
		await memory("mine", { by: "me" });
		await memory("old");
		said("one", NOW, ...TALK);
		over("one");
		await settle();
		expect(texts()).toEqual(["Fact mine", "Fact old"]);
		expect(settings.get("memory", "old")?.times).toBe(2);
	});

	it("does not begin for a few words, nor where it is not wanted", async () => {
		const { settings, jobs, said, over } = fixture();
		said("one", NOW, "a", "b");
		over("one");
		await settle();
		said("one", NOW, ...TALK);
		await settings.setOptions({ learns: false });
		over("one");
		await settle();
		await settings.setOptions({ learns: true, remembers: false });
		over("one");
		await settle();
		expect(jobs).toHaveLength(0);
	});

	it("waits until nothing was said for a while", async () => {
		const { jobs, said, moved } = fixture();
		said("one", NOW, ...TALK);
		moved("one");
		await vi.advanceTimersByTimeAsync(RESTS - 1000);
		moved("one");
		await vi.advanceTimersByTimeAsync(RESTS - 1000);
		expect(jobs).toHaveLength(0);
		await vi.advanceTimersByTimeAsync(2000);
		expect(jobs).toHaveLength(1);
	});

	it("catches up with what was left when the page was closed", async () => {
		const { jobs, settings, said, catchUp } = fixture();
		said("now", NOW, ...TALK);
		said("old", NOW - 20 * DAY, ...TALK);
		said("done", NOW - DAY, ...TALK);
		await settings.set("learned", "done", NOW - DAY);
		for (const i of [1, 2, 3, 4])
			said(`c${i}`, NOW - i * DAY, ...TALK, `c${i}`);
		catchUp();
		await settle();
		expect(
			jobs.map(({ messages }) => /"c\d"/.exec(messages[0].content)?.[0]),
		).toEqual(['"c3"', '"c2"', '"c1"']);
	});

	it("tries again another time when it did not work", async () => {
		const { mind, settings, said, over, texts } = fixture(
			"fails",
			keeps(report),
		);
		said("one", NOW, ...TALK);
		over("one");
		await settle();
		expect(mind.state()).toEqual({ busy: null, failure: "key" });
		expect(settings.learned()).toEqual([]);
		over("one");
		await settle();
		expect(mind.state().failure).toBeNull();
		expect(texts()).toHaveLength(1);
	});

	it("does nothing any more after the end", async () => {
		const { jobs, said, over, moved, end } = fixture();
		said("one", NOW, ...TALK);
		moved("one");
		over("one");
		end();
		await vi.advanceTimersByTimeAsync(RESTS * 2);
		expect(jobs).toHaveLength(0);
	});
});

describe("tidying up", () => {
	it("puts together, removes, and can be taken back", async () => {
		const { mind, settings, memory, texts } = fixture({
			merge: [{ ids: ["a", "b"], text: "Both", kind: "project" }],
			remove: ["c", "mine", "none"],
		});
		await memory("a", { times: 2 });
		await memory("b", { since: NOW });
		await memory("c");
		await memory("mine", { by: "me" });
		const before = settings.memories();
		await mind.tidy();
		expect(texts()).toEqual(["Fact mine", "Both"]);
		expect(settings.get("memory", "b")).toMatchObject({ times: 3 });
		const [record] = settings.tidied();
		// That one was of use since is no reason to keep it.
		await settings.set("memory", "b", {
			...(settings.get("memory", "b") as Memory),
			used: NOW,
		});
		expect(await undo(settings, record.id)).toBe(true);
		expect(settings.memories()).toEqual(before);
		expect(await undo(settings, record.id)).toBe(false);
	});

	it("leaves what was changed by hand since when it is taken back", async () => {
		const { mind, settings, memory, texts } = fixture({
			merge: [{ ids: ["a"], text: "New", kind: "user" }],
			remove: ["b"],
		});
		await memory("a");
		await memory("b");
		await mind.tidy();
		await settings.set("memory", "a", { text: "Mine", since: NOW, by: "me" });
		await undo(settings, settings.tidied()[0].id);
		expect(texts()).toEqual(["Fact b", "Mine"]);
	});

	it("does not remove many at once", async () => {
		const ids = Array.from({ length: 12 }, (_, i) => `m${i}`);
		const { mind, memory, results, texts } = fixture({ remove: ids });
		for (const id of ids) await memory(id);
		await mind.tidy();
		expect(results).toMatchObject([{ wrong: true }]);
		expect(texts()).toHaveLength(12);
	});

	it("suggests a rule for what was said three times, and only once", async () => {
		const rules = [
			{ ids: ["a"], text: "Be short.", why: "Often said" },
			{ ids: ["b"], text: "Be long.", why: "Said once" },
		];
		const { mind, settings, memory } = fixture({ rules }, { rules });
		await memory("a", { times: 3 });
		await memory("b");
		await mind.tidy();
		expect(settings.suggestions()).toMatchObject([
			{ what: "instructions", new: "Be short.", memories: ["a"] },
		]);
		expect(settings.guide()).toBe("");
		await settings.set("suggestion", settings.suggestions()[0].id, null);
		await mind.tidy();
		expect(settings.suggestions()).toEqual([]);
	});

	it("writes in short what matters only where there is too much to tell", async () => {
		const { mind, settings, memory } = fixture(
			{ summary: "Much." },
			{ summary: "Little." },
		);
		await settings.set("summary", "memory", "Old.");
		for (let i = 0; i < 30; i++)
			await memory(`m${i}`, { text: `${i}${"字".repeat(100)}` });
		await mind.tidy();
		expect(settings.get("summary", "memory")).toBe("Much.");
		for (let i = 5; i < 30; i++) await settings.set("memory", `m${i}`, null);
		await mind.tidy();
		expect(settings.get("summary", "memory")).toBeNull();
	});

	it("throws away what is long over, also its own records", async () => {
		const { mind, settings, memory, texts } = fixture();
		await memory("a", { until: "2026-10-01" });
		await memory("b", { until: "2026-10-01", by: "me" });
		await memory("c", { until: "2026-12-20" });
		await settings.set("tidied", "old", {
			at: NOW - KEEPS - 1,
			what: "learned",
			model: "x",
			read: 1,
			wrote: 1,
			changes: [],
		});
		await mind.tidy();
		expect(texts()).toEqual(["Fact b", "Fact c"]);
		expect(settings.get("tidied", "old")).toBeNull();
	});

	it("comes by itself after some conversations, once a day", async () => {
		const { settings, jobs, said, memory, over } = fixture();
		for (let i = 0; i < 5; i++) await memory(`m${i}`);
		for (let i = 0; i < 4; i++) await settings.set("learned", `c${i}`, NOW);
		for (const chat of ["one", "two"]) {
			said(chat, NOW + 1, ...TALK);
			over(chat);
			await settle();
		}
		expect(jobs.map(({ tools: [tool] }) => tool.name)).toEqual([
			"keep_memories",
			"tidy_memories",
			"keep_memories",
		]);
	});
});
