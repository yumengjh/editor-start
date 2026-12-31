/** HTML from the clipboard (web pages, AI chats, office apps) → blocks. */
import type { Block, Marks, PasteTools, Run } from "./editor";
import { lengthOf, normalize, sliceRuns, textOf } from "./runs";
import { BULLET, bulletDepth, cleanText } from "./text";

interface CellArea {
	row: number;
	col: number;
	rows: number;
	cols: number;
}

const isListBlock = (block: Block | undefined) =>
	/^(bulleted|numbered|todo)$/.test(block?.type ?? "");
const indentOf = (block: Block) => Number(block.props.indent) || 0;

const words = (list: string) => new Set(list.split(" "));
const BLOCK_TAGS = words(
	"P DIV UL OL LI SECTION ARTICLE HEADER FOOTER MAIN ASIDE NAV ADDRESS DETAILS SUMMARY DL DT DD FIGURE FIGCAPTION FORM FIELDSET LEGEND CENTER HGROUP CAPTION THEAD TBODY TFOOT TR TD TH",
);
const SKIPPED = words(
	"SCRIPT STYLE META LINK TITLE HEAD NOSCRIPT TEMPLATE SVG IFRAME OBJECT CANVAS SELECT TEXTAREA INPUT PROGRESS VIDEO AUDIO",
);
const LANGUAGES = words(
	"bash sh shell zsh console terminal powershell batch cmd python py javascript js jsx typescript ts tsx json jsonc json5 yaml yml toml ini xml html css scss sass less vue svelte markdown md sql mysql postgresql java kotlin scala groovy swift objective-c objectivec c c++ cpp c# csharp f# fsharp go golang rust ruby php perl lua r matlab julia dart elixir erlang haskell clojure ocaml lisp scheme zig nim solidity graphql protobuf proto dockerfile docker makefile cmake nginx diff patch latex tex mermaid text plaintext txt vim assembly asm wasm hcl terraform http regex csv",
);
const NO_LANGUAGE = words("none text plaintext txt nohighlight undefined auto");
/** Text of the buttons above a code block, when they are not real buttons. */
const CODE_BUTTONS =
	/copy code|copied!?|copy|download|preview|run|edit|wrap|复制代码|复制|下载|运行|预览|编辑|换行|展开|收起|代码/gi;
const HIDDEN_CLASS = /(^|\s)(sr-only|visually-hidden|screen-reader-text)(\s|$)/;
const LINE_NUMBER =
	/(^|\s)(line-?numbers?(-rows)?|lineno|linenos|gutter|blob-num|hljs-ln-n|hljs-ln-numbers|react-syntax-highlighter-line-number)(\s|$)/;
const MONOSPACE = /mono|menlo|consolas|courier/i;
/** Stands for a space that must not collapse, until the text is finished. */
const HARD_SPACE = "\ue000";

const styleOf = (el: Element) =>
	(el as HTMLElement).style as CSSStyleDeclaration | undefined;
const classOf = (el: Element) => el.getAttribute("class") ?? "";
const tagOf = (el: Element) => el.tagName.toUpperCase();

function isHidden(el: Element) {
	const style = styleOf(el);
	return (
		el.hasAttribute("hidden") ||
		style?.display === "none" ||
		style?.visibility === "hidden" ||
		HIDDEN_CLASS.test(classOf(el)) ||
		// Word writes the bullet of a list item as text.
		/mso-list:\s*ignore/i.test(el.getAttribute("style") ?? "")
	);
}

/** "Copy", "Like"…: controls of the page. Collapsible headings are buttons too. */
function isControl(el: Element) {
	return (
		(tagOf(el) === "BUTTON" ||
			(tagOf(el) !== "A" && el.getAttribute("role") === "button")) &&
		(el.textContent ?? "").trim().length <= 20 &&
		!el.closest("h1,h2,h3,h4,h5,h6")
	);
}

const isBlockElement = (el: Element) =>
	BLOCK_TAGS.has(tagOf(el)) ||
	/^(block|flex|grid|list-item|table)$/.test(styleOf(el)?.display ?? "");

const isWebLink = (href: string) =>
	href !== "" && !/^(#|javascript:|vbscript:|data:|file:|about:)/i.test(href);

/**
 * SiYuan and others write formatting as `<span data-type="strong code">`.
 */
function spanMarks(el: Element, marks: Marks) {
	for (const type of (el.getAttribute("data-type") ?? "").split(/\s+/)) {
		if (type === "code" || type === "kbd") marks.code = true;
		else if (type === "strong") marks.bold = true;
		else if (type === "em") marks.italic = true;
		else if (type === "s") marks.strike = true;
		else if (type === "u") marks.underline = true;
		else if (type === "a") {
			const href = el.getAttribute("data-href")?.trim() ?? "";
			if (isWebLink(href)) marks.link = href;
		}
	}
}

/* ------------------------------------------------------------------ */
/* Runs                                                                */
/* ------------------------------------------------------------------ */

/** Collapse white space like a browser does, keeping real line breaks. */
function tidy(runs: Run[]): Run[] {
	const out: Run[] = [];
	// What the text so far ends with; the start of the text swallows spaces too.
	let last = "\n";
	for (const run of normalize(runs)) {
		let text = "";
		for (const ch of run.text.replace(/[ \t\r\u00a0]+/g, " ")) {
			if (ch === " " && (last === " " || last === "\n")) continue;
			if (ch === "\n" && last === " ") {
				if (text) text = text.slice(0, -1);
				else {
					const before = out[out.length - 1];
					if (before) before.text = before.text.slice(0, -1);
				}
			}
			text += ch;
			last = ch;
		}
		out.push({ ...run, text });
	}
	const text = textOf(out);
	const blank = /[\s\ue000]/;
	let end = text.length;
	while (end > 0 && blank.test(text[end - 1])) end--;
	const start = text.match(/^(?:[\ue000]*\n)*/)?.[0].length ?? 0;
	return sliceRuns(out, start, end).map((run) => ({
		...run,
		text: run.text.replaceAll(HARD_SPACE, " "),
	}));
}

/** Split runs at every match of `separator`. */
function splitRuns(runs: Run[], separator: RegExp): Run[][] {
	const parts: Run[][] = [];
	let from = 0;
	for (const match of textOf(runs).matchAll(separator)) {
		parts.push(sliceRuns(runs, from, match.index));
		from = match.index + match[0].length;
	}
	parts.push(sliceRuns(runs, from));
	return parts.filter((part) => lengthOf(part) > 0);
}

const singleBreaks = (runs: Run[]) =>
	normalize(
		splitRuns(runs, /\n+/g).flatMap((part, i) =>
			i ? [{ text: "\n" }, ...part] : part,
		),
	);

/** Headings are bold already. */
function withoutFullBold(runs: Run[]): Run[] {
	if (!runs.every((run) => run.marks?.bold)) return runs;
	return normalize(
		runs.map(({ text, marks }) => ({
			text,
			marks: { ...marks, bold: undefined },
		})),
	);
}

/* ------------------------------------------------------------------ */
/* Code                                                                */
/* ------------------------------------------------------------------ */

/** Text of code, where lines may be line breaks, `<br>`s or elements. */
function codeText(root: Element): string {
	let out = "";
	let pending = false;
	const add = (text: string) => {
		if (!text) return;
		if (pending && out && !out.endsWith("\n")) out += "\n";
		pending = false;
		out += text;
	};
	const walk = (node: Node) => {
		if (node.nodeType === Node.TEXT_NODE) add(node.nodeValue ?? "");
		if (node.nodeType !== Node.ELEMENT_NODE) return;
		const el = node as Element;
		if (el !== root) {
			if (SKIPPED.has(tagOf(el)) || isHidden(el) || isControl(el)) return;
			if (LINE_NUMBER.test(classOf(el))) return;
		}
		if (tagOf(el) === "BR") return add("\n");
		const block = el !== root && isBlockElement(el);
		if (block) pending = true;
		for (const child of Array.from(el.childNodes)) walk(child);
		if (block) pending = true;
	};
	walk(root);
	return cleanText(out)
		.replace(/\u00a0/g, " ")
		.replace(/^\n|\s+$/g, "");
}

function languageName(name: string | null | undefined): string {
	const language = (name ?? "").trim().toLowerCase();
	return NO_LANGUAGE.has(language) ? "" : language;
}

/** The language in the class names of the code or what is around it. */
function codeLanguage(pre: Element, code: Element): string {
	let el: Element | null = code;
	for (let i = 0; el && i < 5; i++, el = el.parentElement) {
		if (tagOf(el) === "BODY") break;
		const classes = classOf(el);
		const named =
			el.getAttribute("data-language") ??
			el.getAttribute("data-lang") ??
			classes.match(
				/(?:^|\s)(?:language|lang|highlight-source)-([\w+#-]+)/,
			)?.[1] ??
			classes.match(/brush:\s*([\w+#-]+)/)?.[1] ??
			(/(^|\s)(hljs|prettyprint|sourceCode)(\s|$)/.test(classes)
				? classes.split(/\s+/).find((c) => LANGUAGES.has(c.toLowerCase()))
				: undefined);
		if (named) return languageName(named);
		// Only the page's own wrapper of this code.
		if (el !== code && el !== pre && el.querySelectorAll("pre").length > 1)
			break;
	}
	return "";
}

/** A header above code, like "python 复制": its language, or null if it is other text. */
function codeLabel(text: string): string | null {
	const label = text.replace(CODE_BUTTONS, " ").trim().toLowerCase();
	if (label === "plain text") return "";
	return !label || LANGUAGES.has(label) ? languageName(label) : null;
}

/* ------------------------------------------------------------------ */
/* Images                                                              */
/* ------------------------------------------------------------------ */

const LAZY = ["data-src", "data-original", "data-lazy-src", "data-actualsrc"];
const PLACEHOLDER =
	/^data:image\/(gif|svg)|(placeholder|spacer|blank|transparent|loading|1x1)[\w-]*\.(gif|png|svg|jpe?g|webp)/i;

/** The address of an image, also when the page has not loaded it yet. */
function imageSource(img: Element): string {
	const src = (img.getAttribute("src") ?? "").trim();
	const waiting = !src || (PLACEHOLDER.test(src) && src.length < 2000);
	const lazy = LAZY.map((name) => img.getAttribute(name)?.trim()).find(Boolean);
	const set = (
		img.getAttribute("srcset") ??
		img.getAttribute("data-srcset") ??
		""
	)
		.trim()
		.split(/,\s+/)
		.pop()
		?.split(/\s/)[0];
	const url = waiting ? lazy || set || (src.length > 200 ? src : "") : src;
	if (url.startsWith("//")) return `https:${url}`;
	// Addresses that only work on the page or computer they were copied from.
	return /^(?!https?:|data:image\/)[a-z][\w+.-]+:/i.test(url) ? "" : url;
}

function percentWidth(value: string | null) {
	const width = value?.endsWith("%") ? Number.parseFloat(value) : 0;
	return width >= 1 && width <= 100 ? { width } : null;
}

/* ------------------------------------------------------------------ */
/* Blocks                                                              */
/* ------------------------------------------------------------------ */

interface Context {
	marks: Marks;
	/** Line breaks and spaces count (`white-space: pre…`). */
	pre: boolean;
	/** Font size in px, where the clipboard states it. */
	size: number;
}

interface ListLevel {
	ordered: boolean;
	next: number;
}

/** What the text being read belongs to. */
interface Frame {
	type: string;
	props: Record<string, unknown>;
	/** The block made for it; more text is added to it as further lines. */
	block?: Block;
	/** Text before the first line: list items inside a quote. */
	prefix?: string;
	/** Loose text, not a `<p>`: may be the header of a code block. */
	loose?: boolean;
	/** The quote that a list item is in. */
	quote?: Frame;
}

class HtmlReader {
	constructor(private readonly tools: PasteTools) {}

	out: Block[] = [];
	private runs: Run[] = [];
	private frame: Frame = { type: "paragraph", props: {}, loose: true };
	private lists: ListLevel[] = [];
	/** Characters per font size in the text being read. */
	private sizes = new Map<number, number>();
	private blockSizes = new Map<Block, Map<number, number>>();
	private loose = new Set<Block>();
	private monospace = new Set<Block>();

	read(root: Element): Block[] {
		this.children(root, { marks: {}, pre: false, size: 0 });
		this.flush();
		this.mergeMonospace();
		this.guessHeadings();
		// A list starts at the left, and goes in one step at a time.
		let deepest = -1;
		for (const block of this.out) {
			if (!isListBlock(block)) {
				deepest = -1;
				continue;
			}
			deepest = Math.min(indentOf(block), deepest + 1);
			block.props.indent = deepest;
		}
		return this.out;
	}

	private last() {
		return this.out[this.out.length - 1];
	}

	/** End the current line of text and put it where it belongs. */
	private flush() {
		const runs = tidy(this.runs);
		const sizes = this.sizes;
		this.runs = [];
		this.sizes = new Map();
		if (!lengthOf(runs)) return;
		const frame = this.frame.quote ?? this.frame;
		const { prefix } = this.frame;
		this.frame.prefix = undefined;
		if (frame.type !== "paragraph") {
			const text = singleBreaks(runs);
			if (prefix) text.unshift({ text: prefix });
			if (frame.block && frame.block === this.last()) {
				frame.block.content = normalize([
					...(frame.block.content ?? []),
					{ text: "\n" },
					...text,
				]);
				return;
			}
			if (!frame.block || !isListBlock(frame.block)) {
				frame.block = this.tools.createBlock(
					frame.type,
					frame.props,
					frame.type === "heading" ? withoutFullBold(text) : normalize(text),
				);
				this.out.push(frame.block);
				return;
			}
			// Text of a list item after a code block, image or nested list.
		}
		// Many pages separate paragraphs with two <br>s.
		for (const part of splitRuns(runs, /\n{2,}/g)) this.paragraph(part, sizes);
	}

	private paragraph(runs: Run[], sizes: Map<number, number>) {
		const add = (type: string, props: Record<string, unknown>, text: Run[]) => {
			const block = this.tools.createBlock(type, props, text);
			this.out.push(block);
			this.blockSizes.set(block, sizes);
			if (this.frame.loose) this.loose.add(block);
			return block;
		};
		const lines = splitRuns(runs, /\n/g);
		if (!lines.some((line) => BULLET.test(textOf(line)))) {
			add("paragraph", {}, runs);
			return;
		}
		for (const line of lines) {
			const bullet = textOf(line).match(BULLET)?.[0];
			if (bullet)
				add(
					"bulleted",
					{ indent: bulletDepth(bullet) },
					sliceRuns(line, bullet.length),
				);
			else add("paragraph", {}, line);
		}
	}

	/** Read `el` as a block of its own. */
	private within(frame: Frame, el: Element, ctx: Context) {
		this.flush();
		const outer = this.frame;
		this.frame = frame;
		this.children(el, ctx);
		this.flush();
		this.frame = outer;
	}

	private push(type: string, props?: Record<string, unknown>) {
		this.flush();
		this.out.push(this.tools.createBlock(type, props));
	}

	private children(el: Element, ctx: Context) {
		for (const child of Array.from(el.childNodes)) this.node(child, ctx);
	}

	private text(value: string, ctx: Context) {
		// U+2028 is a line break wherever it is; "\n" only in preformatted text.
		const text = ctx.pre
			? cleanText(value).replace(/[ \t]/g, HARD_SPACE)
			: cleanText(value.replace(/[\n\r\t\f\v]+/g, " "));
		if (!text) return;
		this.runs.push({ text, marks: ctx.marks });
		const length = text.trim().length;
		if (length)
			this.sizes.set(ctx.size, (this.sizes.get(ctx.size) ?? 0) + length);
	}

	private node(node: Node, ctx: Context) {
		if (node.nodeType === Node.TEXT_NODE) {
			this.text(node.nodeValue ?? "", ctx);
			return;
		}
		if (node.nodeType !== Node.ELEMENT_NODE) return;
		const el = node as Element;
		const tag = tagOf(el);
		const piece = this.tools.pieceOf?.(el);
		if (piece) {
			this.runs.push({ ...piece, marks: { ...ctx.marks, ...piece.marks } });
			return;
		}
		if (SKIPPED.has(tag) || isHidden(el) || isControl(el)) return;
		// SiYuan keeps the source beside what it has drawn, of whatever kind. As code
		// it is whole, and a plugin that can draw it makes that of it.
		const language = el.getAttribute("data-subtype");
		const code = language && tag === "DIV" && el.getAttribute("data-content");
		if (code) return this.push("code", { code, language });
		if (tag === "BR") {
			this.runs.push({ text: "\n", marks: ctx.marks });
			return;
		}
		if (tag === "IMG") return this.image(el);
		if (tag === "SPAN" && el.getAttribute("data-type") === "inline-math") {
			// Its formula is drawn: the source is beside it.
			const formula = el.getAttribute("data-content");
			if (formula) this.runs.push({ text: `$${formula}$`, marks: ctx.marks });
			return;
		}
		if (tag === "HR") return this.push("divider");
		if (tag === "PRE") return this.code(el);
		if (tag === "TABLE") return this.table(el, ctx);
		const next = this.enter(el, tag, ctx);
		if (tag === "CODE" && (next.pre || el.querySelector("br,div"))) {
			// A code block without <pre>.
			if (codeText(el).includes("\n")) return this.code(el);
		}
		const nested = this.frame.type !== "paragraph";
		if (/^H[1-6]$/.test(tag)) {
			if (nested)
				return this.within(this.frame, el, {
					...next,
					marks: { ...next.marks, bold: true },
				});
			return this.within(
				{ type: "heading", props: { level: Number(tag[1]) } },
				el,
				next,
			);
		}
		if (tag === "UL" || tag === "OL") return this.list(el, tag, next);
		if (tag === "LI") return this.item(el, next);
		if (tag === "BLOCKQUOTE")
			return this.within({ type: "quote", props: {} }, el, next);
		const callout = classOf(el).match(
			/(?:^|\s)(?:markdown-alert|callout)-(note|important|tip|warning|caution|danger)(?:\s|$)/,
		)?.[1];
		if (callout && tag === "DIV") {
			for (const title of Array.from(
				el.querySelectorAll(".markdown-alert-title"),
			))
				title.remove();
			const variant =
				{ caution: "danger", important: "note" }[callout] ?? callout;
			return this.within({ type: "callout", props: { variant } }, el, next);
		}
		if (tag === "FIGURE") {
			const images = el.querySelectorAll("img");
			if (images.length === 1 && !el.querySelector("table,pre,blockquote"))
				return this.image(
					images[0],
					el.querySelector("figcaption")?.textContent?.trim(),
					styleOf(el)?.width,
				);
		}
		if (tag === "P" && this.wordItem(el, next)) return;
		if (!isBlockElement(el)) return this.children(el, next);
		const start = this.out.length;
		if (tag === "DT") next.marks = { ...next.marks, bold: true };
		this.within(
			nested
				? this.frame
				: { type: "paragraph", props: {}, loose: tag === "DIV" },
			el,
			next,
		);
		if (MONOSPACE.test(styleOf(el)?.fontFamily ?? ""))
			for (const block of this.out.slice(start)) this.monospace.add(block);
	}

	/** Formatting of `el`, from its tag and inline style. */
	private enter(el: Element, tag: string, ctx: Context): Context {
		const marks: Marks = { ...ctx.marks };
		const next: Context = { ...ctx, marks };
		if (tag === "STRONG" || tag === "B") marks.bold = true;
		if (tag === "EM" || tag === "I") marks.italic = true;
		if (tag === "S" || tag === "DEL" || tag === "STRIKE") marks.strike = true;
		if (tag === "U" || tag === "INS") marks.underline = true;
		if (/^(CODE|KBD|SAMP|TT)$/.test(tag)) marks.code = true;
		if (tag === "A") {
			const href = el.getAttribute("href")?.trim() ?? "";
			if (isWebLink(href)) marks.link = href;
		}
		const style = styleOf(el);
		if (!style) return next;
		// Only our own spans carry colors/sizes: pasted pages style everything.
		if (tag === "SPAN" && el.hasAttribute("data-fo"))
			Object.assign(marks, this.tools.marksOf(el.getAttribute("style") ?? ""));
		if (tag === "SPAN") spanMarks(el, marks);
		const weight = style.fontWeight;
		if (weight === "bold" || Number(weight) >= 600) marks.bold = true;
		else if (weight === "normal" || Number(weight) > 0) delete marks.bold;
		if (style.fontStyle === "italic") marks.italic = true;
		else if (style.fontStyle === "normal") delete marks.italic;
		const line = `${style.textDecoration} ${style.textDecorationLine}`;
		if (line.includes("line-through")) marks.strike = true;
		// Pages underline their links: that is the link, not an underline mark.
		if (line.includes("underline") && !marks.link && tag !== "A")
			marks.underline = true;
		if (MONOSPACE.test(style.fontFamily)) marks.code = true;
		if (style.whiteSpace) next.pre = style.whiteSpace.startsWith("pre");
		const size = style.fontSize.match(/^([\d.]+)(px|pt)$/);
		if (size) next.size = Number(size[1]) * (size[2] === "pt" ? 4 / 3 : 1);
		return next;
	}

	/* ------------------------------- lists -------------------------------- */

	private list(el: Element, tag: string, ctx: Context) {
		this.flush();
		const start = Number.parseInt(el.getAttribute("start") ?? "1", 10);
		this.lists.push({
			ordered: tag === "OL",
			next: Number.isFinite(start) ? start : 1,
		});
		this.children(el, ctx);
		this.flush();
		this.lists.pop();
	}

	private item(el: Element, ctx: Context) {
		const level = this.lists[this.lists.length - 1];
		const value = Number.parseInt(el.getAttribute("value") ?? "", 10);
		if (level && value > 0) level.next = value;
		const number = level?.next ?? 1;
		if (level) level.next++;
		// Only there to move a list in, as pages and our own HTML write it.
		if (
			/list-style(-type)?:\s*none/i.test(el.getAttribute("style") ?? "") &&
			el.querySelector(":scope > ul, :scope > ol") &&
			Array.from(el.childNodes).every(
				(node) => /^[UO]L$/.test(node.nodeName) || !node.textContent?.trim(),
			)
		)
			return this.children(el, ctx);
		const box = Array.from(
			el.querySelectorAll('input[type="checkbox"],[role="checkbox"]'),
		).find((input) => input.closest("li") === el);
		const checked =
			el.getAttribute("data-checked") ??
			(box
				? String(
						box.hasAttribute("checked") ||
							box.getAttribute("aria-checked") === "true",
					)
				: null);
		const type =
			checked !== null ? "todo" : level?.ordered ? "numbered" : "bulleted";
		this.flush();
		this.within(
			this.itemFrame(
				type,
				Math.max(0, this.lists.length - 1),
				number,
				checked === "true",
			),
			el,
			ctx,
		);
	}

	private itemFrame(
		type: string,
		indent: number,
		number: number,
		checked = false,
	): Frame {
		const quote =
			this.frame.quote ??
			(/^(quote|callout)$/.test(this.frame.type) ? this.frame : undefined);
		if (quote)
			return {
				type,
				props: {},
				quote,
				prefix: type === "numbered" ? `${number}. ` : "• ",
			};
		const props: Record<string, unknown> = { indent };
		if (type === "todo") props.checked = checked;
		if (type === "numbered" && number > 1) {
			// Something between two items ends the list: go on with its number.
			let i = this.out.length - 1;
			while (isListBlock(this.out[i]) && indentOf(this.out[i]) > indent) i--;
			const before = this.out[i];
			if (before?.type !== "numbered" || indentOf(before) !== indent)
				props.start = number;
		}
		return { type, props };
	}

	/** Word writes list items as paragraphs with their bullet in the text. */
	private wordItem(el: Element, ctx: Context): boolean {
		const level = (el.getAttribute("style") ?? "").match(
			/mso-list:\s*\S+\s+level(\d+)/i,
		)?.[1];
		if (!level) return false;
		const marker =
			Array.from(el.querySelectorAll("span"))
				.find((span) =>
					/mso-list:\s*ignore/i.test(span.getAttribute("style") ?? ""),
				)
				?.textContent?.trim() ?? "";
		const numbered = /^[(（]?[\da-z一二三四五六七八九十]+[.)、）]/i.test(
			marker,
		);
		this.flush();
		this.within(
			this.itemFrame(
				numbered ? "numbered" : "bulleted",
				Number(level) - 1,
				Number.parseInt(marker.replace(/^\D/, ""), 10) || 1,
			),
			el,
			ctx,
		);
		return true;
	}

	/* ------------------------------- others ------------------------------- */

	private image(img: Element, caption?: string, width?: string) {
		const alt = (img.getAttribute("alt") ?? "").trim();
		const small = ["width", "height"].some((side) => {
			const value = img.getAttribute(side);
			return value !== null && /^\d+(px)?$/.test(value) && +value <= 24;
		});
		const src = imageSource(img);
		if (/emoji|emoticon/i.test(classOf(img)) || small) {
			// Emoji and icons in a line of text.
			if (alt && alt.length <= 16) this.runs.push({ text: alt });
			return;
		}
		if (!src || /favicon/i.test(src)) return;
		this.push("image", {
			src,
			alt: caption || alt,
			...percentWidth(width || img.getAttribute("width")),
		});
	}

	private code(pre: Element) {
		this.flush();
		const parts = Array.from(pre.querySelectorAll("code"));
		const root =
			parts.length === 1 ? parts[0] : (pre.querySelector(".cm-content") ?? pre);
		const code =
			parts.length > 1
				? parts.map(codeText).join("\n")
				: codeText(root as Element);
		let language = codeLanguage(pre, root);
		if (root !== pre) {
			// The header can be inside the <pre>…
			const header = pre.cloneNode(true) as Element;
			for (const part of Array.from(
				header.querySelectorAll("code,.cm-content,button"),
			))
				part.remove();
			language ||= codeLabel(header.textContent ?? "") ?? "";
		}
		// …or above it.
		for (let label = this.last(); label; label = this.last()) {
			const named =
				label.type === "paragraph" && this.loose.has(label)
					? codeLabel(textOf(label.content))
					: null;
			if (named === null) break;
			language ||= named;
			this.out.pop();
		}
		if (code) this.push("code", { code, language });
	}

	private table(el: Element, ctx: Context) {
		this.flush();
		const own = (node: Element) => node.closest("table") === el;
		const rows = Array.from(el.querySelectorAll("tr"))
			.filter((row) => own(row) && !isHidden(row))
			.map((row) =>
				Array.from(row.children).filter(
					(cell) => /^T[DH]$/.test(tagOf(cell)) && !isHidden(cell),
				),
			)
			.filter((row) => row.length);
		const cells = rows.flat();
		// Code with a column of line numbers.
		if (
			cells.some(
				(cell) =>
					cell.hasAttribute("data-line-number") ||
					LINE_NUMBER.test(classOf(cell)),
			)
		) {
			const pre = cells
				.filter((cell) => !LINE_NUMBER.test(classOf(cell)))
				.map((cell) => cell.querySelector("pre"))
				.find(Boolean);
			if (pre) return this.code(pre);
			const code = rows.map((row) => codeText(row[row.length - 1])).join("\n");
			return this.push("code", { code, language: codeLanguage(el, el) });
		}
		// Tables that only place things on the page.
		if (
			cells.length <= 1 ||
			el.querySelector("table") ||
			el.getAttribute("role") === "presentation"
		) {
			this.children(el, ctx);
			this.flush();
			return;
		}
		const caption = Array.from(el.children).find((c) => tagOf(c) === "CAPTION");
		if (caption) this.node(caption, ctx);
		const grid: Run[][][] = rows.map(() => []);
		const align: Array<"center" | "right" | null> = [];
		const merges: CellArea[] = [];
		rows.forEach((row, r) => {
			let c = 0;
			for (const cell of row) {
				while (grid[r][c]) c++;
				const span = (name: string, max: number) =>
					Math.min(Math.max(Number(cell.getAttribute(name)) || 1, 1), max);
				const width = span("colspan", 50);
				const height = span("rowspan", rows.length - r);
				for (let y = 0; y < height; y++)
					for (let x = 0; x < width; x++) grid[r + y][c + x] ??= [];
				if (width * height > 1)
					merges.push({ row: r, col: c, rows: height, cols: width });
				const runs = this.tools.toRuns(new HtmlReader(this.tools).read(cell));
				grid[r][c] = r === 0 ? withoutFullBold(runs) : runs;
				const side = styleOf(cell)?.textAlign || cell.getAttribute("align");
				if (width === 1 && (side === "center" || side === "right"))
					align[c] ??= side;
				c += width;
			}
		});
		const columns = Math.max(...grid.map((row) => row.length));
		this.push("table", {
			rows: grid.map((row) =>
				Array.from({ length: columns }, (_, c) => row[c] ?? []),
			),
			align: Array.from({ length: columns }, (_, c) => align[c] ?? null),
			...(merges.length && { merges }),
		});
	}

	/* ----------------------------- afterwards ----------------------------- */

	/** Rich text has no code blocks, only lines in a monospace font. */
	private mergeMonospace() {
		const isCode = (block: Block | undefined) =>
			block?.type === "paragraph" &&
			this.monospace.has(block) &&
			block.content?.every((run) => run.marks?.code);
		const out: Block[] = [];
		for (let i = 0; i < this.out.length; i++) {
			let end = i;
			while (isCode(this.out[end])) end++;
			if (end - i < 2) {
				out.push(this.out[i]);
				continue;
			}
			const code = this.out
				.slice(i, end)
				.map((block) => textOf(block.content))
				.join("\n");
			out.push(this.tools.createBlock("code", { code, language: "" }));
			i = end - 1;
		}
		this.out = out;
	}

	/** Rich text has no headings either, only short lines in larger letters. */
	private guessHeadings() {
		if (this.out.some((block) => block.type === "heading")) return;
		const total = new Map<number, number>();
		for (const sizes of new Set(this.blockSizes.values()))
			for (const [size, n] of sizes)
				total.set(size, (total.get(size) ?? 0) + n);
		const body = [...total].sort((a, b) => b[1] - a[1])[0]?.[0];
		if (!body) return;
		this.out = this.out.map((block) => {
			const sizes = [...(this.blockSizes.get(block)?.keys() ?? [])];
			const text = textOf(block.content);
			if (block.type !== "paragraph" || sizes.length !== 1) return block;
			if (text.length > 80 || text.includes("\n")) return block;
			const ratio = sizes[0] / body;
			const bold = block.content?.every((run) => run.marks?.bold);
			if (ratio < (bold ? 1.12 : 1.3)) return block;
			return this.tools.createBlock(
				"heading",
				{ level: ratio >= 1.7 ? 1 : ratio >= 1.35 ? 2 : 3 },
				withoutFullBold(block.content ?? []),
			);
		});
	}
}

export function htmlToBlocks(html: string, tools: PasteTools): Block[] {
	const doc = new DOMParser().parseFromString(html, "text/html");
	return new HtmlReader(tools).read(doc.body);
}
