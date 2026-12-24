/**
 * Seeded random documents and edits for tests (not part of the public API).
 * Covers every built-in block type, nested and numbered lists, multi-line
 * text, Markdown syntax characters, marks, block styles and unknown types.
 */
import "../blocks/schemas";
import { createBlock } from "../model/schema";
import type { Block, Marks, Run } from "../model/types";

export type Random = () => number;

/** Small deterministic PRNG (mulberry32). */
export function random(seed: number): Random {
	let s = seed | 0;
	return () => {
		s = (s + 0x6d2b79f5) | 0;
		let t = Math.imul(s ^ (s >>> 15), 1 | s);
		t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
	};
}

export const pick = <T>(r: Random, items: readonly T[]): T =>
	items[Math.floor(r() * items.length)];
export const int = (r: Random, max: number) => Math.floor(r() * max);

const WORDS = [
	"alpha",
	"beta",
	"Folio",
	"block",
	"编辑器",
	"文档",
	"缓存",
	"# not",
	"- dash",
	"> quote",
	"1. one",
	"a|b",
	"*star*",
	"_under_",
	"`tick`",
	"[link]",
	"<span>",
	"x\ny",
	"  ",
	"end.",
];

const MARKS: Array<Marks | undefined> = [
	undefined,
	undefined,
	undefined,
	{ bold: true },
	{ italic: true },
	{ strike: true },
	{ code: true },
	{ link: "https://example.com/a" },
	{ color: "#245bdb" },
	{ bg: "#ffd00059", bold: true },
	{ size: "19px" },
];

export function randomRuns(r: Random, maxRuns = 4): Run[] {
	const runs: Run[] = [];
	const n = int(r, maxRuns + 1);
	for (let i = 0; i < n; i++) {
		const words = Array.from({ length: 1 + int(r, 4) }, () => pick(r, WORDS));
		const marks = pick(r, MARKS);
		runs.push(
			marks ? { text: words.join(" "), marks } : { text: words.join(" ") },
		);
	}
	return runs;
}

const TEXT_TYPES = ["paragraph", "heading", "quote", "callout"];
const LIST_TYPES = ["bulleted", "numbered", "todo"];

function styleProps(r: Random): Record<string, unknown> {
	const props: Record<string, unknown> = {};
	if (r() < 0.1) props.align = pick(r, ["center", "right", "justify", "left"]);
	if (r() < 0.08) props.lineHeight = pick(r, [1.5, 2]);
	return props;
}

/** A random block; `listIndent` is the indent of the previous list item, or -1. */
export function randomBlock(r: Random, listIndent = -1): Block {
	const p = r();
	if (p < 0.3) {
		const type = pick(r, TEXT_TYPES);
		const props: Record<string, unknown> = styleProps(r);
		if (type === "heading") props.level = 1 + int(r, 6);
		if (type === "callout")
			props.variant = pick(r, ["note", "tip", "warning", "danger"]);
		if (r() < 0.15) props.indent = 1 + int(r, 3);
		return createBlock(type, props, randomRuns(r));
	}
	if (p < 0.65) {
		const type = pick(r, LIST_TYPES);
		// Mostly valid nesting, sometimes a jump the serializer has to clamp.
		const indent =
			r() < 0.1 ? int(r, 4) : Math.max(0, Math.min(listIndent + 1, int(r, 3)));
		const props: Record<string, unknown> = { indent, ...styleProps(r) };
		if (type === "todo") props.checked = r() < 0.5;
		if (type === "numbered" && r() < 0.2) props.start = 1 + int(r, 12);
		return createBlock(type, props, randomRuns(r));
	}
	if (p < 0.72)
		return createBlock("code", {
			language: pick(r, ["", "ts", "md"]),
			// Without a draw of its own, which would change every other document.
			...[
				{},
				{ wrap: true },
				{ lineNumbers: true, wrap: false },
				{ lineNumbers: false },
				{ collapsed: true, marks: [{ from: 1, to: 1, color: "yellow" }] },
				{
					marks: [
						{ from: 1, to: 2, color: "green" },
						{ from: 3, to: 3, color: "purple" },
					],
				},
			][Math.floor(p * 1000) % 6],
			code: pick(r, ["const a = 1;", "```\nfenced\n```", "", "a\n\nb"]),
		});
	if (p < 0.77) return createBlock("divider");
	if (p < 0.82)
		return createBlock("image", {
			src: pick(r, ["https://example.com/a.png", "a b (1).png"]),
			alt: pick(r, ["", "alt [x]", "图"]),
		});
	if (p < 0.88)
		return createBlock("table", {
			align: [null, "center"],
			// Without a draw of its own, as for code.
			...[
				{},
				{ headerRow: true, sideBorders: false },
				{ merges: [{ row: 0, col: 0, rows: 1, cols: 2 }] },
				{
					headerColumn: true,
					endBorders: false,
					fills: [{ row: 1, col: 0, rows: 1, cols: 2, color: "#ffd00059" }],
				},
			][Math.floor(p * 1000) % 4],
			rows: [
				[randomRuns(r, 1), randomRuns(r, 1)],
				[randomRuns(r, 1), randomRuns(r, 1)],
			],
		});
	if (p < 0.9) return createBlock("kanban", { columns: int(r, 5) });
	return createBlock("paragraph", styleProps(r), randomRuns(r));
}

export function randomDoc(r: Random, size: number): Block[] {
	const blocks: Block[] = [];
	let listIndent = -1;
	for (let i = 0; i < size; i++) {
		const block = randomBlock(r, listIndent);
		listIndent =
			LIST_TYPES.includes(block.type) && typeof block.props.indent === "number"
				? block.props.indent
				: -1;
		blocks.push(block);
	}
	return blocks;
}

/** A modified copy of `block`: new text, type, indent, numbering or style. */
export function mutateBlock(r: Random, block: Block): Block {
	// Non-text blocks keep their id but get new props (or a new type).
	if (!block.content) return { ...randomBlock(r), id: block.id };
	const p = r();
	if (p < 0.4) return { ...block, content: randomRuns(r) };
	if (p < 0.55) {
		const type = pick(r, [...TEXT_TYPES, ...LIST_TYPES]);
		const props: Record<string, unknown> = { ...block.props };
		if (type === "heading") props.level = 1 + int(r, 6);
		return { ...block, type, props };
	}
	if (p < 0.75)
		return { ...block, props: { ...block.props, indent: int(r, 4) } };
	if (p < 0.85)
		return {
			...block,
			props: { ...block.props, start: r() < 0.5 ? undefined : 1 + int(r, 9) },
		};
	return { ...block, props: { ...block.props, ...styleProps(r) } };
}

/** A new array with one random change: modify, insert, remove or move a block. */
export function randomEdit(r: Random, blocks: Block[]): Block[] {
	const next = [...blocks];
	const i = int(r, next.length);
	const p = r();
	if (p < 0.5 && next.length) next[i] = mutateBlock(r, next[i]);
	else if (p < 0.7) next.splice(int(r, next.length + 1), 0, randomBlock(r));
	else if (p < 0.85 && next.length > 1) next.splice(i, 1);
	else if (next.length > 1) {
		const [moved] = next.splice(i, 1);
		next.splice(int(r, next.length + 1), 0, moved);
	}
	return next;
}
