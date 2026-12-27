/**
 * How it is written in Markdown: names and styles as Pandoc does, at the end
 * of the line, settings as front matter.
 */
import {
	CAPTION_KINDS,
	type CaptionKind,
	type DocBlock,
	type DocumentProps,
	type Run,
} from "./types";

/* ------------------------------ {#name .style} ----------------------------- */

const LABEL = /^[\p{L}\p{N}_:.-]+$/u;
export const isLabel = (value: unknown): value is string =>
	typeof value === "string" && LABEL.test(value);

/** The last braces of a line, with the space before them. */
const BRACES = /(?:^|[ \t]+)\{([^{}\n]*)\}[ \t]*$/;

interface Attributes {
	label?: string;
	style?: string;
	number?: false | "appendix";
}

/** Null when the braces hold something else: then they are text. */
function readAttributes(body: string): Attributes | null {
	const out: Attributes = {};
	for (const part of body.split(/\s+/).filter(Boolean)) {
		const name = part.slice(1);
		if (part === "-") out.number = false;
		else if (part === ".appendix") out.number = "appendix";
		else if (part[0] === "#" && LABEL.test(name)) out.label = name;
		else if (part[0] === "." && /^[\p{L}\p{N}_-]+$/u.test(name))
			out.style = name;
		else return null;
	}
	return out;
}

/** For headings and paragraphs: their text, then what is said about them. */
export function writeAttributes(markdown: string, block: DocBlock): string {
	const { label, style, number } = block.props;
	const parts = [
		isLabel(label) && `#${label}`,
		typeof style === "string" && style && `.${style}`,
		number === "appendix" && ".appendix",
		number === false && "-",
	].filter(Boolean);
	if (parts.length) {
		const written = [markdown, `{${parts.join(" ")}}`]
			.filter(Boolean)
			.join(" ");
		// A paragraph with a name that starts like a caption: the space tells.
		return block.type === "paragraph" && readCaption([written], 0)
			? written.replace(/\}$/, " }")
			: written;
	}
	// Text that looks like it: empty braces behind it say that it is text.
	const own = markdown.match(BRACES);
	return own && readAttributes(own[1]) ? `${markdown} {}` : markdown;
}

/** Those already read: the editor may ask twice about the same block. */
const read = new WeakSet<object>();

export function takeAttributes<B extends DocBlock>(block: B): B {
	const last = block.content?.at(-1);
	if (read.has(block) || !last || last.marks?.code || last.marks?.link)
		return block;
	const found = last.text.match(BRACES);
	const attributes = found && readAttributes(found[1]);
	if (!found || !attributes) return block;
	const text = last.text.slice(0, found.index);
	const rest = (block.content as Run[]).slice(0, -1);
	const next = {
		...block,
		props: { ...block.props, ...attributes },
		content: text ? [...rest, { ...last, text }] : rest,
	};
	read.add(next);
	return next;
}

/* --------------------------------- captions -------------------------------- */

const WORDS: Record<CaptionKind, string> = {
	figure: "Figure",
	table: "Table",
	code: "Code",
};
const CAPTION = new RegExp(`^(${Object.values(WORDS).join("|")}):[ \\t]*`);
const NAME = /[ \t]*\{#([\p{L}\p{N}_:.-]+)\}[ \t]*$/u;

export const isCaptionKind = (value: unknown): value is CaptionKind =>
	CAPTION_KINDS.includes(value as CaptionKind);

export function writeCaption(markdown: string, block: DocBlock): string {
	const kind = isCaptionKind(block.props.kind) ? block.props.kind : "figure";
	const start = `${WORDS[kind]}:${markdown ? ` ${markdown}` : ""}`;
	return isLabel(block.props.label)
		? `${start} {#${block.props.label}}`
		: `${start} {#${kind}}`;
}

/** Only with a name behind it: "Table: see below" is a sentence. */
export function readCaption(lines: string[], index: number) {
	const start = lines[index].match(CAPTION);
	if (!start) return null;
	let next = index;
	while (next < lines.length && lines[next].trim()) next++;
	const text = lines.slice(index, next).join("\n");
	const name = text.match(NAME);
	if (!name) return null;
	const kind = (Object.keys(WORDS) as CaptionKind[]).find(
		(each) => WORDS[each] === start[1],
	);
	return {
		kind: kind ?? "figure",
		label: name[1],
		text: text.slice(start[0].length, name.index),
		next,
	};
}

/* ------------------------------- front matter ------------------------------ */

const KEY = /^([\p{L}_][\p{L}\p{N}_-]*):(?:[ \t]+(.*))?$/u;
const INFO = ["title", "subtitle", "authors", "date", "keywords"];

function readValue(raw: string): unknown {
	if (!/^["[{]/.test(raw)) return raw;
	try {
		return JSON.parse(raw);
	} catch {
		return undefined;
	}
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
	typeof value === "object" && value !== null && !Array.isArray(value);

/** The settings between the two `---` at the very top; null when they are not that. */
export function readFrontMatter(
	lines: string[],
): { props: DocumentProps; next: number } | null {
	if (lines[0] !== "---") return null;
	const end = lines.indexOf("---", 1);
	// Two dividers with text between them have an empty line there.
	if (end < 2 || !KEY.test(lines[1])) return null;
	const props: DocumentProps = {};
	const rest: string[] = [];
	for (let i = 1; i < end; i++) {
		const [, key, raw = ""] = lines[i].match(KEY) ?? [];
		// More lines that belong to this one: YAML of someone else.
		const long = i + 1 < end && /^(\s|- |$)/.test(lines[i + 1]);
		const value = key && !long ? readValue(raw.trim()) : undefined;
		if (key && INFO.includes(key) && value !== undefined && value !== "") {
			const list = Array.isArray(value) ? value.map(String) : String(value);
			if (!isRecord(value)) {
				props.info = { ...props.info, [key]: list };
				continue;
			}
		}
		if (key === "styles" && isRecord(value))
			props.styles = value as DocumentProps["styles"];
		else if (key === "numbering" && isRecord(value))
			props.numbering = value as DocumentProps["numbering"];
		else if (key === "page" && isRecord(value))
			props.page = value as DocumentProps["page"];
		else rest.push(lines[i]);
	}
	if (rest.length) props.rest = rest;
	return { props, next: end + 1 };
}

/** As it is where that means the same, in quotes otherwise. */
const writeText = (text: string) =>
	/^[\p{L}\p{N}](?:[^\n:#]|:(?! |$)|(?<! )#)*$/u.test(text) &&
	text === text.trim()
		? text
		: JSON.stringify(text);

export function writeFrontMatter({
	info = {},
	styles,
	numbering,
	page,
	rest = [],
}: DocumentProps): string {
	const lines = Object.entries(info).map(
		([key, value]) =>
			`${key}: ${Array.isArray(value) ? JSON.stringify(value) : writeText(value)}`,
	);
	if (numbering && Object.keys(numbering).length)
		lines.push(`numbering: ${JSON.stringify(numbering)}`);
	if (page && Object.keys(page).length)
		lines.push(`page: ${JSON.stringify(page)}`);
	if (styles && Object.keys(styles).length)
		lines.push(`styles: ${JSON.stringify(styles)}`);
	return ["---", ...lines, ...rest, "---"].join("\n");
}

/* ---------------------------------- others --------------------------------- */

export const TOC = /^\[TOC\](?:\{depth=([1-6])\})?[ \t]*$/;
/** `numbers=1`: the pages are counted from there, those before have no number. */
export const PAGE_BREAK = /^<!--\s*pagebreak(\s+numbers=1)?\s*-->[ \t]*$/;
