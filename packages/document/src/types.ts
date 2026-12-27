/** Without importing the editor: only the shape matters, as in @yumg/yuetodo. */
export interface Run {
	text: string;
	marks?: { link?: string; code?: boolean; [mark: string]: unknown };
}

export interface DocBlock {
	id: string;
	type: string;
	// biome-ignore lint/suspicious/noExplicitAny: each type has its own props
	props: Record<string, any>;
	content?: Run[];
}

/** What a style says. What it leaves out stays as the editor draws it. */
export interface StyleRule {
	/** By name, as the editor has them. Of the body text: of the whole document. */
	font?: { zh?: string; latin?: string };
	/** In CSS pixels, like the sizes of the editor's own toolbar. */
	size?: number;
	weight?: number;
	italic?: boolean;
	/** `#rgb` or `#rrggbb`. */
	color?: string;
	align?: "left" | "center" | "right" | "justify";
	/** How far the first line starts in, in characters. */
	firstLine?: number;
	/** A multiple of the size. */
	lineHeight?: number;
	/** Space above and below, in CSS pixels. */
	before?: number;
	after?: number;
}

export interface Numbering {
	/** Number the headings. Default false. */
	headings?: boolean;
	/** The level that counts 1, 2, 3; 2 where the only `#` is the title. Default 1. */
	from?: number;
	/** 1.1; 一、（一）1.; or 第一章, then 1.1. Default "decimal". */
	format?: "decimal" | "chinese" | "chapter";
}

/** The paper. What is left out: A4, upright, the margins of Word, a number below. */
export interface PageSetup {
	paper?: "A4" | "A5" | "B5" | "Letter";
	landscape?: boolean;
	margin?: "normal" | "moderate" | "narrow";
	/** "3", "第 3 页", "第 3 页 共 9 页" or nothing. */
	footer?: "none" | "plain" | "word" | "total";
	/** The title of the document at the top of each page. */
	header?: boolean;
	/** A frame around the text, with each chapter's title in a row of its own. */
	frame?: boolean;
}

/** Props of the `document` block, which is the front matter of the file. */
export interface DocumentProps {
	/** Title, authors, date and so on, as they stand there. */
	info?: Record<string, string | string[]>;
	/** Only what differs from the built-in styles. */
	styles?: Record<string, StyleRule>;
	numbering?: Numbering;
	page?: PageSetup;
	/** Lines this package does not know, kept as they are. */
	rest?: string[];
}

export type CaptionKind = "figure" | "table" | "code";
export const CAPTION_KINDS: readonly CaptionKind[] = [
	"figure",
	"table",
	"code",
];

export const textOf = (block: DocBlock) =>
	(block.content ?? []).map((run) => run.text).join("");

/** An empty line. */
export const isEmpty = (block: DocBlock) =>
	block.type === "paragraph" && !textOf(block).trim();

/** Nothing is written yet; it may have settings. */
export const isBlank = (blocks: readonly DocBlock[]) =>
	blocks.every((block) => block.type === "document" || isEmpty(block));
