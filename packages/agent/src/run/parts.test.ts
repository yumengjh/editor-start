import { partsOf } from "@yumg/yueditor/edit";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { DocBlock } from "../types";
import type { Asked, Desk } from "./host";
import { cutUp, isLeft, leftOf, partsTool, type Work, wordsOf } from "./parts";

const line = (id: string, text: string): DocBlock => ({
	id,
	type: "paragraph",
	props: {},
	content: [{ text }],
});
const heading = (id: string, text: string): DocBlock => ({
	...line(id, text),
	type: "heading",
	props: { level: 1 },
});
/** Five sections of 21 blocks. */
const long = () =>
	Array.from({ length: 5 }, (_, s) => [
		heading(`h${s}`, `第 ${s} 节`),
		...Array.from({ length: 20 }, (_, i) =>
			line(`p${s}.${i}`, `原文 ${s}.${i} ${"字".repeat(10)}`),
		),
	]).flat();
const cut = (blocks: DocBlock[], size: number) =>
	cutUp(blocks, partsOf(blocks), size);

describe("a note cut into parts", () => {
	it("has all blocks once, in order, and begins at headings", () => {
		const blocks = long();
		const parts = cut(blocks, 500);
		const at = (id: string) => blocks.findIndex((block) => block.id === id);
		expect(parts.map(({ from }) => from)).toEqual([
			"h0",
			"h1",
			"h2",
			"h3",
			"h4",
		]);
		expect(parts.map(({ title }) => title)[2]).toBe("第 2 节");
		let next = 0;
		for (const { from, to } of parts) {
			expect(at(from)).toBe(next);
			next = at(to) + 1;
		}
		expect(next).toBe(blocks.length);
	});

	it("is cut within a long section too, and says which one that is", () => {
		const parts = cut(long(), 120);
		expect(parts.length).toBeGreaterThan(10);
		for (const { tokens } of parts) expect(tokens).toBeLessThanOrEqual(120);
		expect(parts[1].title).toBe("第 0 节");
	});

	it("leaves out what has no words, and takes one that is too long by itself", () => {
		const picture = {
			id: "i",
			type: "image",
			props: { src: "https://example.com/a.png" },
		} as DocBlock;
		expect(cut([picture], 500)).toEqual([]);
		const parts = cut(
			[line("a", "短"), line("b", "长".repeat(900)), line("c", "短")],
			500,
		);
		expect(parts.map(({ from, to }) => [from, to])).toEqual([
			["a", "a"],
			["b", "b"],
			["c", "c"],
		]);
		expect(cut([], 500)).toEqual([]);
	});
});

it("reads the words that were decided on", () => {
	expect(
		wordsOf("- 缓存 = cache\n`同步` = `sync`\n-\n就是这样。\na = b = c"),
	).toEqual([
		{ from: "缓存", to: "cache" },
		{ from: "同步", to: "sync" },
	]);
});

type Job = Parameters<Parameters<typeof partsTool>[0]["work"]>[0];
type Answer = Awaited<ReturnType<Parameters<typeof partsTool>[0]["work"]>>;

/** Puts "改" for "原" in each block it is shown. */
async function changes({ message, tools, signal }: Job, to = "改") {
	const [, own] = message.split("(block IDs in brackets):\n");
	const edits = [...own.matchAll(/^\[(p[\d.]+)\]\n(.*)$/gm)].map(
		([, block, text]) => ({
			do: "set",
			block,
			markdown: text.replace("原", to),
		}),
	);
	const result = await tools[0].run({ edits, why: "翻译" }, signal);
	expect(result.wrong, result.text).toBeFalsy();
}

function open(
	model: (job: Job, no: number) => Promise<Answer>,
	ask: Parameters<typeof partsTool>[0]["ask"] = async () => "on",
	start = long(),
) {
	let blocks = start;
	let work: Work | null = null;
	let no = 0;
	const asked: Parameters<typeof ask>[0][] = [];
	const held = new Set<string>();
	const decided: Asked[] = [];
	const desk = {
		blocks: () => blocks,
		document: () => blocks,
		places: "all",
		held: () => held,
		marks: () => [],
		changes: () => decided,
		propose(next: DocBlock[]) {
			blocks = next;
		},
		withdraw(ids: string[]) {
			const old = new Map(start.map((block) => [block.id, block]));
			blocks = blocks.map((block) =>
				ids.includes(block.id) ? (old.get(block.id) ?? block) : block,
			);
			return ids;
		},
	} as unknown as Desk;
	const tool = partsTool({
		desk,
		language: "zh-CN",
		guide: () => "不用感叹号",
		size: 500,
		left: () => (work && isLeft(work) ? work : null),
		onWork(next) {
			work = next;
		},
		work: (job) => model(job, no++),
		ask(about) {
			asked.push(about);
			return ask(about);
		},
	});
	return {
		asked,
		held,
		run: async (args: object, signal = new AbortController().signal) => {
			const { text, wrong } = await tool.run(args as never, signal);
			return wrong ? text : JSON.parse(text);
		},
		work: () => work as unknown as Work,
		words: () =>
			blocks.map((block) => block.content?.[0]?.text ?? "").join("\n"),
		write(id: string, text: string) {
			blocks = blocks.map((block) =>
				block.id === id ? line(id, text) : block,
			);
		},
		/** As after the page was opened again. */
		reopen() {
			blocks = start;
		},
	};
}

describe("work done part by part", () => {
	beforeEach(() => {
		vi.spyOn(console, "error").mockImplementation(() => {});
	});

	it("shows the first, says what the rest takes, and does all of it", async () => {
		const seen: string[] = [];
		let now = 0;
		let most = 0;
		const it_ = open(async (job) => {
			seen.push(job.message);
			most = Math.max(most, ++now);
			await changes(job);
			await new Promise((resolve) => setTimeout(resolve, 2));
			now--;
			job.onUsed({ read: 900, wrote: 100, cost: undefined });
			return { answer: "原文 = source" };
		});
		const done = await it_.run({
			task: "翻译",
			words: [{ from: "没有这个", to: "x" }],
		});
		expect(done).toMatchObject({ parts: 5, done: 5, changes: 100 });
		expect(it_.words()).not.toContain("原");
		expect(it_.asked).toHaveLength(1);
		expect(it_.asked[0].left).toBe(4);
		expect(it_.asked[0].tokens).toBeGreaterThan(3500);
		expect(most).toBe(3);
		// What one decided the next ones hear; and only words that are in their part.
		expect(seen[0]).not.toContain("原文 = source");
		expect(seen[1]).toContain("原文 = source");
		expect(seen.join()).not.toContain("没有这个");
		// It fits to what is before it now, not to what was there once.
		expect(seen[1]).toMatch(
			/before it[\s\S]*改文 0\.19[\s\S]*Your part, 2 of 5/,
		);
		expect(seen[1]).not.toContain("p0.19]");
	});

	it("does the first again as the user wants it, from the text as it was", async () => {
		const answers = [{ different: "人名不要动" }, "enough"] as const;
		let turn = 0;
		const seen: string[] = [];
		const it_ = open(
			async (job, no) => {
				seen.push(job.message);
				await changes(job, no ? "新" : "改");
				return { answer: "-" };
			},
			async () => answers[turn++],
		);
		const done = await it_.run({ task: "翻译" });
		expect(done).toMatchObject({ parts: 5, done: 1, left: 4 });
		expect(done.stopped).toBeTruthy();
		expect(seen).toHaveLength(2);
		expect(seen[1]).toContain("人名不要动");
		expect(seen[1]).toContain("原文 0.0");
		expect(it_.words()).toContain("新文 0.0");
		expect(leftOf(it_.work())).toContain("1 of 5");

		expect(await it_.run({ resume: true })).toMatchObject({ done: 5 });
		expect(seen).toHaveLength(6);
		expect(await it_.run({ resume: true })).toContain("nothing left");
	});

	it("tries once more what did not work, and says what is left", async () => {
		const tries = new Map<string, number>();
		const it_ = open(async (job) => {
			const [, no] = /Your part, (\d)/.exec(job.message) ?? [];
			tries.set(no, (tries.get(no) ?? 0) + 1);
			if (no === "3" || (no === "4" && tries.get(no) === 1))
				return { failure: "busy" };
			await changes(job);
			return { answer: "-" };
		});
		const done = await it_.run({ task: "翻译" });
		expect(done).toMatchObject({
			done: 4,
			failed: [{ from: "h2", why: "busy" }],
		});
		expect(Object.fromEntries(tries)).toEqual({ 1: 1, 2: 1, 3: 2, 4: 2, 5: 1 });
	});

	it("does not begin with the others before the first one is there", async () => {
		let count = 0;
		const it_ = open(async () => {
			count++;
			return { failure: "timeout" };
		});
		expect(await it_.run({ task: "翻译" })).toMatchObject({
			failure: "timeout",
			done: 0,
			left: 4,
		});
		expect(count).toBe(2);
	});

	it("ends at once when no other part would work either", async () => {
		let count = 0;
		const it_ = open(async () => {
			count++;
			return { failure: "money" };
		});
		const done = await it_.run({ task: "翻译" });
		expect(done).toMatchObject({ failure: "money", done: 0, left: 4 });
		expect(count).toBe(1);
	});

	it("goes on after it was stopped, also when what it proposed is gone", async () => {
		const stop = new AbortController();
		const it_ = open(async (job, no) => {
			if (no === 1) stop.abort(new Error("stopped"));
			job.signal.throwIfAborted();
			await changes(job);
			return { answer: "-" };
		});
		await expect(it_.run({ task: "翻译" }, stop.signal)).rejects.toThrow();
		expect(it_.work().parts.map(({ state }) => state)).toEqual([
			"done",
			...Array.from({ length: 4 }, () => "todo"),
		]);
		it_.reopen();
		expect(await it_.run({ resume: true })).toMatchObject({
			done: 5,
			changes: 100,
		});
		expect(it_.words()).not.toContain("原");
	});

	it("leaves alone what the user, or another run, wrote meanwhile", async () => {
		const it_ = open(async (job, no) => {
			if (no === 1) it_.write("p4.0", "我刚写的");
			if (no === 1) it_.held.add("p4.1");
			await changes(job);
			return { answer: "-" };
		});
		await it_.run({ task: "翻译" });
		expect(it_.words()).toContain("我刚写的");
		expect(it_.words()).toContain("原文 4.1");
		expect(it_.words()).toContain("改文 4.2");
	});

	it("does only one section, and asks nothing for a few parts", async () => {
		const it_ = open(async (job) => {
			await changes(job);
			return { answer: "-" };
		});
		expect(await it_.run({ task: "翻译", section: "h2" })).toMatchObject({
			parts: 1,
			changes: 20,
		});
		expect(it_.asked).toEqual([]);
		expect(it_.words()).toContain("原文 1.0");
		expect(await it_.run({ task: "翻译", section: "gone" })).toContain(
			"no heading",
		);
		expect(await it_.run({})).toContain("`task`");
	});
});
