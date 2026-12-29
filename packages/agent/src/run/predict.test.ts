import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Suggester } from "../editor";
import type { DocBlock } from "../types";
import type { Job } from "./host";
import { around, cleaned, createPredict } from "./predict";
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
			connections: () => [connection, { ...connection, id: "small" }],
			current: () => connection,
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
			ask: (words = text) =>
				suggester?.suggest({ blockId: "a", text: words }, signal()),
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
	it("takes nothing from a store that makes no sense", () => {
		const it = begin(says("好"), { on: 1, pause: 3, limit: "x", not: [4] });
		expect(it.predict.options()).toEqual({
			on: false,
			pause: 600,
			limit: 300,
			not: [],
		});
	});
});
