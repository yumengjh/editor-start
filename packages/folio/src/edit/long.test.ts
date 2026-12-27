import { describe, expect, it } from "vitest";
import {
	type Block,
	EditorStore,
	parseMarkdown,
	serializeWithMap,
} from "../core";
import { Parts, partsOf } from "./blocks";
import { type Edit, edit } from "./edit";
import { outlined } from "./outline";
import { type WordRule, wordsFound } from "./words";

/** What a document of any length needs: rules for all of it, and no more work than what changes. */

const named = (markdown: string): Block[] =>
	parseMarkdown(markdown).map((block, i) => ({ ...block, id: `b${i}` }));
const run = (blocks: Block[], ...edits: Edit[]) => {
	const done = edit(blocks, edits);
	if (done.wrong !== undefined) throw new Error(done.wrong);
	return {
		...done,
		blocks: done.blocks.map((each) =>
			typeof each === "number" ? blocks[each] : each,
		),
	};
};
const words = (markdown: string, rule: WordRule) =>
	partsOf(run(named(markdown), { do: "words", rule }).blocks)
		.join("")
		.trim();
const to = (from: string, to: string) => ({ from, to });

describe("words by a rule", () => {
	it("are others everywhere, and look as they did", () => {
		expect(
			words(
				"# 缓存\n\n一段**缓存**的话，缓存。\n\n- [ ] 清缓存\n\n| 缓存 | b |\n| --- | --- |\n| c | 看缓存 |",
				{ words: [to("缓存", "快取")] },
			),
		).toBe(
			"# 快取\n\n一段**快取**的话，快取。\n\n- [ ] 清快取\n\n| 快取 | b |\n| --- | --- |\n| c | 看快取 |",
		);
	});

	it("are found across looks, and take the first one", () => {
		expect(words("前**缓**存后", { words: [to("缓存", "快取")] })).toBe(
			"前**快取**后",
		);
		expect(words("a **b** c", { words: [to("a b c", "x")] })).toBe("x");
	});

	it("can change places, the longer one first", () => {
		expect(words("甲和乙", { words: [to("甲", "乙"), to("乙", "甲")] })).toBe(
			"乙和甲",
		);
		expect(
			words("缓存区和缓存", {
				words: [to("缓存", "快取"), to("缓存区", "缓冲区")],
			}),
		).toBe("缓冲区和快取");
	});

	it("stay in the phrases, blocks and code that are left alone", () => {
		const markdown =
			"缓存区里的缓存\n\n`缓存` 和缓存\n\n```js\n缓存\n```\n\n缓存";
		const words_ = [to("缓存", "快取")];
		expect(
			words(markdown, {
				words: words_,
				except: ["缓存区"],
				except_blocks: ["b3"],
			}),
		).toBe("缓存区里的快取\n\n`缓存` 和快取\n\n```js\n缓存\n```\n\n缓存");
		expect(words(markdown, { words: words_, code: true })).toBe(
			markdown.replaceAll("缓存", "快取"),
		);
	});

	it("are also those below a picture", () => {
		const rule = { words: [to("缓存", "快取")] };
		const picture = (props: object): Block => ({
			id: "a",
			type: "image",
			props: { src: "https://example.com/缓存.png", ...props },
		});
		const after = (props: object) =>
			run([picture(props)], { do: "words", rule }).blocks[0].props;
		expect(after({ alt: "缓存图" })).toMatchObject({ alt: "快取图" });
		expect(after({ alt: "缓存图", caption: "看缓存" })).toEqual({
			src: "https://example.com/缓存.png",
			alt: "缓存图",
			caption: "看快取",
		});
	});

	it("mind the case and whole words where asked to", () => {
		const text = "Cat, cat and category";
		expect(words(text, { words: [to("cat", "dog")] })).toBe(
			"Cat, dog and dogegory",
		);
		expect(
			words(text, {
				words: [to("cat", "dog")],
				any_case: true,
				whole_words: true,
			}),
		).toBe("dog, dog and category");
	});

	it("are only under a heading, with those beneath it", () => {
		expect(
			words("# 一\n\n词\n\n## 二\n\n词\n\n# 三\n\n词", {
				words: [to("词", "字")],
				section: "b0",
			}),
		).toBe("# 一\n\n字\n\n## 二\n\n字\n\n# 三\n\n词");
	});

	it("say what is wrong", () => {
		const wrong = (rule: WordRule) =>
			edit(named("话"), [{ do: "words", rule }]).wrong;
		expect(wrong({ words: [to("词", "字")] })).toContain("None of these");
		expect(wrong({ words: [to("话", "话")] })).toContain("the same");
		expect(wrong({ words: [to("话", "字")], section: "b0" })).toContain(
			"no heading",
		);
	});

	it("are told of first, those with other letters beside them before the others", () => {
		const blocks = named(
			[...Array.from({ length: 50 }, () => "用缓存。"), "缓存区"].join("\n\n"),
		);
		const found = wordsFound(blocks, { words: [to("缓存", "快取")] }, 5);
		expect(found).toMatchObject({ places: 51, blocks: 51, times: [51] });
		expect(found.examples).toHaveLength(5);
		expect(found.examples.at(-1)).toEqual({ block: "b50", text: "[[缓存]]区" });
	});
});

describe("the same words in Markdown", () => {
	it("are replaced in one go as one after the other", () => {
		const blocks = named("a **x** x\n\n1. x\n2. b\n\nx");
		const { blocks: next, touched } = run(blocks, {
			do: "replace",
			old: "x",
			new: "**y**",
			all: true,
		});
		expect(partsOf(next).join("")).toBe(
			"a ****y**** **y**\n\n1. **y**\n2. b\n\n**y**\n".replace(
				"****y****",
				partsOf(
					run(named("a **x**"), { do: "replace", old: "x", new: "**y**" })
						.blocks,
				)
					.join("")
					.trim()
					.slice(2),
			),
		);
		expect(Object.keys(touched).sort()).toEqual(["b0", "b1", "b3"]);
		expect(next[2]).toBe(blocks[2]);
	});

	it("may go from one block to another", () => {
		const { blocks } = run(named("a x\n\nx b\n\nc x\n\nx d"), {
			do: "replace",
			old: "x\n\nx",
			new: "y",
			all: true,
		});
		expect(partsOf(blocks).join("")).toBe("a y b\n\nc y d\n");
	});
});

describe("a document written bit by bit", () => {
	it("is the same as written at once", () => {
		const blocks = named(
			"# a\n\n1. b\n2. c\n   - d\n3. e\n\nf\n\n| g |\n| --- |\n| h |",
		);
		const parts = new Parts();
		parts.of(blocks);
		for (const next of [
			blocks.slice(1),
			blocks.filter((_, i) => i !== 1),
			[...blocks.slice(3), ...blocks.slice(0, 3)],
			[],
			[{ id: "e", type: "paragraph", props: {}, content: [] }],
		]) {
			expect(parts.of(next)).toEqual(partsOf(next));
			expect(parts.of(next).join("")).toBe(serializeWithMap(next).markdown);
		}
	});
});

describe("the outline", () => {
	const heading = (id: string, level: number, text = id): Block => ({
		id,
		type: "heading",
		props: { level },
		content: [{ text }],
	});
	const line = (id: string): Block => ({
		id,
		type: "paragraph",
		props: {},
		content: [{ text: id }],
	});
	const of = (blocks: Block[], options?: Parameters<typeof outlined>[2]) =>
		outlined(blocks, new EditorStore(blocks).getOutline(), options);

	it("is all of it, with how much is beneath each", () => {
		const blocks = [
			heading("a", 1),
			line("x"),
			heading("b", 2),
			line("y"),
			heading("c", 1),
		];
		expect(of(blocks)).toEqual({
			headings: [
				{ id: "a", level: 1, text: "a", blocks: 4 },
				{ id: "b", level: 2, text: "b", blocks: 2 },
				{ id: "c", level: 1, text: "c", blocks: 1 },
			],
		});
		expect(of([line("x")])).toEqual({ headings: [] });
	});

	const book = Array.from({ length: 30 }, (_, i) => [
		heading(`c${i}`, 1),
		...Array.from({ length: 100 }, (_, j) => heading(`c${i}s${j}`, 2)),
	]).flat();

	it("has only the upper levels of a long one, and goes on from there", () => {
		const upper = of(book);
		expect(upper?.headings).toHaveLength(30);
		expect(upper?.headings[3]).toEqual({
			id: "c3",
			level: 1,
			text: "c3",
			blocks: 101,
			more: 100,
		});
		const under = of(book, { section: "c3" });
		expect(under?.headings).toHaveLength(100);
		expect(under?.headings[0].id).toBe("c3s0");
		expect(under?.next).toBeUndefined();
		expect(of(book, { section: "gone" })).toBeNull();
	});

	it("comes in parts where one level is too much already", () => {
		const flat = Array.from({ length: 5000 }, (_, i) => heading(`h${i}`, 2));
		const seen: string[] = [];
		let from: string | undefined;
		do {
			const part = of(flat, { from });
			expect(JSON.stringify(part).length).toBeLessThan(17_000);
			seen.push(...(part?.headings.map(({ id }) => id) ?? []));
			from = part?.next;
		} while (from);
		expect(seen).toEqual(flat.map(({ id }) => id));
	});
});

describe("a hundred thousand blocks", () => {
	it("take no longer for many edits than for one", () => {
		const blocks = Array.from(
			{ length: 100_000 },
			(_, i): Block => ({
				id: `b${i}`,
				type: "paragraph",
				props: {},
				content: [{ text: `第 ${i} 段，说说缓存。` }],
			}),
		);
		const time = (edits: Edit[]) => {
			const start = performance.now();
			run(blocks, ...edits);
			return performance.now() - start;
		};
		const change = (i: number): Edit => ({
			do: "replace",
			old: `第 ${i} 段`,
			new: `第 ${i} 节`,
		});
		time([change(7)]);
		const one = time([change(50_000)]);
		const many = time(Array.from({ length: 20 }, (_, i) => change(50_000 + i)));
		// It was twenty times as long.
		expect(many).toBeLessThan(one * 10 + 200);
		const all = time([
			{ do: "words", rule: { words: [{ from: "缓存", to: "快取" }] } },
		]);
		expect(all).toBeLessThan(3000);
	}, 30_000);
});
