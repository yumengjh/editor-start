/**
 * A Word file as a document. Most are not written with styles: every paragraph
 * says itself what it looks like. So how most of the text looks becomes the
 * style, and only what differs stays with the words. No DOM, so that a server
 * can do it as well; pictures are handed out.
 */
import { findFont } from "./fonts";
import { HAN, oneLine } from "./office";
import { createResolver, referenceTo, type Words } from "./resolve";
import { MARGINS, PAPERS, type Paper } from "./setup";
import { alignOf, STYLES, type StyleId } from "./styles";
import {
	type CaptionKind,
	type DocBlock,
	type DocumentProps,
	type Numbering,
	type PageSetup,
	type Run,
	type StyleRule,
	textOf,
} from "./types";
import { unzip } from "./unzip";
import { all, child, deep, parseXml, value, type Xml } from "./xml";

export interface WordPicture {
	bytes: Uint8Array<ArrayBuffer>;
	/** "image/png" */
	type: string;
	name: string;
}
export type LeftOut = "image" | "drawing" | "formula" | "footnote" | "header";

export interface FromWord {
	/** Without the settings. */
	blocks: DocBlock[];
	settings: DocumentProps;
	/** By the `src` that stands in the blocks until they are stored. */
	pictures: Map<string, WordPicture>;
	/** What did not come along as it was, and how often. */
	left: Map<LeftOut, number>;
}

/* --------------------------------- looks ---------------------------------- */

interface Look {
	zh?: string;
	latin?: string;
	/** CSS pixels. */
	size?: number;
	bold?: boolean;
	italic?: boolean;
	underline?: boolean;
	strike?: boolean;
	color?: string;
	bg?: string;
	hidden?: boolean;
}
interface Para {
	align?: string;
	before?: number;
	after?: number;
	/** A multiple, or an exact height in pixels. */
	line?: number;
	exact?: number;
	/** In characters, or in twips. */
	firstChars?: number;
	first?: number;
	left?: number;
	num?: string;
	level?: number;
	outline?: number;
	/** Of `before`: what empty lines above made. */
	room?: number;
	breakBefore?: boolean;
	borders?: string[];
	shade?: string;
}
interface Style {
	name: string;
	base?: string;
	para: Para;
	look: Look;
}

const round = (value: number, to = 100) => Math.round(value * to) / to;
const px = (twips: string | undefined) =>
	twips === undefined ? undefined : round(Number(twips) / 15, 1);
const on = (node: Xml | undefined) =>
	node && !["0", "false", "off", "none"].includes(node.attrs["w:val"]);
const HIGHLIGHT: Record<string, string> = {
	yellow: "#ffff00",
	green: "#00ff00",
	cyan: "#00ffff",
	magenta: "#ff00ff",
	blue: "#0000ff",
	red: "#ff0000",
	darkBlue: "#000080",
	darkCyan: "#008080",
	darkGreen: "#008000",
	darkMagenta: "#800080",
	darkRed: "#800000",
	darkYellow: "#808000",
	darkGray: "#808080",
	lightGray: "#c0c0c0",
	black: "#000000",
};
const hex = (color: string | undefined) =>
	color && /^[\da-f]{6}$/i.test(color) ? `#${color.toLowerCase()}` : undefined;
const MONO = /^(?:consolas|courier(?: new)?|menlo|monaco|.*\bmono\b.*)$/i;

/** Text has that anyway; written down it could not be read in the dark. */
const isBlack = (color: string) =>
	/^(?:([0-3])[\da-f]){3}$/i.test(color) &&
	new Set(color.toLowerCase().match(/../g)).size === 1;

/** Only what is there, so that it can go over what the style says. */
function defined<T extends object>(all: T): T {
	for (const key of Object.keys(all) as (keyof T)[])
		if (all[key] === undefined) delete all[key];
	return all;
}

function readLook(node: Xml | undefined, theme: Record<string, string>): Look {
	if (!node) return {};
	const fonts = child(node, "w:rFonts")?.attrs ?? {};
	const name = (own: string, themed: string) => {
		const found = theme[fonts[`w:${themed}`]] || fonts[`w:${own}`];
		return found && (findFont(found)?.name ?? found);
	};
	const size = Number(value(node, "w:sz"));
	const color = value(node, "w:color");
	const highlight = value(node, "w:highlight");
	const shade = child(node, "w:shd")?.attrs["w:fill"];
	return defined({
		zh: name("eastAsia", "eastAsiaTheme"),
		latin: name("ascii", "asciiTheme"),
		// As the menu of sizes has them: 14 points are 18.67.
		size: size ? round((size * 2) / 3) : undefined,
		bold: on(child(node, "w:b")),
		italic: on(child(node, "w:i")),
		underline: on(child(node, "w:u")),
		strike: on(child(node, "w:strike")) || on(child(node, "w:dstrike")),
		color: color && (isBlack(color) ? "" : (hex(color) ?? "")),
		bg: highlight ? (HIGHLIGHT[highlight] ?? "") : shade && (hex(shade) ?? ""),
		hidden: on(child(node, "w:vanish")),
	});
}

const ALIGN: Record<string, string> = {
	both: "justify",
	distribute: "justify",
	center: "center",
	right: "right",
	end: "right",
	left: "left",
	start: "left",
};
function readPara(node: Xml | undefined): Para {
	if (!node) return {};
	const spacing = child(node, "w:spacing")?.attrs ?? {};
	const indent = child(node, "w:ind")?.attrs ?? {};
	const line = Number(spacing["w:line"]);
	const multiple = !["exact", "atLeast"].includes(spacing["w:lineRule"]);
	const num = child(node, "w:numPr");
	const outline = value(node, "w:outlineLvl");
	const chars = (key: string) =>
		indent[key] === undefined ? undefined : Number(indent[key]) / 100;
	const hanging = indent["w:hanging"];
	const lines = (key: string) =>
		// In hundredths of a line, which is 12 points.
		Number(spacing[key]) ? round(Number(spacing[key]) * 0.16, 1) : undefined;
	return defined({
		align: ALIGN[value(node, "w:jc") ?? ""],
		before: lines("w:beforeLines") ?? px(spacing["w:before"]),
		after: lines("w:afterLines") ?? px(spacing["w:after"]),
		line: line && multiple ? line / 240 : undefined,
		exact: line && !multiple ? line / 15 : line ? 0 : undefined,
		firstChars: Number(indent["w:hangingChars"])
			? -1
			: chars("w:firstLineChars"),
		first: hanging ? -Number(hanging) : num1(indent["w:firstLine"]),
		left: num1(indent["w:left"] ?? indent["w:start"]),
		num: value(num, "w:numId"),
		level: num1(value(num, "w:ilvl")),
		outline: num1(outline),
		breakBefore: on(child(node, "w:pageBreakBefore")),
		borders: child(node, "w:pBdr")
			?.children.filter((side) => on(side))
			.map(({ name }) => name.slice(2)),
		shade: child(node, "w:shd") && hex(child(node, "w:shd")?.attrs["w:fill"]),
	});
}
const num1 = (text: string | undefined) =>
	text === undefined || Number.isNaN(Number(text)) ? undefined : Number(text);

/* --------------------------------- pieces --------------------------------- */

type Role =
	| StyleId
	| "heading4"
	| "heading5"
	| "heading6"
	| "caption"
	| "quote"
	| "callout"
	| "code"
	| "bulleted"
	| "numbered"
	| "todo";

interface Words1 {
	text: string;
	look: Look;
	link?: string;
	/** The bookmark that this is a reference to. */
	to?: string;
}
interface TextPiece {
	kind: "text";
	role: Role;
	para: Para;
	runs: Words1[];
	/** Of a line without words. */
	look?: Look;
	marks: string[];
	/** The number is Word's own. */
	counted?: boolean;
	indent?: number;
	start?: number;
	checked?: boolean;
}
interface PicturePiece {
	kind: "picture";
	src: string;
	alt: string;
	/** Of the width of the text. */
	share?: number;
	align?: string;
}
interface TablePiece {
	kind: "table";
	cells: { runs: Words1[]; align?: string; fill?: string }[][];
	merges: { row: number; col: number; rows: number; cols: number }[];
}
interface BreakPiece {
	kind: "break";
	numbers?: boolean;
}
type Piece =
	| TextPiece
	| PicturePiece
	| TablePiece
	| BreakPiece
	| { kind: "toc"; depth?: number }
	| { kind: "divider" };

const said = (runs: readonly Words1[]) => runs.map(({ text }) => text).join("");
const EACH_HAN = /\p{Script=Han}/gu;
const LATIN = /[A-Za-z0-9]/g;
const count = (text: string, what: RegExp) => text.match(what)?.length ?? 0;

/** The value that most of the text has. */
class Most<T> {
	private readonly all = new Map<string, { value: T; weight: number }>();
	add(value: T, weight: number) {
		if (!weight) return;
		const key = JSON.stringify(value) ?? "";
		const old = this.all.get(key);
		if (old) old.weight += weight;
		else this.all.set(key, { value, weight });
	}
	get value(): T | undefined {
		let best: { value: T; weight: number } | undefined;
		for (const each of this.all.values())
			if (!best || each.weight > best.weight) best = each;
		return best?.value;
	}
}

/** How most of it looks. */
function mostly(runs: Iterable<Words1>): Look {
	const most = {
		zh: new Most<string | undefined>(),
		latin: new Most<string | undefined>(),
		size: new Most<number | undefined>(),
		bold: new Most<boolean>(),
		italic: new Most<boolean>(),
		color: new Most<string>(),
	};
	for (const { text, look } of runs) {
		const length = text.trim().length;
		most.zh.add(look.zh, count(text, EACH_HAN));
		// Code among the words may well have all the Latin letters there are.
		const code = MONO.test(look.latin ?? "") ? 0.001 : 1;
		most.latin.add(look.latin, count(text, LATIN) * code + length * 1e-6);
		most.size.add(look.size, length);
		most.bold.add(Boolean(look.bold), length);
		most.italic.add(Boolean(look.italic), length);
		most.color.add(look.color ?? "", length);
	}
	return {
		zh: most.zh.value,
		latin: most.latin.value,
		size: most.size.value,
		bold: most.bold.value,
		italic: most.italic.value,
		color: most.color.value,
	};
}

/** Lines and the start of the first one, as a style says them. */
function lineOf({ line, exact }: Para, size: number, one: number) {
	const height = exact ? exact / size : (line ?? 1) * one;
	return Math.min(3, Math.max(1, round(height, 20)));
}
const firstOf = ({ first, firstChars, align }: Para, size: number) =>
	// Words in the middle are meant to be there, not two letters beside it.
	align === "center" || align === "right"
		? 0
		: Math.max(0, round(firstChars || (first ?? 0) / (size * 15), 2));

const marksOf = (run: Words1, base: Look): Run => {
	const { look, text } = run;
	const marks: NonNullable<Run["marks"]> = {};
	if (run.link) marks.link = run.link;
	if (MONO.test(look.latin ?? "") && !MONO.test(base.latin ?? ""))
		marks.code = true;
	else {
		const zh = look.zh !== base.zh && count(text, EACH_HAN) > 0;
		const latin = look.latin !== base.latin && count(text, LATIN) > 0;
		const font = [look.latin === look.zh ? undefined : look.latin, look.zh]
			.filter((name) => name && /^[^"',;<>{}\\]+$/.test(name))
			.join(", ");
		if ((zh || latin) && font) marks["x-font"] = font;
	}
	if (look.bold && !base.bold) marks.bold = true;
	if (look.italic && !base.italic) marks.italic = true;
	if (look.strike) marks.strike = true;
	// Links have the color and the line anyway.
	if (!run.link) {
		if (look.underline) marks.underline = true;
		if (look.color && look.color !== base.color) marks.color = look.color;
	}
	if (look.bg && !marks.code && look.bg !== "#ffffff") marks.bg = look.bg;
	if (look.size && base.size && Math.abs(look.size - base.size) > 0.1)
		if (text.trim()) marks.size = `${look.size}px`;
	return Object.keys(marks).length ? { text, marks } : { text };
};
/** Neighbours that look the same are one. */
function joined(runs: Run[]): Run[] {
	const out: Run[] = [];
	for (const run of runs) {
		const last = out.at(-1);
		if (
			last &&
			run.text !== "@" &&
			last.text !== "@" &&
			JSON.stringify(last.marks) === JSON.stringify(run.marks)
		)
			last.text += run.text;
		else out.push({ ...run });
	}
	return out;
}
/** Without so many letters at the start, and the space behind them. */
function without(runs: Words1[], letters: number): Words1[] {
	let left = letters;
	let started = false;
	return runs.flatMap((run) => {
		if (started) return run;
		const cut = Math.min(left, run.text.length);
		left -= cut;
		const text = left
			? ""
			: run.text.slice(cut).replace(/^[\s\u2002\u3000]+/, "");
		if (text) started = true;
		return text ? { ...run, text } : [];
	});
}

/* --------------------------------- numbers -------------------------------- */

interface ListLevel {
	format: string;
	text: string;
	start: number;
}
const CHINESE = /^(?:chinese|ideograph|japanese|taiwanese)/;
const DIGITS = "零一二三四五六七八九";
function counted(n: number, format: string): string {
	if (CHINESE.test(format) && n < 100) {
		const tens = Math.floor(n / 10);
		return `${tens ? `${tens > 1 ? DIGITS[tens] : ""}十` : ""}${n % 10 || !tens ? DIGITS[n % 10] : ""}`;
	}
	if (/Letter$/.test(format)) {
		const letter = String.fromCharCode(97 + ((n - 1) % 26));
		return format.startsWith("upper") ? letter.toUpperCase() : letter;
	}
	return String(n);
}
/** The same number, however its brackets and spaces are typed. */
const bare = (text: string) =>
	text
		.replace(/[\s\u2002\u3000]/g, "")
		.replace(/\(/g, "（")
		.replace(/\)/g, "）")
		.replace(/[．.]$/, "");

const CAPTION =
	/^\s*(图|表|代码|figure|fig\.?|table|listing)\s*((?:[\dA-Z一二三四五六七八九十]+\s*[-.－–—]\s*)*\d+)[\s\u2002\u3000:：.、]*/i;
const kindOf = (word: string): CaptionKind =>
	/^(?:表|table)/i.test(word)
		? "table"
		: /^(?:代码|listing)/i.test(word)
			? "code"
			: "figure";

/* -------------------------------- the file -------------------------------- */

const IMAGES: Record<string, string> = {
	png: "image/png",
	jpg: "image/jpeg",
	jpeg: "image/jpeg",
	gif: "image/gif",
	webp: "image/webp",
	bmp: "image/bmp",
	svg: "image/svg+xml",
};

/** A name of a style, as Word stores it in any language, and what it is here. */
function roleOf(name: string): Role | "toc" | undefined {
	const heading = name.match(/^(?:heading|标题)\s*([1-9])$/i)?.[1];
	if (heading) return `heading${Math.min(6, Number(heading))}` as Role;
	if (/^toc \d$/i.test(name)) return "toc";
	const found: [RegExp, Role][] = [
		[/^(?:title|标题)$/i, "title"],
		[/^(?:subtitle|副标题)$/i, "subtitle"],
		[/^cover line$/i, "info"],
		[/^(?:abstract|摘要)$/i, "abstract"],
		[/^(?:caption|题注)$/i, "caption"],
		[/^(?:intense quote|quote|quote block|引用)$/i, "quote"],
		[/^(?:code|html preformatted|代码)$/i, "code"],
	];
	return found.find(([test]) => test.test(name))?.[1];
}

export function fromDocx(
	bytes: Uint8Array,
	words: Words,
	newId: () => string,
): FromWord {
	const files = unzip(bytes);
	const part = (path: string) => {
		const file = files.get(path);
		return file && parseXml(new TextDecoder().decode(file()));
	};
	const relations = (path: string) =>
		new Map(
			deep(
				part(path.replace(/([^/]+)$/, "_rels/$1.rels")) ?? parseXml(""),
				"Relationship",
			).map(({ attrs }) => [
				attrs.Id,
				{
					kind: attrs.Type?.split("/").at(-1) ?? "",
					external: attrs.TargetMode === "External",
					target: attrs.Target ?? "",
				},
			]),
		);
	const main =
		deep(part("_rels/.rels") ?? parseXml(""), "Relationship")
			.find(({ attrs }) => attrs.Type?.endsWith("/officeDocument"))
			?.attrs.Target?.replace(/^\//, "") ?? "word/document.xml";
	const body = child(child(part(main), "w:document"), "w:body");
	if (!body) throw new Error("This is no Word file");
	const links = relations(main);
	const pathOf = (target: string) =>
		target.startsWith("/")
			? target.slice(1)
			: `${main.slice(0, main.lastIndexOf("/") + 1)}${target}`.replace(
					/[^/]+\/\.\.\//g,
					"",
				);
	const related = (kind: string) => {
		for (const each of links.values())
			if (each.kind === kind) return part(pathOf(each.target));
		return undefined;
	};

	const left: FromWord["left"] = new Map();
	const miss = (what: LeftOut) => left.set(what, (left.get(what) ?? 0) + 1);

	/* fonts of the theme, styles, lists */
	const theme: Record<string, string> = {};
	{
		const file = related("theme") ?? parseXml("");
		for (const [node, name] of [
			["a:majorFont", "major"],
			["a:minorFont", "minor"],
		]) {
			const fonts = deep(file, node)[0];
			const latin = child(fonts, "a:latin")?.attrs.typeface ?? "";
			const zh =
				child(fonts, "a:ea")?.attrs.typeface ||
				all(fonts, "a:font").find(({ attrs }) => attrs.script === "Hans")?.attrs
					.typeface;
			theme[`${name}Ascii`] = latin;
			theme[`${name}HAnsi`] = latin;
			theme[`${name}EastAsia`] = zh ?? "";
		}
	}
	const styles = new Map<string, Style>();
	const sheet = child(related("styles"), "w:styles");
	const usual = child(sheet, "w:docDefaults");
	const lookOfAll = readLook(
		child(child(usual, "w:rPrDefault"), "w:rPr"),
		theme,
	);
	const paraOfAll = readPara(child(child(usual, "w:pPrDefault"), "w:pPr"));
	let normal: string | undefined;
	for (const node of all(sheet, "w:style")) {
		const id = node.attrs["w:styleId"];
		if (
			node.attrs["w:type"] === "paragraph" &&
			["1", "true"].includes(node.attrs["w:default"])
		)
			normal = id;
		styles.set(id, {
			name: value(node, "w:name") ?? "",
			base: value(node, "w:basedOn"),
			para: readPara(child(node, "w:pPr")),
			look: readLook(child(node, "w:rPr"), theme),
		});
	}
	/** From the one it is based on last to itself first. */
	const chain = (id: string | undefined) => {
		const out: Style[] = [];
		for (let at = id; at && out.length < 20; ) {
			const style = styles.get(at);
			if (!style || out.includes(style)) break;
			out.push(style);
			at = style.base;
		}
		return out;
	};
	const settled = new Map<
		string,
		{ para: Para; look: Look; role: Role | "toc" }
	>();
	const styleFor = (id: string | undefined) => {
		const key = id !== undefined && styles.has(id) ? id : (normal ?? "");
		let found = settled.get(key);
		if (!found) {
			const from = chain(key);
			found = {
				para: Object.assign(
					{},
					paraOfAll,
					...from.map(({ para }) => para).reverse(),
				),
				look: Object.assign(
					{ size: 13.33 },
					lookOfAll,
					...from.map(({ look }) => look).reverse(),
				),
				role: from.map(({ name }) => roleOf(name)).find(Boolean) ?? "body",
			};
			settled.set(key, found);
		}
		return found;
	};

	const lists = new Map<
		string,
		{ key: string; levels: ListLevel[]; starts: Map<number, number> }
	>();
	{
		const file = child(related("numbering"), "w:numbering");
		const abstract = new Map(
			all(file, "w:abstractNum").map((node) => [
				node.attrs["w:abstractNumId"],
				all(node, "w:lvl").map((level) => ({
					format: value(level, "w:numFmt") ?? "decimal",
					text: value(level, "w:lvlText") ?? "",
					start: Number(value(level, "w:start") ?? 1),
				})),
			]),
		);
		for (const node of all(file, "w:num")) {
			const id = node.attrs["w:numId"];
			const base = value(node, "w:abstractNumId") ?? "";
			const starts = new Map(
				all(node, "w:lvlOverride").flatMap((each) => {
					const start = value(each, "w:startOverride");
					return start === undefined
						? []
						: [[Number(each.attrs["w:ilvl"]), Number(start)] as const];
				}),
			);
			lists.set(id, {
				// Lists of one kind count on, unless they say where they start.
				key: starts.size ? `n${id}` : `a${base}`,
				levels: abstract.get(base) ?? [],
				starts,
			});
		}
	}
	const counts = new Map<string, number[]>();
	const next = (id: string, level: number) => {
		const list = lists.get(id);
		const how = list?.levels[level];
		if (!list || !how) return undefined;
		let now = counts.get(list.key);
		if (!now) {
			now = [];
			counts.set(list.key, now);
		}
		for (let i = 0; i <= level; i++) {
			const start = list.starts.get(i) ?? list.levels[i]?.start ?? 1;
			if (i === level) now[i] = (now[i] ?? start - 1) + 1;
			else now[i] ??= start;
		}
		now.length = level + 1;
		const text = how.text.replace(/%(\d)/g, (_, k) =>
			counted(now[k - 1] ?? 1, list.levels[k - 1]?.format ?? "decimal"),
		);
		return { ...how, n: now[level], text, pattern: how.text };
	};

	const notes = new Map<string, string>();
	for (const [kind, tag] of [
		["footnotes", "w:footnote"],
		["endnotes", "w:endnote"],
	])
		for (const node of all(child(related(kind), `w:${kind}`), tag))
			notes.set(
				`${tag}${node.attrs["w:id"]}`,
				deep(node, "w:t")
					.map(({ text }) => text)
					.join("")
					.trim(),
			);

	/* the paper */
	const sections = [
		...deep(body, "w:sectPr").filter((node) => !body.children.includes(node)),
		...all(body, "w:sectPr"),
	];
	const paper = sections.at(-1);
	const size = child(paper, "w:pgSz")?.attrs ?? {};
	const margin = child(paper, "w:pgMar")?.attrs ?? {};
	const wide = Number(size["w:w"]) || 11906;
	const high = Number(size["w:h"]) || 16838;
	const sides = [margin["w:left"], margin["w:right"]].map(
		(each) => Number(each ?? 1797) || 0,
	);
	const room = Math.max(1440, wide - sides[0] - sides[1]);

	/* ------------------------------- reading -------------------------------- */

	const pictures: FromWord["pictures"] = new Map();
	const picture = (id: string | undefined, about = ""): PicturePiece | null => {
		const link = id === undefined ? undefined : links.get(id);
		if (!link) return null;
		// What Word writes there by itself says nothing.
		const alt =
			/^(?:(?:图片|picture|image|img)[\s_-]*\d*|.*[\\/].*|.*\.(?:png|jpe?g|gif|bmp|webp))$/i.test(
				about.trim(),
			)
				? ""
				: about.replace(/\s+/g, " ").trim();
		if (link.external)
			return /^https?:/i.test(link.target)
				? { kind: "picture", src: link.target, alt }
				: null;
		const path = pathOf(link.target);
		const name = path.split("/").at(-1) ?? "";
		const type = IMAGES[name.split(".").at(-1)?.toLowerCase() ?? ""];
		const file = files.get(path);
		if (!type || !file) return null;
		const src = `word:${path}`;
		if (!pictures.has(src)) pictures.set(src, { bytes: file(), type, name });
		return { kind: "picture", src, alt };
	};

	let frame = false;
	let section = 0;
	/** Names that stand between two paragraphs belong to the next. */
	let waiting: string[] = [];
	interface Field {
		code: string;
		result: boolean;
		toc?: boolean;
		words?: Words1;
		link?: string;
	}
	/** They go on over the ends of paragraphs. */
	const fields: Field[] = [];
	const inToc = () => fields.some(({ toc }) => toc);

	type Inside =
		| Words1
		| Exclude<Piece, TextPiece>
		| { kind: "box"; nodes: Xml[] };

	/** What is in a paragraph, in order. */
	function insideOf(node: Xml, base: Look) {
		const out: Inside[] = [];
		const marks: string[] = [];
		let seq = false;
		let touched = inToc();
		/** In a link to a place: what is in it belongs to that one reference. */
		let anchored = false;
		const put = (text: string, look: Look, link?: string, to?: Words1) => {
			if (!text || look.hidden || inToc()) return;
			if (fields.some(({ result }) => !result)) return;
			const words = to ?? fields.find((field) => field.words)?.words;
			if (words) {
				// All of it is what the reference says.
				words.text += text;
				return;
			}
			const own = link ?? fields.find((field) => field.link)?.link;
			out.push({ text, look, ...(own && { link: own }) });
		};
		const start = (field: Field, look: Look) => {
			field.result = true;
			const { code } = field;
			const toc = code.match(/^\s*TOC\b/i);
			if (toc) {
				field.toc = true;
				touched = true;
				const depth = Number(code.match(/\\o\s*"?\d-(\d)/)?.[1]);
				out.push({
					kind: "toc",
					...(depth && depth !== 3 ? { depth: Math.min(6, depth) } : {}),
				});
			}
			if (/^\s*SEQ\b/i.test(code)) seq = true;
			const to =
				code.match(/^\s*REF\s+"?([^\s"]+)/i)?.[1] ??
				code.match(/^\s*HYPERLINK\s+\\l\s+"([^"]+)"/i)?.[1];
			const url = code.match(/^\s*HYPERLINK\s+"([^"]+)"/i)?.[1];
			if (to && !inToc() && !anchored && !fields.some(({ words }) => words)) {
				field.words = { text: "", look, to };
				out.push(field.words);
			} else if (url && /^(?:https?:|mailto:)/i.test(url)) field.link = url;
		};
		const walk = (nodes: Xml[], link?: string, to?: Words1) => {
			for (const each of nodes) {
				switch (each.name) {
					case "w:r": {
						const props = child(each, "w:rPr");
						const style = value(props, "w:rStyle");
						const look: Look = Object.assign(
							{},
							base,
							...(style
								? chain(style)
										.map((one) => one.look)
										.reverse()
								: []),
							readLook(props, theme),
						);
						run(each.children, look, link, to);
						break;
					}
					case "w:hyperlink": {
						const url = links.get(each.attrs["r:id"])?.target;
						const anchor = each.attrs["w:anchor"];
						if (anchor && !url && !inToc()) {
							const words = { text: "", look: base, to: anchor };
							out.push(words);
							anchored = true;
							walk(each.children, undefined, words);
							anchored = false;
						} else
							walk(
								each.children,
								url && /^(?:https?:|mailto:)/i.test(url) ? url : link,
								to,
							);
						break;
					}
					case "w:fldSimple": {
						const field: Field = {
							code: each.attrs["w:instr"] ?? "",
							result: false,
						};
						fields.push(field);
						start(field, base);
						walk(each.children, link, to);
						fields.pop();
						break;
					}
					case "w:bookmarkStart":
						marks.push(each.attrs["w:name"]);
						break;
					case "w:ins":
					case "w:moveTo":
					case "w:smartTag":
					case "w:customXml":
					case "w:dir":
					case "w:bdo":
						walk(each.children, link, to);
						break;
					case "w:sdt":
						walk(child(each, "w:sdtContent")?.children ?? [], link, to);
						break;
					case "m:oMathPara":
					case "m:oMath":
						miss("formula");
						put(
							deep(each, "m:t")
								.map(({ text }) => text)
								.join(""),
							base,
							link,
							to,
						);
						break;
				}
			}
		};
		const draw = (node: Xml): boolean => {
			const extent = deep(node, "wp:extent")[0]?.attrs;
			const about = deep(node, "wp:docPr")[0]?.attrs.descr;
			const found = [
				...deep(node, "a:blip").map(({ attrs }) =>
					picture(attrs["r:embed"] ?? attrs["r:link"], about),
				),
				...deep(node, "v:imagedata").map(({ attrs }) =>
					picture(attrs["r:id"], attrs["o:title"]),
				),
			].filter((each) => each !== null);
			const width = Number(extent?.cx) / 635;
			for (const each of found)
				out.push({
					...each,
					...(width && found.length === 1
						? { share: Math.min(1, width / room) }
						: {}),
				});
			const boxes = deep(node, "w:txbxContent");
			for (const box of boxes) out.push({ kind: "box", nodes: box.children });
			return found.length + boxes.length > 0;
		};
		const run = (nodes: Xml[], look: Look, link?: string, to?: Words1) => {
			for (const each of nodes) {
				switch (each.name) {
					case "w:t":
						put(each.text, look, link, to);
						break;
					case "w:tab":
					case "w:ptab":
						put("\t", look, link, to);
						break;
					case "w:cr":
						put("\n", look, link, to);
						break;
					case "w:br":
						if (each.attrs["w:type"] === "page") out.push({ kind: "break" });
						else if (each.attrs["w:type"] !== "column")
							put("\n", look, link, to);
						break;
					case "w:noBreakHyphen":
						put("-", look, link, to);
						break;
					case "w:sym": {
						// Letters of a font of signs: only those that others have too.
						const code = Number.parseInt(each.attrs["w:char"] ?? "", 16) & 0xff;
						const sign: Record<number, string> = {
							254: "☑",
							168: "☐",
							82: "☑",
							252: "✓",
							251: "✗",
							224: "→",
						};
						put(sign[code] ?? "", look, link, to);
						break;
					}
					case "w:footnoteReference":
					case "w:endnoteReference": {
						const note = notes.get(
							`${each.name.replace("Reference", "")}${each.attrs["w:id"]}`,
						);
						if (note) {
							miss("footnote");
							put(`（${note}）`, base, undefined, to);
						}
						break;
					}
					case "w:fldChar": {
						const type = each.attrs["w:fldCharType"];
						if (type === "begin") fields.push({ code: "", result: false });
						else if (type === "separate") {
							const field = fields.at(-1);
							if (field) start(field, look);
						} else if (type === "end") fields.pop();
						break;
					}
					case "w:instrText": {
						const field = fields.at(-1);
						if (field && !field.result) field.code += each.text;
						break;
					}
					case "mc:AlternateContent": {
						// The same twice, for a new Word and an old one.
						const [first, second] = [
							child(each, "mc:Choice"),
							child(each, "mc:Fallback"),
						];
						if (!(first && draw(first)) && !(second && draw(second)))
							miss("drawing");
						break;
					}
					case "w:drawing":
					case "w:pict":
					case "w:object":
						if (deep(each, "v:rect").some(({ attrs }) => attrs["o:hr"]))
							out.push({ kind: "divider" });
						else if (!draw(each))
							miss(
								deep(each, "a:blip").length || deep(each, "v:imagedata").length
									? "image"
									: "drawing",
							);
						break;
				}
			}
		};
		walk(node.children);
		return { out, marks, seq, touched: touched || inToc() };
	}

	function paragraph(node: Xml): Piece[] {
		const props = child(node, "w:pPr");
		const style = styleFor(value(props, "w:pStyle"));
		const para: Para = { ...style.para, ...readPara(props) };
		// What a paragraph says of its lines goes together.
		const pieces: Piece[] = [];
		if (para.breakBefore) pieces.push({ kind: "break" });
		const { out, marks, seq, touched } = insideOf(node, style.look);
		marks.push(...waiting);
		waiting = [];

		let role: Role = style.role === "toc" ? "body" : style.role;
		if (role === "body" && para.outline !== undefined && para.outline < 9)
			role = `heading${Math.min(6, para.outline + 1)}` as Role;
		let indent = 0;
		let start: number | undefined;
		let counted = seq;
		const full = said(out.flatMap((each) => ("text" in each ? each : [])));
		let prefix = "";
		if (para.num && para.num !== "0" && full.trim()) {
			const level = Math.min(8, para.level ?? 0);
			const own = next(para.num, level);
			if (role.startsWith("heading")) counted = Boolean(own?.text);
			else if (own?.format === "bullet") {
				role = "bulleted";
				indent = level;
			} else if (own && own.format !== "none") {
				if (
					/^[（(]?%\d[.)）、．]?$/.test(own.pattern) &&
					!CHINESE.test(own.format)
				) {
					role = "numbered";
					indent = level;
					start = own.n;
				} else prefix = own.text;
			}
		}
		if (role === "body" && para.shade === CALLOUT) role = "callout";

		const text = (runs: Words1[]): TextPiece => ({
			kind: "text",
			role,
			para,
			runs,
			marks: [],
			...(counted && { counted }),
			...(indent && { indent }),
			...(start !== undefined && { start }),
		});
		let runs: Words1[] = [];
		let first: TextPiece | undefined;
		const flush = () => {
			if (!said(runs).trim() && !runs.some(({ to }) => to)) runs = [];
			if (!runs.length) return;
			if (prefix && !first)
				runs = [{ text: prefix, look: style.look }, ...runs];
			const piece = text(runs);
			first ??= piece;
			pieces.push(piece);
			runs = [];
		};
		for (const each of out) {
			if ("text" in each) {
				runs.push(each);
				continue;
			}
			flush();
			if (each.kind === "box") pieces.push(...read(each.nodes));
			else if (each.kind === "picture")
				pieces.push({ ...each, align: para.align });
			else pieces.push(each);
		}
		flush();
		if (first) first.marks = marks;
		else waiting = marks;
		if (!pieces.length && !touched)
			pieces.push(
				para.borders?.length && !para.borders.includes("left")
					? { kind: "divider" }
					: { ...text([]), role: "body", look: style.look },
			);

		// The end of a section: whatever is next has a page of its own.
		if (child(props, "w:sectPr")) {
			section++;
			const after = sections[section];
			const start = child(after, "w:pgNumType")?.attrs["w:start"];
			const last = pieces.at(-1);
			if (last?.kind === "text" && !last.runs.length) pieces.pop();
			if (value(after, "w:type") !== "continuous")
				pieces.push({
					kind: "break",
					...(start !== undefined && { numbers: true }),
				});
		}
		return pieces;
	}

	function table(node: Xml): Piece[] {
		const rows = all(node, "w:tr").map((row) =>
			row.children.flatMap((each) =>
				each.name === "w:tc"
					? each
					: each.name === "w:sdt"
						? all(child(each, "w:sdtContent"), "w:tc")
						: [],
			),
		);
		const cells = rows.flat();
		const blocks = (cell: Xml) =>
			cell.children.filter(({ name }) => name === "w:p" || name === "w:tbl");
		// One column that holds more than words: only a frame around the text.
		if (rows.every((row) => row.length <= 1)) {
			const holds = cells.flatMap(blocks);
			const more =
				holds.length > cells.length * 3 ||
				holds.some(
					(each) =>
						each.name === "w:tbl" ||
						deep(each, "w:drawing").length > 0 ||
						styleFor(value(child(each, "w:pPr"), "w:pStyle")).role.startsWith(
							"heading",
						),
				);
			if (more) {
				if (
					holds.some((each) =>
						styleFor(value(child(each, "w:pPr"), "w:pStyle")).role.startsWith(
							"heading",
						),
					)
				)
					frame = true;
				return cells.flatMap((cell) => read(cell.children));
			}
		}

		const grid: TablePiece["cells"] = [];
		const merges: TablePiece["merges"] = [];
		const beside: Piece[] = [];
		/** The merged cell that goes on downwards, by column. */
		const down = new Map<number, TablePiece["merges"][number]>();
		rows.forEach((row, r) => {
			const line: TablePiece["cells"][number] = [];
			for (const cell of row) {
				const props = child(cell, "w:tcPr");
				const span = Math.min(63, Number(value(props, "w:gridSpan")) || 1);
				const merge = child(props, "w:vMerge");
				const at = line.length;
				const inside = read(cell.children);
				const texts = inside.filter((each) => each.kind === "text");
				beside.push(...inside.filter(({ kind }) => kind === "picture"));
				const runs = inside.flatMap((each) => {
					const own =
						each.kind === "text"
							? each.runs
							: each.kind === "table"
								? each.cells
										.flat()
										.flatMap((one) => [...one.runs, { text: " ", look: {} }])
								: [];
					return own.length ? [{ text: "\n", look: {} }, ...own] : [];
				});
				const fill = hex(child(props, "w:shd")?.attrs["w:fill"]);
				const goesOn = merge && merge.attrs["w:val"] !== "restart";
				const above = down.get(at);
				if (goesOn && above) above.rows = r - above.row + 1;
				else {
					const area = { row: r, col: at, rows: 1, cols: span };
					merges.push(area);
					down.set(at, area);
				}
				line.push({
					runs: goesOn && above ? [] : runs.slice(1),
					align: texts[0]?.para.align,
					fill: fill === "#ffffff" ? undefined : fill,
				});
				for (let i = 1; i < span; i++) line.push({ runs: [], fill });
			}
			grid.push(line);
		});
		const width = Math.max(0, ...grid.map((row) => row.length));
		for (const row of grid) while (row.length < width) row.push({ runs: [] });
		const empty = grid.every((row) => row.every(({ runs }) => !runs.length));
		// Only there to have pictures side by side.
		if (!width || (empty && beside.length)) return beside;
		return [
			{
				kind: "table",
				cells: grid,
				merges: merges.filter(({ rows, cols }) => rows * cols > 1),
			},
			...beside,
		];
	}

	function read(nodes: Xml[]): Piece[] {
		return nodes.flatMap((node): Piece[] => {
			switch (node.name) {
				case "w:p":
					return paragraph(node);
				case "w:tbl":
					return table(node);
				case "w:sdt":
					return read(child(node, "w:sdtContent")?.children ?? []);
				case "w:ins":
				case "w:moveTo":
				case "w:customXml":
				case "w:smartTag":
					return read(node.children);
				case "w:bookmarkStart":
					waiting.push(node.attrs["w:name"]);
					return [];
				default:
					return [];
			}
		});
	}

	const pieces = tidy(read(body.children));
	guessCover(pieces);
	readCode(pieces);
	readTodos(pieces);

	/* ------------------------------ the settings ----------------------------- */

	const rules: Record<string, StyleRule> = {};
	const looks = new Map<Role, Look>();
	const paras = new Map<Role, { align: string; line: number }>();
	const texts = pieces.filter((piece) => piece.kind === "text");
	const one = oneLine(texts.some(({ runs }) => HAN.test(said(runs))));
	for (const role of ["body", ...Object.keys(STYLES).slice(1)] as StyleId[]) {
		const own = texts.filter((piece) => piece.role === role);
		// A document of nothing but lists has a text as well.
		const from =
			role === "body" && !own.some(({ runs }) => runs.length)
				? texts.filter(({ role }) => LISTS.has(role))
				: own;
		if (!from.length) continue;
		const look = mostly(from.flatMap(({ runs }) => runs));
		const size = look.size ?? 16;
		const most = {
			align: new Most<string>(),
			line: new Most<number>(),
			first: new Most<number>(),
			before: new Most<number>(),
			after: new Most<number>(),
		};
		for (const { para, runs } of from) {
			const weight = said(runs).trim().length;
			most.align.add(para.align ?? "left", weight);
			most.line.add(lineOf(para, size, one), weight);
			most.first.add(firstOf(para, size), weight);
			most.before.add(para.before ?? 0, weight);
			most.after.add(para.after ?? 0, weight);
		}
		const align = most.align.value ?? "left";
		const line = most.line.value ?? one;
		const first = most.first.value ?? 0;
		looks.set(role, look);
		paras.set(role, { align, line });
		const usual: StyleRule = STYLES[role];
		const base = looks.get("body");
		const font = defined({
			zh: look.zh,
			latin: look.latin === look.zh ? undefined : look.latin,
		});
		const other =
			role === "body" ||
			(look.zh && look.zh !== base?.zh) ||
			(look.latin && look.latin !== base?.latin);
		const isHeavy = role !== "body" && !["info", "abstract"].includes(role);
		rules[role] = defined({
			font: other && Object.keys(font).length ? font : undefined,
			size: look.size === usual.size ? undefined : look.size,
			weight:
				isHeavy && role !== "subtitle"
					? look.bold
						? undefined
						: 400
					: look.bold && role !== "body"
						? 700
						: undefined,
			italic: look.italic || undefined,
			color: look.color || undefined,
			align:
				align === alignOf(undefined, role)
					? undefined
					: (align as StyleRule["align"]),
			lineHeight: line,
			firstLine: first === (usual.firstLine ?? 0) ? undefined : first,
			before: most.before.value,
			after: most.after.value,
		});
	}

	const settings: DocumentProps = {};
	if (Object.keys(rules).length) settings.styles = rules;
	const setup = readPaper();
	if (Object.keys(setup).length) settings.page = setup;

	function readPaper(): PageSetup {
		const mm = (twips: number) => (twips * 25.4) / 1440;
		const landscape = wide > high;
		const short = mm(Math.min(wide, high));
		const long = mm(Math.max(wide, high));
		const off = (one: readonly number[], a: number, b: number) =>
			Math.abs(one[0] - a) + Math.abs(one[1] - b);
		const nearest = <K extends string>(
			from: Record<K, readonly [number, number]>,
			a: number,
			b: number,
		) =>
			(Object.keys(from) as K[]).reduce((best, each) =>
				off(from[each], a, b) < off(from[best], a, b) ? each : best,
			);
		const kind: Paper = nearest(PAPERS, short, long);
		const side = mm((sides[0] + sides[1]) / 2);
		const top = mm(Number(margin["w:top"] ?? 1440));
		const margins = landscape
			? nearest(MARGINS, side, top)
			: nearest(MARGINS, top, side);
		/** Its own, or that of the section before. */
		const hanging = (what: string) => {
			for (const each of [...sections].reverse()) {
				const found = all(each, `w:${what}Reference`).find(
					({ attrs }) => attrs["w:type"] === "default",
				);
				const target = found && links.get(found.attrs["r:id"])?.target;
				if (target) return part(pathOf(target));
			}
			return undefined;
		};
		const footer = hanging("footer");
		const code = footer
			? [
					...deep(footer, "w:instrText").map(({ text }) => text),
					...deep(footer, "w:fldSimple").map(({ attrs }) => attrs["w:instr"]),
				].join(" ")
			: "";
		const beside = footer
			? deep(footer, "w:t")
					.map(({ text }) => text)
					.join("")
			: "";
		const header = hanging("header");
		const top1 = header
			? deep(header, "w:t")
					.map(({ text }) => text)
					.join("")
					.trim()
			: "";
		const title = texts.find(({ role }) => role === "title");
		const isTitle = title && bare(said(title.runs)) === bare(top1);
		if (top1 && !isTitle) miss("header");
		return defined({
			paper: kind === "A4" ? undefined : kind,
			landscape: landscape || undefined,
			margin: margins === "normal" ? undefined : margins,
			footer: !/\bPAGE\b/.test(code)
				? "none"
				: /\b(?:NUM|SECTION)PAGES\b/.test(code)
					? "total"
					: /第|page/i.test(beside)
						? "word"
						: undefined,
			header: isTitle || undefined,
			frame: frame || undefined,
		} as PageSetup);
	}

	/* -------------------------------- the blocks ------------------------------ */

	/** By bookmark: what a reference can go to. */
	const make = (typed: boolean) => {
		const places = new Map<string, DocBlock>();
		const blocks: DocBlock[] = [];
		/** Captions whose number was typed: it may be another one here. */
		const numbers: { block: DocBlock; number: string }[] = [];
		const open: { block: DocBlock; runs: Words1[]; base: Look }[] = [];
		const add = (
			type: string,
			props: DocBlock["props"],
			runs?: Words1[],
			base: Look = {},
		) => {
			const block: DocBlock = {
				id: newId(),
				type,
				props: defined(props),
				...(runs && { content: [] }),
			};
			if (runs) open.push({ block, runs, base });
			blocks.push(block);
			return block;
		};
		const near = (at: number, by: 1 | -1) => {
			for (let i = at + by; pieces[i]; i += by) {
				const piece = pieces[i];
				if (piece.kind !== "text" || piece.runs.length) return piece.kind;
			}
			return undefined;
		};
		const body = looks.get("body") ?? {};
		pieces.forEach((piece, at) => {
			switch (piece.kind) {
				case "break":
					add("pagebreak", { numbers: piece.numbers });
					return;
				case "toc":
					add("toc", { depth: piece.depth });
					return;
				case "divider":
					add("divider", {});
					return;
				case "picture": {
					const width = piece.share && Math.round(piece.share * 100);
					add("image", {
						src: piece.src,
						alt: piece.alt,
						caption: piece.alt ? "" : undefined,
						width: width ? Math.max(1, width) : undefined,
						align:
							piece.align === "center"
								? undefined
								: piece.align === "right"
									? "right"
									: "left",
					});
					return;
				}
				case "table":
					addTable(piece, add, open);
					return;
			}
			const { role, runs, para } = piece;
			const props: DocBlock["props"] = {};
			let words = runs;
			const text = said(runs);
			const caption = text.length < 120 && text.match(CAPTION);
			const kind = caption ? kindOf(caption[1]) : "figure";
			const beside = [near(at, -1), near(at, 1)].includes(
				kind === "table" ? "table" : "picture",
			);
			if (
				caption &&
				(piece.counted ||
					(typed && (role === "caption" || (role === "body" && beside))))
			) {
				words = without(runs, caption[0].length);
				const block = add("caption", { kind }, words, mostly(words));
				if (!piece.counted) numbers.push({ block, number: caption[2] });
				for (const name of piece.marks) places.set(name, block);
				return;
			}
			const last = blocks.at(-1);
			if (
				role === "caption" &&
				!caption &&
				last?.type === "image" &&
				!last.props.caption
			) {
				last.props.caption = text.trim();
				return;
			}
			let type = "paragraph";
			let base = body;
			const level = role.match(/^heading(\d)$/)?.[1];
			const known = looks.get(role);
			if (level) {
				type = "heading";
				props.level = Number(level);
				base = known ?? { ...mostly(runs), bold: true };
			} else if (LISTS.has(role)) {
				type = role;
				if (piece.indent) props.indent = piece.indent;
				if (role === "todo") props.checked = Boolean(piece.checked);
				const before = blocks.at(-1);
				if (
					role === "numbered" &&
					piece.start !== 1 &&
					!(before && LISTS.has(before.type))
				)
					props.start = piece.start;
			} else if (role === "code") {
				add("code", { language: "", code: text });
				return;
			} else if (role === "quote" || role === "callout") {
				type = role;
				base = mostly(runs);
			} else if (role === "caption") {
				props.align = "center";
			} else if (role !== "body") {
				props.style = role;
				base = known ?? {};
			}
			const like = paras.get(role as StyleId);
			if (like && runs.length) {
				const align = para.align ?? "left";
				if (align !== like.align) props.align = align;
				const line = lineOf(para, looks.get(role)?.size ?? 16, one);
				if (line !== like.line) props.lineHeight = line;
			}
			const block = add(type, props, words, base);
			for (const name of piece.marks) places.set(name, block);
		});
		// Now that every place is known.
		for (const { block, runs, base } of open)
			block.content = content(runs, base, places);
		return { blocks, numbers };
	};

	const content = (
		runs: Words1[],
		base: Look,
		places: Map<string, DocBlock>,
	): Run[] => {
		const out: Run[] = [];
		runs.forEach((run) => {
			const place = run.to !== undefined ? places.get(run.to) : undefined;
			if (!place || !["heading", "caption"].includes(place.type)) {
				const text = run.text.replace(/\t/g, "\u2003");
				if (text) out.push(marksOf({ ...run, text }, base));
				return;
			}
			const kind =
				place.type === "heading"
					? "sec"
					: { figure: "fig", table: "tab", code: "code" }[
							place.props.kind as CaptionKind
						];
			place.props.label ??= `${kind}:${newId().slice(-6).toLowerCase()}`;
			out.push({
				text: "@",
				marks: { link: referenceTo(place.props.label) },
			});
		});
		// "第 1 节" is what a reference says already.
		for (let i = 0; i < out.length; i++) {
			const label = out[i].marks?.link;
			if (out[i].text !== "@" || !label?.startsWith(referenceTo("sec:")))
				continue;
			const before = out[i - 1];
			const after = out[i + 1];
			if (/第\s*$/.test(before?.text ?? "") && /^\s*[章节]/.test(after?.text)) {
				before.text = before.text.replace(/第\s*$/, "");
				after.text = after.text.replace(/^\s*[章节]\s*/, "");
			}
		}
		return joined(out.filter(({ text }) => text));
	};

	function addTable(
		{ cells, merges }: TablePiece,
		add: (type: string, props: DocBlock["props"]) => DocBlock,
		open: { block: DocBlock; runs: Words1[]; base: Look }[],
	) {
		const base = mostly(
			cells.slice(1).flatMap((row) => row.flatMap(({ runs }) => runs)),
		);
		// The first row is heavy anyway.
		const top = { ...mostly(cells[0].flatMap(({ runs }) => runs)), bold: true };
		const rows = cells.map((row, r) =>
			row.map(({ runs }) => {
				const cell: DocBlock = { id: "", type: "cell", props: {}, content: [] };
				open.push({ block: cell, runs, base: r ? base : top });
				return cell;
			}),
		);
		const align = cells[0].map((_, c) => {
			const most = new Most<string>();
			for (const row of cells.slice(1))
				if (row[c].runs.length) most.add(row[c].align ?? "left", 1);
			return most.value === "center" || most.value === "right"
				? most.value
				: null;
		});
		const fills: {
			row: number;
			col: number;
			rows: number;
			cols: number;
			color: string;
		}[] = [];
		cells.forEach((row, r) => {
			row.forEach(({ fill }, c) => {
				if (!fill) return;
				const last = fills.at(-1);
				if (
					last?.row === r &&
					last.color === fill &&
					last.col + last.cols === c
				)
					last.cols++;
				else fills.push({ row: r, col: c, rows: 1, cols: 1, color: fill });
			});
		});
		const props: DocBlock["props"] = {
			align,
			merges: merges.length ? merges : undefined,
			fills: fills.length ? fills : undefined,
		};
		const block = add("table", props);
		// Read when it is asked for: the words are filled in at the end.
		Object.defineProperty(block.props, "rows", {
			enumerable: true,
			configurable: true,
			get: () => rows.map((row) => row.map(({ content }) => content)),
		});
	}

	let { blocks, numbers } = make(true);
	numberHeadings();
	const same = () => {
		const { numbers: own } = createResolver()(
			blocks,
			settings.numbering ?? {},
			words,
		);
		return numbers.every(
			({ block, number }) =>
				own.get(block.id)?.match(/[\dA-Z]+(?:-\d+)?$/)?.[0] ===
				number.replace(/\s*[-.－–—]\s*/g, "-"),
		);
	};
	// Rather the number that was typed than another one.
	if (numbers.length && !same()) {
		({ blocks } = make(false));
		numberHeadings();
	}
	for (const block of blocks)
		if (block.type === "table")
			Object.defineProperty(block.props, "rows", {
				enumerable: true,
				configurable: true,
				writable: true,
				value: block.props.rows,
			});
	return { blocks, settings, pictures, left };

	/** Numbers that Word counts, or that were typed just as they would be counted. */
	function numberHeadings() {
		const own = texts.filter(
			({ role, runs }) => role.startsWith("heading") && runs.length,
		);
		const headings = blocks.filter(({ type }) => type === "heading");
		if (!headings.length || own.length !== headings.length) return;
		const levelOf = (block: DocBlock) => Number(block.props.level);
		if (own.some(({ counted }) => counted)) {
			const listed = own.filter(({ counted }) => counted);
			const from = Math.min(
				...listed.map(({ role }) => Number(role.slice(-1))),
			);
			const { para } = listed.find(
				({ role }) => Number(role.slice(-1)) === from,
			) as TextPiece;
			const how = lists.get(para.num ?? "")?.levels[para.level ?? 0];
			const format = !how
				? undefined
				: /^第%\d章/.test(how.text)
					? "chapter"
					: CHINESE.test(how.format)
						? "chinese"
						: undefined;
			settings.numbering = defined({
				headings: true,
				from: from > 1 ? 2 : undefined,
				format,
			} as Numbering);
			headings.forEach((block, i) => {
				if (!own[i].counted && levelOf(block) >= Math.min(2, from))
					block.props.number = false;
			});
			return;
		}
		const typed = headings.map((block) => bare(textOf(block)));
		const isTyped = headings.map((block) =>
			/^\s*(?:\d|第\s*[\d一二三四五六七八九十]+\s*[章节]|[一二三四五六七八九十]+[、.．\s\u3000]|[（(][\d一二三四五六七八九十]+[)）])/.test(
				textOf(block),
			),
		);
		for (const from of [1, 2])
			for (const format of ["chinese", "chapter", undefined] as const) {
				const tried = headings.map((block, i) => ({
					...block,
					props: {
						...block.props,
						...(!isTyped[i] && { number: false }),
					},
				}));
				const numbering = defined({
					headings: true,
					from: from > 1 ? from : undefined,
					format,
				} as Numbering);
				const { numbers } = createResolver()(tried, numbering, words);
				const cuts = headings.map((block, i) => {
					if (!isTyped[i]) return 0;
					const number = bare(numbers.get(block.id) ?? "");
					const rest = typed[i].slice(number.length);
					// "1.1" is not where "1.10" is.
					if (
						!number ||
						!typed[i].startsWith(number) ||
						/^[\d.．]*\d/.test(rest)
					)
						return -1;
					const full = textOf(block);
					let at = 0;
					for (let seen = 0; seen < number.length; at++)
						if (!/[\s\u2002\u3000]/.test(full[at])) seen++;
					return (
						at +
						(full.slice(at).match(/^[.．、\s\u2002\u3000]*/)?.[0].length ?? 0)
					);
				});
				if (cuts.includes(-1) || cuts.filter(Boolean).length < 2) continue;
				settings.numbering = numbering;
				headings.forEach((block, i) => {
					if (tried[i].props.number === false && levelOf(block) >= from)
						block.props.number = false;
					let cut = cuts[i];
					block.content = (block.content ?? []).flatMap((run) => {
						const text = run.text.slice(cut);
						cut = Math.max(0, cut - run.text.length);
						return text ? { ...run, text } : [];
					});
				});
				return;
			}
	}
}

const LISTS = new Set<string>(["bulleted", "numbered", "todo"]);
/** What the export draws behind one. */
const CALLOUT = "#eff5ff";

/**
 * Without empty lines, which Markdown does not have; above a title they become
 * the space there. And with one break at a time.
 */
function tidy(pieces: Piece[]): Piece[] {
	const out: Piece[] = [];
	let empty = 0;
	for (const piece of pieces) {
		if (piece.kind === "text" && !piece.runs.length) {
			empty += Math.round(1.3 * (piece.look?.size ?? 16));
			continue;
		}
		if (piece.kind === "text" && empty)
			piece.para = {
				...piece.para,
				before: Math.min(400, (piece.para.before ?? 0) + empty),
				room: empty,
			};
		empty = 0;
		const last = out.at(-1);
		if (piece.kind === "break") {
			if (last?.kind === "break") last.numbers ||= piece.numbers;
			if (!last || last.kind === "break") continue;
		}
		out.push(piece);
	}
	if (out.at(-1)?.kind === "break") out.pop();
	return out;
}

/**
 * What a cover has, where no style says so: large words in the middle, then
 * short lines about who and when.
 */
function guessCover(pieces: Piece[]) {
	const end = pieces.findIndex(
		(piece) =>
			piece.kind === "break" ||
			piece.kind === "toc" ||
			(piece.kind === "text" && piece.role.startsWith("heading")),
	);
	const first = pieces
		.slice(0, end < 0 ? 12 : end)
		.filter((piece) => piece.kind === "text");
	const sizeOf = (piece: TextPiece) => mostly(piece.runs).size ?? 0;
	const isShort = ({ runs }: TextPiece) => said(runs).trim().length < 60;
	let title = first.find(({ role }) => role === "title");
	if (!title) {
		[title] = first
			.filter(
				(piece) =>
					piece.role === "body" &&
					piece.para.align === "center" &&
					isShort(piece) &&
					sizeOf(piece) >= 29,
			)
			.sort((a, b) => sizeOf(b) - sizeOf(a));
		if (title) title.role = "title";
	}
	const ends = pieces[end]?.kind;
	const after = title ? first.slice(first.indexOf(title) + 1) : [];
	if ((ends === "break" || ends === "toc") && after.every(isShort))
		for (const piece of after) if (piece.role === "body") piece.role = "info";
	// Elsewhere the room was only an empty line.
	for (const piece of pieces)
		if (piece.kind === "text" && piece.para.room && piece !== title)
			piece.para.before = (piece.para.before ?? 0) - piece.para.room;
}

/** Lines in a font for code, one paragraph each, are one listing. */
function readCode(pieces: Piece[]) {
	const isCode = (piece: Piece | undefined): piece is TextPiece =>
		piece?.kind === "text" &&
		piece.role === "body" &&
		piece.runs.length > 0 &&
		piece.runs.every(
			({ look, text }) => !text.trim() || MONO.test(look.latin ?? ""),
		);
	for (let i = 0; i < pieces.length; i++) {
		const first = pieces[i];
		if (!isCode(first)) continue;
		let end = i + 1;
		while (isCode(pieces[end])) end++;
		first.role = "code";
		const rest = pieces.splice(i + 1, end - i - 1) as TextPiece[];
		first.runs = [
			{
				text: [first, ...rest].map(({ runs }) => said(runs)).join("\n"),
				look: {},
			},
		];
	}
}

function readTodos(pieces: Piece[]) {
	for (const piece of pieces) {
		if (piece.kind !== "text" || !["body", "bulleted"].includes(piece.role))
			continue;
		const box = said(piece.runs).match(/^\s*([☐☑☒□])[\s\u3000]*(?=\S)/);
		if (!box) continue;
		piece.role = "todo";
		piece.checked = box[1] === "☑" || box[1] === "☒";
		piece.runs = without(piece.runs, box[0].length);
		piece.indent ??= Math.min(
			8,
			Math.max(0, Math.round((piece.para.left ?? 420) / 420) - 1),
		);
	}
}
