import { applyChanges, blockIdOf, makeChanges } from "@yumg/yueditor/review";
import { describe, expect, it } from "vitest";
import type { DocBlock } from "../types";
import type { Proposal } from "./host";
import { changesOf } from "./propose";

const paragraph = (id: string, text: string): DocBlock => ({
	id,
	type: "paragraph",
	props: {},
	content: [{ text }],
});
const proposal = (args: Partial<Proposal> = {}): Proposal => ({
	why: "原因",
	reasons: {},
	together: {},
	moved: [],
	marks: [],
	...args,
});

describe("changesOf", () => {
	it("keeps a block's change id when earlier changes appear or disappear", () => {
		const base = [paragraph("a", "甲"), paragraph("b", "乙")];
		const b = paragraph("b", "新乙");
		const [initial] = changesOf(base, [base[0], b], [proposal()]);
		const expanded = changesOf(base, [paragraph("a", "新甲"), b], [proposal()]);
		expect(expanded.find((change) => blockIdOf(change) === "b")?.id).toBe(
			initial.id,
		);
		expect(new Set(expanded.map(({ id }) => id)).size).toBe(2);
		expect(changesOf([], [], [])).toEqual([]);
	});

	it("keeps apart what was proposed at other times", () => {
		const base = ["a", "b", "c", "d"].map((id) => paragraph(id, id));
		const with_ = (...ids: string[]) =>
			base.map((block) =>
				ids.includes(block.id) ? paragraph(block.id, "新") : block,
			);
		const [below] = changesOf(base, with_("d"), [proposal()]);
		const above = changesOf(base, with_("a", "d"), [proposal()]);
		expect(above[0].group).not.toBe(below.group);
		expect(above[1].group).toBe(below.group);
	});

	it("preserves movement and groups distant edits, then replaces metadata only for the later blocks", () => {
		const [a, b, c] = [
			paragraph("a", "甲"),
			paragraph("b", "乙"),
			paragraph("c", "丙"),
		];
		const base = [a, b, c];
		const next = [c, paragraph("a", "改甲"), paragraph("b", "改乙")];
		const first = proposal({
			why: "原原因",
			reasons: { a: "原甲", b: "原乙", c: "移动" },
			moved: ["c"],
			together: { a: "同组", c: "同组" },
		});
		const initial = new Map(
			changesOf(base, next, [first]).map((change) => [
				blockIdOf(change),
				change,
			]),
		);
		expect(initial.get("a")?.group).toBe(initial.get("c")?.group);
		expect(initial.get("c")).toMatchObject({ moved: true, why: "移动" });
		expect(initial.get("b")?.why).toBe("原乙");
		const later = proposal({ why: "新原因", reasons: { a: "新原因" } });
		const latest = new Map(
			changesOf(base, next, [first, later]).map((change) => [
				blockIdOf(change),
				change,
			]),
		);
		expect(latest.get("b")?.why).toBe("原乙");
		expect(latest.get("a")).toMatchObject({
			id: initial.get("a")?.id,
			why: "新原因",
		});
		expect(latest.get("a")?.group).not.toBe(latest.get("c")?.group);
		expect(applyChanges(base, [...latest.values()])).toEqual(next);
	});

	it("drops loose adjacency for explicit groups", () => {
		const base = [paragraph("a", "删除"), paragraph("b", "保留")];
		const next = [paragraph("x", "添加"), base[1]];
		const changes = changesOf(base, next, [
			proposal({ together: { a: "替换", x: "替换" } }),
		]);
		expect(changes).toHaveLength(2);
		for (const change of changes) {
			expect(change.group).toBe("together 替换");
			expect(change.loose).toBeUndefined();
			expect(change.why).toBe("原因");
		}
	});

	it("keeps each option in its own group and compares against the live original", () => {
		const base = [paragraph("p", "原文")];
		const draft = [paragraph("p", "草稿")];
		const versions = ["甲", "乙"].map((option) => ({
			...makeChanges(draft, [paragraph("p", option)])[0],
			option,
			why: option === "甲" ? "短一点" : undefined,
		}));
		const offer = proposal({ why: "几种写法", versions });
		const options = changesOf(base, draft, [
			proposal({ reasons: { p: "旧" } }),
			offer,
		]);
		expect(
			options.map(({ option, before, why }) => [option, before, why]),
		).toEqual([
			["甲", base[0], "短一点"],
			["乙", base[0], "几种写法"],
		]);
		expect(new Set(options.map(({ group }) => group)).size).toBe(2);
		expect(
			applyChanges(base, options, ({ option }) => option === "乙"),
		).toEqual([paragraph("p", "乙")]);
		const later = changesOf(base, draft, [
			offer,
			proposal({ reasons: { p: "再改" } }),
		]);
		expect(later).toHaveLength(1);
		expect(later[0]).toMatchObject({
			before: base[0],
			after: draft[0],
			why: "再改",
		});
		expect(later[0].option).toBeUndefined();
	});
});
