import { describe, expect, it } from "vitest";
import "../blocks/schemas";
import { parseMarkdown } from "../markdown";
import { textOf } from "../model/inline";
import type { Block } from "../model/types";
import { keepIds } from "../source/align";
import {
	applyChanges,
	blockIdOf,
	fitChange,
	kindOf,
	makeChanges,
	type ReviewChange,
} from "./changes";
import { mergeBlock } from "./merge";

const p = (id: string, text = id, props = {}): Block => ({
	id,
	type: "paragraph",
	props,
	content: text ? [{ text }] : [],
});
const doc = (...ids: string[]) => ids.map((id) => p(id));
const show = (blocks: readonly Block[]) =>
	blocks.map((b) => `${b.id}:${b.type}:${textOf(b.content)}`).join("|");
const ids = (blocks: readonly Block[]) => blocks.map((b) => b.id).join("");
const kinds = (changes: readonly ReviewChange[]) =>
	changes.map((c) => `${kindOf(c)[0]}${kindOf(c)[1]}:${blockIdOf(c)}`);

describe("makeChanges", () => {
	it("lists what goes, comes, moves and is rewritten, in the document's order", () => {
		const before = doc("a", "b", "c", "d", "e", "f");
		const after = [p("a"), p("b", "B!"), p("n"), p("d"), p("f"), p("e")];
		const changes = makeChanges(before, after);
		expect(kinds(changes)).toEqual(["mo:b", "re:c", "ad:n", "mo:f"]);
		expect(kindOf(changes[3])).toBe("moved");
		// What goes and what comes in its place are decided on together.
		expect(changes[1].group).toBe(changes[2].group);
		expect(new Set(changes.map((c) => c.group)).size).toBe(3);
	});

	it("is empty for the same content", () => {
		expect(makeChanges(doc("a", "b"), doc("a", "b"))).toEqual([]);
		// Text in one run or in two is the same text.
		const split = { ...p("a"), content: [{ text: "" }, { text: "a" }] };
		expect(makeChanges(doc("a"), [split])).toEqual([]);
	});
});

describe("applyChanges", () => {
	it("makes some of the changes, in any order, and gets to the same document", () => {
		const before = doc("a", "b");
		const after = doc("a", "x", "y", "z", "b");
		const changes = makeChanges(before, after);
		let blocks = before;
		for (const id of ["z", "x", "y"])
			blocks = applyChanges(blocks, changes, (c) => blockIdOf(c) === id);
		expect(ids(blocks)).toBe("axyzb");
	});

	it("keeps the order of new ones when those decided on are no longer known", () => {
		const after = doc("a", "x", "y", "z", "b");
		const changes = makeChanges(doc("a", "b"), after);
		// Each time only what is left is there, as after opening it again.
		for (const order of ["xyz", "xzy", "yxz", "yzx", "zxy", "zyx"]) {
			let blocks = doc("a", "b");
			let left = changes;
			for (const id of order) {
				blocks = applyChanges(blocks, left, (c) => blockIdOf(c) === id);
				left = left.filter((c) => blockIdOf(c) !== id);
			}
			expect(ids(blocks)).toBe("axyzb");
		}
		// One that was turned down is not waited for.
		const last = changes.filter((c) => blockIdOf(c) === "z");
		expect(ids(applyChanges(doc("a", "x", "b"), last))).toBe("axzb");
	});

	it("keeps what comes instead after what goes, when that stays after all", () => {
		const changes = makeChanges(doc("a", "b", "c"), doc("a", "n", "c"));
		const only = applyChanges(doc("a", "b", "c"), changes, (c) => !c.before);
		expect(ids(only)).toBe("abnc");
	});

	it("goes by the nearest block that is left", () => {
		const changes = makeChanges(doc("a", "b", "c"), doc("a", "b", "n", "c"));
		expect(ids(applyChanges(doc("a", "c"), changes))).toBe("anc");
		expect(ids(applyChanges(doc("c"), changes))).toBe("nc");
	});

	it("leaves the other blocks the objects they are", () => {
		const before = doc("a", "b", "c");
		const next = applyChanges(
			before,
			makeChanges(before, [p("a"), p("b", "new"), p("c")]),
		);
		expect(next[0]).toBe(before[0]);
		expect(next[2]).toBe(before[2]);
	});

	it("keeps what was written meanwhile, beside and in the same block", () => {
		const text = "The meeting is next week in the big room.";
		const before = [p("a", text), p("b")];
		const changes = makeChanges(before, [
			p("a", "The meeting is on Friday in the big room."),
			p("b"),
		]);
		const now = [p("m", "Mine"), p("a", text.replace("big", "small")), p("b")];
		expect(show(applyChanges(now, changes))).toBe(
			"m:paragraph:Mine|a:paragraph:The meeting is on Friday in the small room.|b:paragraph:b",
		);
	});
});

describe("fitChange", () => {
	const text = "one two three four";
	const change = makeChanges([p("a", text)], [p("a", "one 2 three four")])[0];
	it("tells what became of the block since", () => {
		expect(fitChange(change, p("a", text)).state).toBe("ready");
		expect(fitChange(change, p("a", "one two three 4")).state).toBe("adjusted");
		expect(fitChange(change, p("a", "one zwei three four")).state).toBe(
			"conflict",
		);
		expect(fitChange(change, undefined).state).toBe("gone");
		expect(fitChange(change, p("a", "one 2 three four")).state).toBe("done");
	});
	it("does not let go of a block that was written on", () => {
		const removal = makeChanges(doc("a", "b"), doc("a"))[0];
		expect(fitChange(removal, p("b")).state).toBe("ready");
		expect(fitChange(removal, p("b", "b and more")).state).toBe("conflict");
		expect(fitChange(removal, undefined).state).toBe("done");
	});
});

describe("mergeBlock", () => {
	it("takes formatting from one and words from the other", () => {
		const base = p("a", "plain words here");
		const bold: Block = {
			...base,
			content: [
				{ text: "plain", marks: { bold: true } },
				{ text: " words here" },
			],
		};
		const merged = mergeBlock(base, p("a", "plain words there"), bold);
		expect(merged?.content).toEqual([
			{ text: "plain", marks: { bold: true } },
			{ text: " words there" },
		]);
	});
	it("merges properties, and leaves one that both changed to people", () => {
		const base = p("a", "t", { done: false, date: "2026-01-05" });
		const ticked = p("a", "t", { done: true, date: "2026-01-05" });
		const later = p("a", "t", { done: false, date: "2026-01-06" });
		const sooner = p("a", "t", { done: false, date: "2026-01-04" });
		expect(mergeBlock(base, ticked, later)?.props).toEqual({
			done: true,
			date: "2026-01-06",
		});
		expect(mergeBlock(base, sooner, later)).toBeNull();
	});
	it("merges code by its text", () => {
		const code = (code: string): Block => ({
			id: "a",
			type: "code",
			props: { code },
		});
		expect(
			mergeBlock(
				code("let a = 1;\nlet b = 2;\n"),
				code("let a = 10;\nlet b = 2;\n"),
				code("let a = 1;\nlet b = 20;\n"),
			)?.props.code,
		).toBe("let a = 10;\nlet b = 20;\n");
	});
});

describe("keepIds", () => {
	it("recognizes the blocks of a text that was written anew", () => {
		const before = parseMarkdown(
			"# Plan\n\nBook the room for Monday.\n\n- milk\n- bread\n",
		);
		const after = keepIds(
			before,
			parseMarkdown(
				"# Plan\n\nBook the room for Tuesday.\n\n- milk\n- butter\n- bread\n",
			),
		);
		const changes = makeChanges(before, after);
		expect(changes.map(kindOf)).toEqual(["modified", "added"]);
	});
});

/** A small generator, so that a failure can be repeated. */
function random(seed: number) {
	let state = seed;
	return (below: number) => {
		state = (Math.imul(state, 1103515245) + 12345) & 0x7fffffff;
		return Math.floor((state / 0x7fffffff) * below) % below;
	};
}

const WORDS = "春天 发布 会议 the quick 待办 room 周五 改到 done".split(" ");
function edited(blocks: Block[], next: (below: number) => number, tag: string) {
	const out = blocks.slice();
	const count = 1 + next(6);
	for (let i = 0; i < count; i++) {
		const at = out.length ? next(out.length) : 0;
		const what = next(5);
		if (what === 0 || !out.length)
			out.splice(at, 0, p(`${tag}${i}`, WORDS[next(WORDS.length)]));
		else if (what === 1) out.splice(at, 1);
		else if (what === 2) {
			const [block] = out.splice(at, 1);
			out.splice(next(out.length + 1), 0, block);
		} else if (what === 3) {
			const words = textOf(out[at].content).split(" ");
			words[next(words.length)] = WORDS[next(WORDS.length)];
			out[at] = p(out[at].id, words.join(" "), out[at].props);
		} else out[at] = { ...out[at], props: { indent: next(4) } };
	}
	return out;
}

describe("any document and any changes", () => {
	it("accepted one group at a time in any order: what was proposed; none: what there was", () => {
		for (let seed = 1; seed <= 1500; seed++) {
			const next = random(seed);
			const before = Array.from({ length: 1 + next(9) }, (_, i) =>
				p(
					`b${i}`,
					`${WORDS[next(9)]} ${WORDS[next(9)]} ${WORDS[next(9)]} ${i}`,
				),
			);
			const after = edited(before, next, "n");
			const changes = makeChanges(before, after);
			expect(show(applyChanges(before, changes)), `seed ${seed}`).toBe(
				show(after),
			);
			const groups = [...new Set(changes.map((c) => c.group))];
			let blocks: Block[] = before;
			while (groups.length) {
				const [group] = groups.splice(next(groups.length), 1);
				blocks = applyChanges(blocks, changes, (c) => c.group === group);
			}
			expect(show(blocks), `seed ${seed}, by groups`).toBe(show(after));
			expect(applyChanges(before, changes, () => false)).toEqual(before);
		}
	});

	it("never loses a block or a word written meanwhile, unless it is chosen over it", () => {
		for (let seed = 1; seed <= 1500; seed++) {
			const next = random(seed);
			const before = Array.from({ length: 2 + next(8) }, (_, i) =>
				p(
					`b${i}`,
					`${WORDS[next(9)]} ${WORDS[next(9)]} ${WORDS[next(9)]} ${i}`,
				),
			);
			const changes = makeChanges(before, edited(before, next, "n"));
			const mine = edited(before, next, "m").map((block) =>
				block.id.startsWith("m")
					? block
					: next(3)
						? block
						: p(
								block.id,
								`${textOf(block.content)} MINE${block.id}`,
								block.props,
							),
			);
			const now = new Map(mine.map((block) => [block.id, block]));
			const fits = (change: ReviewChange) => {
				const { state } = fitChange(change, now.get(blockIdOf(change)));
				return state === "ready" || state === "adjusted";
			};
			const result = applyChanges(mine, changes, fits);
			const text = show(result);
			expect(new Set(result.map((b) => b.id)).size).toBe(result.length);
			for (const block of mine) {
				const written = textOf(block.content).match(/MINE\w+/)?.[0];
				if (written) expect(text, `seed ${seed}`).toContain(written);
				if (block.id.startsWith("m"))
					expect(text, `seed ${seed}`).toContain(block.id);
			}
		}
	});
});
