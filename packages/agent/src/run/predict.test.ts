import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Suggester } from "../editor";
import type { DocBlock } from "../types";
import type { Job } from "./host";
import { around, cleaned, createPredict, PREDICT_DEFAULTS } from "./predict";
import { connection } from "./talk.fixture";

const block = (id: string, text: string, type = "paragraph"): DocBlock =>
	({ id, type, props: {}, content: [{ text }] }) as DocBlock;

describe("what of an answer is shown", () => {
	it("goes on where the text ends", () => {
		expect(cleaned("就去公园走走。", "今天天气很好，", "")).toBe(
			"就去公园走走。",
		);
	});
	it("leaves out what is there already", () => {
		expect(cleaned("今天天气很好，就去走走", "今天天气很好，", "")).toBe(
			"就去走走",
		);
		expect(cleaned("weather is fine", "Today the weather", "")).toBe(
			" is fine",
		);
	});
	it("puts a space between words, and none in Chinese", () => {
		expect(cleaned("is fine", "Today it", "")).toBe(" is fine");
		expect(cleaned("is fine", "Today it ", "")).toBe("is fine");
		expect(cleaned("很好", "今天 weather", "")).toBe("很好");
	});
	it("takes one line, without what a model puts around it", () => {
		expect(cleaned("```\n去走走\n```", "今天", "")).toBe("去走走");
		expect(cleaned("“去走走”", "今天", "")).toBe("去走走");
		expect(cleaned("去走走\n然后回家", "今天", "")).toBe("去走走");
	});
	it("ends at a mark where it is too long", () => {
		const long = `${"走".repeat(50)}，${"看".repeat(50)}`;
		expect(cleaned(long, "今天", "")).toBe(`${"走".repeat(50)}，`);
	});
	it("is nothing without a letter, or where it stands below already", () => {
		expect(cleaned(" 。", "今天", "")).toBeNull();
		expect(cleaned("", "今天", "")).toBeNull();
		expect(cleaned("明天再说", "今天", "明天再说吧")).toBeNull();
	});
});

it("gives the model what is near, and the title", () => {
	const blocks = [
		block("t", "旅行", "heading"),
		block("far", "远".repeat(2000)),
		block("near", "近处"),
		block("here", "这里"),
		block("next", "后面"),
	];
	const found = around(blocks, "here");
	expect(found?.title).toBe("旅行");
	expect(found?.before.endsWith("近处\n这里")).toBe(true);
	expect(found?.before.length).toBe(1500);
	expect(found?.after).toBe("后面");
	expect(around(blocks, "gone")).toBeNull();
});

describe("when it is asked", () => {
	const text = "今天天气真的很好啊，";
	const signal = () => new AbortController().signal;
	function begin(
		answer: (job: Job) => Promise<void> | void,
		stored: Record<string, unknown> = { on: true },
		models = [connection, { ...connection, id: "small" }],
	) {
		const kept = new Map<string, unknown>([["yueditor.agent.predict", stored]]);
		let suggester: Suggester | null = null;
		const jobs: Job[] = [];
		const spend = vi.fn();
		const made = createPredict({
			editor: {
				getBlocks: () => [
					block("h", "一个很长很长的标题", "heading"),
					block("a", text),
				],
				suggestWith(next) {
					suggester = next;
					return () => {
						suggester = null;
					};
				},
			},
			doc: "d",
			device: {
				get: (key) => kept.get(key) ?? null,
				set: (key, value) => void kept.set(key, value),
			},
			engine: async () => ({
				work(job) {
					jobs.push(job);
					return {
						add() {},
						done: (async () => {
							try {
								await answer(job);
								return null;
							} catch {
								return {
									failure: job.signal.aborted
										? ("stopped" as const)
										: ("offline" as const),
								};
							}
						})(),
					};
				},
				probe: async () => null,
			}),
			connections: () => models,
			current: () => models[0] ?? null,
			today: () => "2026-12-30",
			spend,
			tell() {},
		});
		return {
			...made,
			jobs,
			spend,
			kept,
			on: () => suggester !== null,
			pause: () => suggester?.pause(),
			ask: (words = text, wanted?: { insteadOf?: string }) =>
				suggester?.suggest({ blockId: "a", text: words, wanted }, signal()),
			said: () => ({
				arrow: suggester?.arrow?.(),
				goesOn: suggester?.goesOn?.(),
			}),
			system: () => jobs.at(-1)?.system,
			title: () =>
				suggester?.suggest(
					{ blockId: "h", text: "一个很长很长的标题" },
					signal(),
				),
			dismiss: () => suggester?.onDismiss?.("left"),
			accept: () => suggester?.onAccept?.("", true),
		};
	}
	const says =
		(delta: string) =>
		({ onEvent }: Job) =>
			onEvent({ kind: "says", delta });
	const fails = () => {
		throw new Error("no");
	};

	beforeEach(() => vi.useFakeTimers());
	afterEach(() => vi.useRealTimers());

	it("not before it is switched on, nor in a document it is to leave", () => {
		expect(begin(says("好"), {}).on()).toBe(false);
		expect(begin(says("好"), { on: true, not: ["d"] }).on()).toBe(false);
		const it = begin(says("好"));
		expect(it.on()).toBe(true);
		it.predict.set({ on: false });
		expect(it.on()).toBe(false);
	});
	it("with the model that was chosen, without tools or thinking", async () => {
		const it = begin(says("出去走走。"), { on: true, model: "small" });
		expect(await it.ask()).toBe("出去走走。");
		expect(it.jobs[0]).toMatchObject({
			connection: { id: "small", maxTokens: 256 },
			thinking: "off",
			tools: [],
		});
	});
	it("not for a few letters, nor in a heading", async () => {
		const it = begin(says("好"));
		expect(await it.ask("今天")).toBeNull();
		expect(await it.title()).toBeNull();
		expect(it.jobs).toHaveLength(0);
	});
	it("only once for the same words, and never again when not wanted", async () => {
		const it = begin(says("出去走走。"));
		await it.ask();
		expect(await it.ask()).toBe("出去走走。");
		expect(it.jobs).toHaveLength(1);
		it.dismiss();
		expect(await it.ask()).toBeNull();
		vi.setSystemTime(Date.now() + 11 * 60_000);
		await it.ask();
		expect(it.jobs).toHaveLength(2);
	});
	it("stops after three failures, until one asks for it", async () => {
		const it = begin(fails);
		for (let i = 0; i < 5; i++) await it.ask();
		expect(it.jobs).toHaveLength(3);
		expect(it.predict.state()).toBe("failing");
		it.predict.set({});
		expect(it.predict.state()).toBe("ready");
	});
	it("gives up after three seconds", async () => {
		const it = begin(
			({ signal }) =>
				new Promise((_, reject) =>
					signal.addEventListener("abort", () => reject(new Error())),
				),
		);
		const asked = it.ask();
		await vi.advanceTimersByTimeAsync(3000);
		expect(await asked).toBeNull();
	});
	it("not more often than allowed, counted by the day", async () => {
		const it = begin(says("出去走走。"), { on: true, limit: 100 });
		it.kept.set("yueditor.agent.predicted", { day: "2026-12-30", asks: 99 });
		await it.ask();
		expect(it.predict.today()).toBe(100);
		expect(it.predict.state()).toBe("spent");
		expect(await it.ask()).toBeNull();
		it.kept.set("yueditor.agent.predicted", { day: "2026-12-29", asks: 500 });
		expect(begin(says("好")).predict.today()).toBe(0);
	});
	it("half as often after five that were not wanted", () => {
		const it = begin(says("好"));
		expect(it.pause()).toBe(600);
		for (let i = 0; i < 5; i++) it.dismiss();
		expect(it.pause()).toBe(1200);
		it.accept();
		expect(it.pause()).toBe(600);
	});
	it("writes as much, and in the way, that was chosen", async () => {
		const long = `${"走".repeat(60)}。${"看".repeat(60)}。`;
		const it = begin(says(long), { on: true, style: "口语一点" });
		expect(await it.ask()).toBe(`${"走".repeat(60)}。`);
		expect(it.system()).toContain("at most one sentence");
		expect(it.system()).toContain("口语一点");
		it.predict.set({ length: "sentences" });
		expect(await it.ask(`${text}我们`)).toBe(long);
		expect(it.jobs.at(-1)).toMatchObject({ connection: { maxTokens: 512 } });
	});
	it("only where it is wanted, and from as many letters on", async () => {
		const it = begin(says("出去走走。"));
		it.predict.set({ where: ["headings"], from: 2 });
		expect(await it.title()).toBe("出去走走。");
		expect(await it.ask("今天")).toBe("出去走走。");
	});
	it("as patient as one says, and not slower where one does not want that", async () => {
		const it = begin(
			({ signal }) =>
				new Promise((_, reject) =>
					signal.addEventListener("abort", () => reject(new Error())),
				),
			{ on: true, waits: 8, slows: false, arrow: true, goesOn: true },
		);
		let over = false;
		const asked = Promise.resolve(it.ask()).then(() => {
			over = true;
		});
		await vi.advanceTimersByTimeAsync(7900);
		expect(over).toBe(false);
		await vi.advanceTimersByTimeAsync(100);
		await asked;
		expect(over).toBe(true);
		for (let i = 0; i < 6; i++) it.dismiss();
		expect(it.pause()).toBe(600);
		expect(it.said()).toEqual({ arrow: true, goesOn: true });
	});
	it("with the button also where it is off, short, or used up", async () => {
		const it = begin(says("出去走走。"), { limit: 50 });
		it.kept.set("yueditor.agent.predicted", { day: "2026-12-30", asks: 50 });
		expect(it.on()).toBe(false);
		await it.predict.now();
		expect(it.on()).toBe(true);
		expect(it.pause()).toBe(Number.POSITIVE_INFINITY);
		expect(it.said().goesOn).toBe(false);
		expect(await it.ask("今天")).toBeNull();
		expect(await it.ask("今天", {})).toBe("出去走走。");
		// Another one, and the model is told what was there.
		await it.ask("今天", { insteadOf: "出去走走。" });
		expect(it.jobs).toHaveLength(2);
		expect(JSON.stringify(it.jobs[1].messages)).toContain("出去走走。");
		expect(it.predict.last()).toMatchObject({ letters: 5 });
	});
	it("without a model says that there is none", async () => {
		const it = begin(says("好"), {}, []);
		expect(await it.predict.now()).toBe("none");
		expect(it.on()).toBe(false);
	});
	it("says so when there was no answer to the button", async () => {
		const it = begin(fails);
		await expect(it.ask(text, {})).rejects.toThrow();
		expect(it.predict.state()).toBe("ready");
	});
	it("takes nothing from a store that makes no sense", () => {
		const it = begin(says("好"), { on: 1, pause: 3, limit: "x", not: [4] });
		expect(it.predict.options()).toEqual(PREDICT_DEFAULTS);
		const other = begin(says("好"), {
			waits: 99,
			from: -1,
			length: "toString",
			where: ["headings", "nowhere"],
			style: "短".repeat(900),
			arrow: "yes",
			before: 7,
		});
		expect(other.predict.options()).toEqual({
			...PREDICT_DEFAULTS,
			where: ["headings"],
			style: "短".repeat(500),
		});
	});
});
