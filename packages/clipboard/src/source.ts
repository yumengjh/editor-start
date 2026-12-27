/**
 * HTML that arrives as text: `<p><span data-type="code">x</span></p>&#10;…`
 * from an exported table, a database or an interface. What is content becomes
 * blocks; what is the source of a page is shown as code.
 */
import type { Block, Pasted, PasteTools, Run } from "./editor";
import { htmlToBlocks } from "./html";
import { lengthOf, normalize, sliceRuns, textOf } from "./runs";

const BLOCK =
	"p|div|h[1-6]|ul|ol|li|dl|dt|dd|table|thead|tbody|tfoot|tr|td|th|caption|blockquote|pre|figure|figcaption|section|article|hr";
const INLINE =
	"span|strong|b|em|i|u|ins|s|del|strike|code|kbd|samp|tt|a|br|img|sub|sup|mark|small|font|label|input";
const TAG = `${BLOCK}|${INLINE}`;

const STARTS = new RegExp(`^<(?:${TAG})(?:\\s[^<>]*)?/?>`, "i");
const ENDS = /(?:>|&#\w+;|&nbsp;)$/;
const CLOSED_BLOCK = new RegExp(`</(?:${BLOCK})\\s*>`, "i");
/** An element with something in it, or a picture; not `<b>` that is only named. */
const WRITTEN = new RegExp(
	`<(${TAG})(?:\\s[^<>]*)?>(?!\\s*</\\1)[^]*?</\\1\\s*>|<img\\s[^<>]*\\bsrc=["'][^"'<>]+["'][^<>]*>`,
	"i",
);
const OTHER_TAG = new RegExp(`<(?!/?(?:${TAG})(?:\\s[^<>]*)?/?>|!--)`, "gi");
/** Parts of a page or a component, and not of a text. */
const PAGE =
	/<!doctype|<\/?(?:html|head|body|title|script|style|link|meta|base|button|form|select|textarea|nav|header|footer|main|svg|canvas|template|iframe|slot)\b|<input(?![^<>]*checkbox)|<\/?[a-z]+-[\w-]+|\sclassName=|\s(?:v-|on|@|:)[\w.:-]+=|=\{|\{\{/i;
/** Closed, unlike the type in `List<String>`. */
const COMPONENT = /<\/[A-Z][a-z]\w*>|<[A-Z][a-z]\w*(?:\s[^<>]*)?\/>/;
/** The editor's own Markdown for a picture with a width or a side. */
const PICTURE = /^\s*(?:<p align="\w+">)?<img\s[^<>]*>(?:<\/p>)?\s*$/i;

/** Text outside of every element: then it is not HTML as a whole. */
function hasLooseText(html: string) {
	const { body } = new DOMParser().parseFromString(html, "text/html");
	return Array.from(body.childNodes).some(
		(node) => node.nodeType === Node.TEXT_NODE && node.nodeValue?.trim(),
	);
}

/** Text that is HTML from the first to the last letter; null for other text. */
export function readSource(source: string, tools: PasteTools): Pasted | null {
	const text = source.trim();
	if (!/^<[!a-z]/i.test(text) || !ENDS.test(text)) return null;
	const page = PAGE.test(text) || COMPONENT.test(text);
	if (!page && !STARTS.test(text)) return null;
	if (hasLooseText(text)) return null;
	if (page)
		return text.includes("\n")
			? {
					blocks: [tools.createBlock("code", { code: text, language: "html" })],
				}
			: { text };
	if (PICTURE.test(text)) return null;
	// `<u>` and coloured spans are Markdown of the editor's own.
	if (tools.isMarkdown(text) && !CLOSED_BLOCK.test(text)) return null;
	if (!WRITTEN.test(text)) return null;
	const blocks = htmlToBlocks(text.replace(OTHER_TAG, "&lt;"), tools);
	return blocks.length ? { blocks } : null;
}

/* ------------------------------------------------------------------ */
/* HTML inside of other text                                           */
/* ------------------------------------------------------------------ */

/** Before the text of a run, with its number, to find its formatting again. */
const RUN = "\ue100";
const FIRST = 0xe200;
const MOST = 0x1000;

const escaped = (text: string) =>
	text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/** The blocks that HTML in the text of one place stands for; null without any. */
function convert(runs: Run[], tools: PasteTools): Block[] | null {
	if (runs.length > MOST || !textOf(runs).includes("</")) {
		if (!/<img\s/i.test(textOf(runs))) return null;
	}
	// Inline code is about HTML, and stays.
	const parts = runs.map((run) =>
		run.marks?.code ? escaped(run.text) : run.text,
	);
	const all = parts.join("");
	if (!WRITTEN.test(all) || PAGE.test(all) || COMPONENT.test(all)) return null;
	const tags = Array.from(all.matchAll(/<[^<>]*>/g), (tag) => [
		tag.index,
		tag.index + tag[0].length,
	]);
	let html = "";
	let from = 0;
	let end = 0;
	for (const [i, part] of parts.entries()) {
		// An address in a tag may have become a link: go on after the tag.
		const start = tags.find(([a, b]) => a < end && end < b)?.[1] ?? end;
		if (i || runs[0].marks) {
			html += all.slice(from, start) + RUN + String.fromCharCode(FIRST + i);
			from = start;
		}
		end += part.length;
	}
	html += all.slice(from);
	html = html
		.replace(OTHER_TAG, "&lt;")
		.replace(/<[^<>]*>|\n/g, (part) => (part === "\n" ? "<br>" : part));
	let now = 0;
	const marked = new RegExp(`${RUN}([^])`, "g");
	const plain = (text: string) => text.replace(marked, "");
	/** The marks each part had before, besides those of its tags. */
	const back = (content: Run[]): Run[] => {
		const out: Run[] = [];
		for (const { text, marks } of content) {
			let at = 0;
			const add = (to: number) =>
				out.push({
					text: text.slice(at, to),
					marks: { ...runs[now]?.marks, ...marks },
				});
			for (const found of text.matchAll(marked)) {
				add(found.index);
				now = found[1].charCodeAt(0) - FIRST;
				at = found.index + 2;
			}
			add(text.length);
		}
		const tidy = normalize(out);
		const written = textOf(tidy);
		const start = written.length - written.trimStart().length;
		return sliceRuns(tidy, start, Math.max(start, written.trimEnd().length));
	};
	const out: Block[] = [];
	for (const block of htmlToBlocks(html, tools)) {
		const props = { ...block.props };
		if (block.type === "table")
			props.rows = (props.rows as Run[][][]).map((row) => row.map(back));
		else
			for (const key of ["code", "alt"])
				if (typeof props[key] === "string") props[key] = plain(props[key]);
		if (!block.content) {
			out.push({ ...block, props });
			continue;
		}
		const content = back(block.content);
		if (lengthOf(content)) out.push({ ...block, props, content });
	}
	return out.length ? out : null;
}

/** Blocks with the HTML that is written in their text turned into what it says. */
export function withoutSource(blocks: Block[], tools: PasteTools): Block[] {
	return blocks.flatMap((block): Block[] => {
		if (block.type === "table") {
			let changed = false;
			const rows = (block.props.rows as Run[][][]).map((row) =>
				row.map((cell) => {
					const found = convert(cell, tools);
					if (found) changed = true;
					return found ? tools.toRuns(found) : cell;
				}),
			);
			return [changed ? { ...block, props: { ...block.props, rows } } : block];
		}
		const found = block.content && convert(block.content, tools);
		if (!found) return [block];
		if (block.type === "paragraph")
			return found.map((each) =>
				each.type === "paragraph"
					? { ...each, props: { ...block.props } }
					: each,
			);
		// A list item, heading or quote stays what it is.
		const text = found.filter((each) => each.content);
		const rest = found.filter((each) => !each.content);
		const content = tools.toRuns(text);
		return [
			{
				...block,
				content:
					block.type === "heading"
						? content.map((run) => ({
								...run,
								text: run.text.replace(/\n+/g, " "),
							}))
						: content,
			},
			...rest,
		];
	});
}
