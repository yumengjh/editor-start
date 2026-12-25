import { describe, expect, it } from "vitest";
import {
	diffBlock,
	diffInline,
	diffLines,
	diffText,
	type TextEdit,
} from "./inlineDiff";

function project(edits: TextEdit[], ignored: "insert" | "delete"): string {
	return edits
		.filter(({ kind }) => kind !== ignored)
		.map(({ text }) => text)
		.join("");
}

function shortestCost(before: string, after: string): number {
	const costs = Array.from({ length: after.length + 1 }, (_, index) => index);
	for (let left = 0; left < before.length; left++) {
		let diagonal = costs[0];
		costs[0]++;
		for (let right = 0; right < after.length; right++) {
			const previous = costs[right + 1];
			costs[right + 1] =
				before[left] === after[right]
					? diagonal
					: Math.min(costs[right], previous) + 1;
			diagonal = previous;
		}
	}
	return costs[after.length];
}

describe("diffText", () => {
	it("matches CJK character by character and keeps surrogate pairs whole", () => {
		const edits = diffText("甲😀乙丙", "甲😄乙丁");
		expect(edits.filter((edit) => edit.kind === "equal")).toEqual([
			{ kind: "equal", text: "甲" },
			{ kind: "equal", text: "乙" },
		]);
		expect(
			edits.filter((edit) => edit.kind === "delete").map((edit) => edit.text),
		).toEqual(["😀", "丙"]);
		expect(
			edits.filter((edit) => edit.kind === "insert").map((edit) => edit.text),
		).toEqual(["😄", "丁"]);
		expect(edits.find((edit) => edit.text === "😀")?.text.length).toBe(2);
		expect(project(edits, "insert")).toBe("甲😀乙丙");
		expect(project(edits, "delete")).toBe("甲😄乙丁");
	});

	it("shifts an ambiguous insertion to a word boundary", () => {
		expect(diffText("a cat", "a ca cat")).toEqual([
			{ kind: "equal", text: "a " },
			{ kind: "insert", text: "ca " },
			{ kind: "equal", text: "cat" },
		]);
	});

	it("reconstructs both sides and matches a shortest-path oracle", () => {
		const words = ["", "aaaaaaa", "zbac", "ab\n ba", "a word and another"];
		for (let length = 1; length <= 5; length++) {
			for (let bits = 0; bits < 2 ** length; bits++) {
				words.push(bits.toString(2).padStart(length, "0"));
			}
		}
		for (const before of words) {
			for (const after of words) {
				const edits = diffText(before, after);
				const cost = edits.reduce(
					(sum, edit) => sum + (edit.kind === "equal" ? 0 : edit.text.length),
					0,
				);
				const label = JSON.stringify([before, after]);
				expect(
					[project(edits, "insert"), project(edits, "delete"), cost],
					label,
				).toEqual([before, after, shortestCost(before, after)]);
			}
		}
	});

	it("handles both long localized edits and wholly disjoint text", () => {
		const prefix = "甲".repeat(20_000);
		const suffix = "后".repeat(20_000);
		expect(diffText(`${prefix}a${suffix}`, `${prefix}b${suffix}`)).toEqual([
			{ kind: "equal", text: prefix },
			{ kind: "delete", text: "a" },
			{ kind: "insert", text: "b" },
			{ kind: "equal", text: suffix },
		]);
		expect(diffText(prefix, suffix)).toEqual([
			{ kind: "delete", text: prefix },
			{ kind: "insert", text: suffix },
		]);
	});
});

describe("diffInline", () => {
	it("keeps inserted, deleted, and unchanged marks and reports a format edit", () => {
		const edits = diffInline(
			[
				{ text: "甲", marks: { bold: true } },
				{ text: "乙", marks: { italic: true } },
				{ text: "丙", marks: { code: true } },
			],
			[
				{ text: "甲", marks: { bold: true } },
				{ text: "乙", marks: { link: "https://example.com" } },
				{ text: "丁", marks: { strike: true } },
			],
		);
		expect(edits).toEqual([
			{ kind: "equal", text: "甲", marks: { bold: true } },
			{
				kind: "format",
				text: "乙",
				before: { italic: true },
				after: { link: "https://example.com" },
			},
			{ kind: "delete", text: "丙", marks: { code: true } },
			{ kind: "insert", text: "丁", marks: { strike: true } },
		]);
	});

	it("absorbs short equalities between changes in the display diff", () => {
		const before = [{ text: "甲子丑寅乙", marks: { bold: true as const } }];
		const after = [{ text: "甲卯丑辰乙", marks: { bold: true as const } }];
		const edits = diffInline(before, after);
		expect(
			edits.filter(({ kind }) => kind === "equal").map(({ text }) => text),
		).toEqual(["甲", "乙"]);
		expect(
			edits
				.filter(({ kind }) => kind === "delete")
				.map(({ text }) => text)
				.join(""),
		).toBe("子丑寅");
		expect(
			edits
				.filter(({ kind }) => kind === "insert")
				.map(({ text }) => text)
				.join(""),
		).toBe("卯丑辰");
		expect(
			edits.every((edit) => edit.kind !== "format" && edit.marks?.bold),
		).toBe(true);
	});

	it("keeps format changes between nearby text edits", () => {
		const edits = diffInline(
			[{ text: "子丑寅" }],
			[{ text: "卯" }, { text: "丑", marks: { italic: true } }, { text: "辰" }],
		);
		expect(edits.filter((edit) => edit.kind === "format")).toEqual([
			{
				kind: "format",
				text: "丑",
				before: undefined,
				after: { italic: true },
			},
		]);
	});

	it("changes a word as a whole, what goes before what comes", () => {
		const edits = diffInline(
			[{ text: "The meeting is next week." }],
			[{ text: "The meeting is on Friday." }],
		);
		expect(edits.map(({ kind }) => kind)).toEqual([
			"equal",
			...edits.filter(({ kind }) => kind === "delete").map(() => "delete"),
			...edits.filter(({ kind }) => kind === "insert").map(() => "insert"),
			"equal",
		]);
		const said = (of: string) =>
			edits
				.filter(({ kind }) => kind === of)
				.map(({ text }) => text)
				.join("");
		expect(said("delete")).toBe("next week");
		expect(said("insert")).toBe("on Friday");
	});
});

describe("diffBlock", () => {
	it("reports type and JSON prop changes and diffs code separately", () => {
		const result = diffBlock(
			{
				type: "paragraph",
				props: { layout: { a: 1, b: 2 }, removed: false, code: "custom" },
			},
			{
				type: "code",
				props: { layout: { b: 2, a: 1 }, language: "ts", code: "const x = 1;" },
			},
		);
		expect(result.type).toEqual({ before: "paragraph", after: "code" });
		expect(result.props).toEqual([
			{ key: "code", before: "custom", after: undefined },
			{ key: "language", before: undefined, after: "ts" },
			{ key: "removed", before: false, after: undefined },
		]);
		expect(result.code).toEqual([{ kind: "insert", text: "const x = 1;" }]);
	});

	it("compares table rows, columns, and cells at their physical positions", () => {
		const before = {
			type: "table",
			props: { rows: [[[{ text: "A" }], []]], align: ["left", null] },
		};
		const after = {
			type: "table",
			props: {
				rows: [
					[[{ text: "A", marks: { bold: true as const } }], []],
					[[{ text: "B" }], []],
				],
				align: ["right", null],
			},
		};
		const result = diffBlock(before, after);
		expect(result.table).toEqual({
			rows: { before: 1, after: 2 },
			columns: { before: 2, after: 2 },
			cells: [
				{
					kind: "modified",
					row: 0,
					column: 0,
					edits: [
						{
							kind: "format",
							text: "A",
							before: undefined,
							after: { bold: true },
						},
					],
				},
				{ kind: "added", row: 1, column: 0, after: [{ text: "B" }] },
				{ kind: "added", row: 1, column: 1, after: [] },
			],
		});
		expect(result.props).toEqual([
			{ key: "align", before: ["left", null], after: ["right", null] },
		]);
		const fewerColumns = {
			...before,
			props: { rows: [[[{ text: "A" }]]], align: ["left"] },
		};
		expect(diffBlock(before, fewerColumns).table).toEqual({
			rows: { before: 1, after: 1 },
			columns: { before: 2, after: 1 },
			cells: [{ kind: "removed", row: 0, column: 1, before: [] }],
		});
	});

	it("uses zero-based positions when a table row shifts", () => {
		const first = [[{ text: "A" }]];
		const next = [[{ text: "B" }]];
		const result = diffBlock(
			{ type: "table", props: { rows: [first] } },
			{ type: "table", props: { rows: [next, first] } },
		);
		expect(result.table?.cells).toEqual([
			{
				kind: "modified",
				row: 0,
				column: 0,
				edits: [
					{ kind: "delete", text: "A" },
					{ kind: "insert", text: "B" },
				],
			},
			{ kind: "added", row: 1, column: 0, after: [{ text: "A" }] },
		]);
	});
});

describe("diffLines", () => {
	const lines = (before: string, after: string) =>
		diffLines(before, after).map(
			({ kind, edits }) =>
				`${{ equal: " ", delete: "-", insert: "+" }[kind]}${edits.map(({ text }) => text).join("")}`,
		);

	it("compares whole lines", () => {
		expect(lines("a\nb\nc", "a\nx y\nc\nd")).toEqual([
			" a",
			"-b",
			"+x y",
			" c",
			"+d",
		]);
		expect(lines("a", "a")).toEqual([" a"]);
		expect(lines("", "a")).toEqual(["-", "+a"]);
	});

	it("gives both texts back, whatever they are", () => {
		let seed = 7;
		const random = (n: number) => {
			seed = (seed * 48271) % 2147483647;
			return seed % n;
		};
		const text = () =>
			Array.from(
				{ length: random(9) },
				() => ["", "a", "b", "let x = 1;", "let y = 1;", "好"][random(6)],
			).join("\n");
		for (let i = 0; i < 500; i++) {
			const [before, after] = [text(), text()];
			const all = lines(before, after);
			const side = (without: string) =>
				all
					.filter((line) => line[0] !== without)
					.map((line) => line.slice(1))
					.join("\n");
			expect(side("+")).toBe(before);
			expect(side("-")).toBe(after);
		}
	});
});
