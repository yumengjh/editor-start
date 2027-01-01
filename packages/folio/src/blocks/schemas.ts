import { type CodeBlockProps, fenceInfo, parseFenceInfo } from "../code/info";
import { writeMarks } from "../code/marks";
import { encodeHref, escapeLineStarts } from "../markdown/inline";
import { escapeHtml, leadingSize, textOf } from "../model/inline";
import {
	type AttachmentProps,
	figureCss,
	formatBytes,
	htmlAttributes,
	type ImageProps,
	imageAlign,
	imageCaption,
	imageWidth,
	nameFromUrl,
	readAttributes,
	safeFileHref,
	safeImageSrc,
} from "../model/media";
import {
	createBlock,
	type MarkdownBlockParser,
	registerSchema,
} from "../model/schema";
import {
	parseSticker,
	STICKER_WIDTH,
	type StickerProps,
	stickerHtml,
	stickerMarkdown,
} from "../model/sticker";
import {
	cleanLook,
	readLook,
	type TableProps,
	tableLayout,
	tableOption,
	writeLook,
} from "../model/table";
import type { Block, Run } from "../model/types";
import {
	type Align,
	type CalloutVariant,
	calloutVariant,
	headingLevel,
	tableAlignment,
} from "./props";

export { type Align, CALLOUT_VARIANTS, type CalloutVariant } from "./props";

/* ------------------------------------------------------------------ */
/* Text blocks                                                         */
/* ------------------------------------------------------------------ */

registerSchema({
	type: "paragraph",
	content: true,
	indentable: true,
	defaults: () => ({}),
	toMarkdown: (b, ctx) => escapeLineStarts(ctx.inline(b.content)),
	toHtml: (b, ctx) => `<p>${ctx.inlineHtml(b.content)}</p>`,
});

const headingParser: MarkdownBlockParser = {
	priority: 90,
	interruptsParagraph: true,
	parse(lines, index, ctx) {
		const m = lines[index].match(
			/^ {0,3}(#{1,6})(?:[ \t]+(.*?))?(?:[ \t]+#+)?[ \t]*$/,
		);
		if (!m) return null;
		const block = ctx.createBlock(
			"heading",
			{ level: m[1].length },
			ctx.parseInline(m[2] ?? ""),
		);
		return { blocks: [block], next: index + 1 };
	},
};

registerSchema<{ level: number }>({
	type: "heading",
	content: true,
	indentable: true,
	defaults: () => ({ level: 1 }),
	parsers: [headingParser],
	toMarkdown: (b, ctx) =>
		`${"#".repeat(headingLevel(b.props.level))} ${ctx.inline(b.content).replace(/\n/g, " ")}`,
	toHtml: (b, ctx) => {
		const level = headingLevel(b.props.level);
		return `<h${level}>${ctx.inlineHtml(b.content)}</h${level}>`;
	},
});

function quoteLines(lines: string[], index: number) {
	const out: string[] = [];
	let i = index;
	while (i < lines.length && /^ {0,3}>/.test(lines[i])) {
		out.push(lines[i].replace(/^ {0,3}> ?/, ""));
		i++;
	}
	return { inner: out, next: i };
}

function prefixQuote(text: string) {
	return text
		.split("\n")
		.map((l) => (l ? `> ${l}` : ">"))
		.join("\n");
}

registerSchema({
	type: "quote",
	content: true,
	indentable: true,
	defaults: () => ({}),
	parsers: [
		{
			priority: 80,
			interruptsParagraph: true,
			parse(lines, index, ctx) {
				if (!/^ {0,3}>/.test(lines[index])) return null;
				const { inner, next } = quoteLines(lines, index);
				const block = ctx.createBlock(
					"quote",
					{},
					ctx.parseInline(inner.join("\n")),
				);
				return { blocks: [block], next };
			},
		},
	],
	toMarkdown: (b, ctx) => prefixQuote(escapeLineStarts(ctx.inline(b.content))),
	toHtml: (b, ctx) =>
		`<blockquote><p>${ctx.inlineHtml(b.content)}</p></blockquote>`,
});

const GFM_ALERT: Record<string, CalloutVariant> = {
	NOTE: "note",
	IMPORTANT: "note",
	TIP: "tip",
	WARNING: "warning",
	CAUTION: "danger",
};
const ALERT_OF: Record<CalloutVariant, string> = {
	note: "NOTE",
	tip: "TIP",
	warning: "WARNING",
	danger: "CAUTION",
};

registerSchema<{ variant: CalloutVariant }>({
	type: "callout",
	content: true,
	defaults: () => ({ variant: "note" }),
	parsers: [
		{
			priority: 85,
			interruptsParagraph: true,
			parse(lines, index, ctx) {
				if (!/^ {0,3}>/.test(lines[index])) return null;
				const { inner, next } = quoteLines(lines, index);
				const m = inner[0]?.match(/^\[!(\w+)\][ \t]*(.*)$/);
				const variant = m && GFM_ALERT[m[1].toUpperCase()];
				if (!m || !variant) return null;
				const body = [m[2], ...inner.slice(1)].filter(
					(l, i) => i > 0 || l.trim(),
				);
				const block = ctx.createBlock(
					"callout",
					{ variant },
					ctx.parseInline(body.join("\n")),
				);
				return { blocks: [block], next };
			},
		},
	],
	toMarkdown: (b, ctx) => {
		const body = escapeLineStarts(ctx.inline(b.content));
		return prefixQuote(
			`[!${ALERT_OF[calloutVariant(b.props.variant)]}]\n${body}`,
		);
	},
	toHtml: (b, ctx) =>
		`<div class="callout callout-${calloutVariant(b.props.variant)}"><p>${ctx.inlineHtml(
			b.content,
		)}</p></div>`,
});

/* ------------------------------------------------------------------ */
/* Lists                                                               */
/* ------------------------------------------------------------------ */

const ITEM = /^( *)([-*+]|\d{1,9}[.)])(?:[ \t]+(.*))?$/;

const listParser: MarkdownBlockParser = {
	priority: 70,
	interruptsParagraph: true,
	parse(lines, index, ctx) {
		if (!ITEM.test(lines[index])) return null;
		const blocks: Block[] = [];
		const texts: string[] = [];
		const spans: number[] = [];
		const stack: Array<{ marker: number; content: number; type: string }> = [];
		let i = index;
		while (i < lines.length) {
			const line = lines[i];
			if (!line.trim()) {
				// A blank line continues the list only if more items follow.
				let j = i + 1;
				while (j < lines.length && !lines[j].trim()) j++;
				if (
					j < lines.length &&
					(ITEM.test(lines[j]) || /^ {2,}\S/.test(lines[j]))
				) {
					i = j;
					continue;
				}
				break;
			}
			const m = line.match(ITEM);
			if (m && !/^ {0,3}([-*_])(\s*\1){2,}\s*$/.test(line)) {
				const spaces = m[1].length;
				let level = 0;
				while (stack.length) {
					const top = stack[stack.length - 1];
					if (spaces >= top.marker + 2) {
						level = stack.length;
						break;
					}
					if (spaces >= top.marker) {
						stack.pop();
						level = stack.length;
						break;
					}
					stack.pop();
				}
				let text = m[3] ?? "";
				const ordered = /\d/.test(m[2]);
				let type = ordered ? "numbered" : "bulleted";
				const props: Record<string, unknown> = { indent: level };
				const task = !ordered && text.match(/^\[([ xX])\](?:[ \t]+(.*)|$)/);
				if (task) {
					type = "todo";
					props.checked = task[1] !== " ";
					text = task[2] ?? "";
				}
				if (ordered) {
					const n = Number.parseInt(m[2], 10);
					const prevSameLevel = [...blocks]
						.reverse()
						.find((b) => (b.props.indent as number) <= level);
					const continues =
						prevSameLevel &&
						prevSameLevel.props.indent === level &&
						prevSameLevel.type === "numbered";
					if (!continues && n !== 1) props.start = n;
				}
				stack.push({ marker: spaces, content: spaces + m[2].length + 1, type });
				blocks.push(ctx.createBlock(type, props));
				texts.push(text);
				spans.push(i);
				i++;
				continue;
			}
			// Indented continuation line of the previous item.
			if (blocks.length && /^ {2,}\S/.test(line)) {
				texts[texts.length - 1] += `\n${line.trim()}`;
				i++;
				continue;
			}
			break;
		}
		blocks.forEach((b, n) => {
			b.content = ctx.parseInline(texts[n]);
		});
		return { blocks, next: i, spans };
	},
};

const listHtml = (b: Block, inline: (r?: Run[]) => string) => inline(b.content);

registerSchema<{ indent: number }>({
	type: "bulleted",
	content: true,
	defaults: () => ({ indent: 0 }),
	continueOnEnter: true,
	exitOnEmptyEnter: true,
	indentable: true,
	list: { marker: () => "-" },
	parsers: [listParser],
	toMarkdown: (b, ctx) => ctx.inline(b.content),
	toHtml: (b, ctx) => listHtml(b, ctx.inlineHtml),
});

registerSchema<{ indent: number; start?: number }>({
	type: "numbered",
	content: true,
	defaults: () => ({ indent: 0 }),
	continueOnEnter: true,
	exitOnEmptyEnter: true,
	indentable: true,
	list: { marker: (_b, n) => `${n}.` },
	toMarkdown: (b, ctx) => ctx.inline(b.content),
	toHtml: (b, ctx) => listHtml(b, ctx.inlineHtml),
});

function tickBox({ props, content }: Block): string {
	const size = leadingSize(content);
	return `<input type="checkbox" disabled${props.checked ? " checked" : ""}${size ? ` style="font-size: ${size}"` : ""}>`;
}

registerSchema<{ indent: number; checked: boolean }>({
	type: "todo",
	content: true,
	defaults: () => ({ indent: 0, checked: false }),
	continueOnEnter: true,
	exitOnEmptyEnter: true,
	indentable: true,
	list: { marker: () => "-" },
	toMarkdown: (b, ctx) =>
		`[${b.props.checked ? "x" : " "}] ${ctx.inline(b.content)}`,
	toHtml: (b, ctx) => `${tickBox(b)} ${ctx.inlineHtml(b.content)}`,
	// The text apart from the box, so that its lines stay beside it, and apart
	// from the steps beneath, so that only it is struck out: see render.css.
	toView: (b, ctx) =>
		`${tickBox(b)} <span class="task-text">${ctx.inlineHtml(b.content)}</span>`,
});

/* ------------------------------------------------------------------ */
/* Code                                                                */
/* ------------------------------------------------------------------ */

const displayAttribute = (name: string, on: unknown) =>
	typeof on === "boolean" ? ` data-${name}="${on}"` : "";

/** For the readers' side, `render/code.ts`. */
function displayAttributes(props: CodeBlockProps): string {
	const marks = writeMarks(props.marks);
	return [
		displayAttribute("wrap", props.wrap),
		displayAttribute("line-numbers", props.lineNumbers),
		props.collapsed === true ? ' data-collapsed="true"' : "",
		marks && ` data-marks="${marks}"`,
	].join("");
}

registerSchema<CodeBlockProps>({
	type: "code",
	content: false,
	defaults: () => ({ language: "", code: "" }),
	parsers: [
		{
			priority: 100,
			interruptsParagraph: true,
			parse(lines, index, ctx) {
				const m = lines[index].match(/^ {0,3}(`{3,}|~{3,})([^`]*)$/);
				if (!m) return null;
				const fence = m[1];
				const close = new RegExp(
					`^ {0,3}${fence[0]}{${fence.length},}[ \\t]*$`,
				);
				let end = index + 1;
				while (end < lines.length && !close.test(lines[end])) end++;
				const code = lines.slice(index + 1, end).join("\n");
				const block = ctx.createBlock("code", {
					...parseFenceInfo(m[2]),
					code,
				});
				return { blocks: [block], next: Math.min(end + 1, lines.length) };
			},
		},
	],
	plainText: (b) => b.props.code,
	toMarkdown: (b) => {
		let fence = "```";
		while (b.props.code.includes(fence)) fence += "`";
		return `${fence}${fenceInfo(b.props)}\n${b.props.code}\n${fence}`;
	},
	toHtml: (b) =>
		`<pre${displayAttributes(b.props)}><code${
			b.props.language
				? ` class="language-${escapeHtml(b.props.language)}"`
				: ""
		}>${escapeHtml(b.props.code)}</code></pre>`,
});

/* ------------------------------------------------------------------ */
/* Divider                                                             */
/* ------------------------------------------------------------------ */

registerSchema({
	type: "divider",
	content: false,
	defaults: () => ({}),
	parsers: [
		{
			priority: 95,
			interruptsParagraph: true,
			parse(lines, index, ctx) {
				if (!/^ {0,3}([-*_])([ \t]*\1){2,}[ \t]*$/.test(lines[index]))
					return null;
				return { blocks: [ctx.createBlock("divider")], next: index + 1 };
			},
		},
	],
	plainText: () => "",
	toMarkdown: () => "---",
	toHtml: () => "<hr>",
});

/* ------------------------------------------------------------------ */
/* Image                                                               */
/* ------------------------------------------------------------------ */

const MARKDOWN_IMAGE =
	/^ {0,3}!\[((?:\\.|[^\]\\])*)\]\(\s*(?:<([^<>]*)>|([^\s)<>]*))(?:\s+(?:"((?:\\.|[^"\\])*)"|'((?:\\.|[^'\\])*)'))?\s*\)[ \t]*$/;
const ATTRS = `((?:[^"'<>]|"[^"]*"|'[^']*')*)`;
/** An image with a width or alignment: `<p align="right"><img … width="50%"></p>`. */
const HTML_IMAGE = new RegExp(
	`^ {0,3}(?:<p align="(left|center|right)">)?<img(?=\\s)${ATTRS}>(</p>)?[ \\t]*$`,
	"i",
);

function parseImageLine(line: string): ImageProps | null {
	const md = line.match(MARKDOWN_IMAGE);
	if (md) {
		const caption = md[4] ?? md[5];
		return {
			src: md[2] ?? md[3] ?? "",
			alt: md[1].replace(/\\(.)/g, "$1"),
			...(caption === undefined
				? null
				: { caption: caption.replace(/\\([!-/:-@[-`{-~])/g, "$1") }),
		};
	}
	const html = line.match(HTML_IMAGE);
	if (!html || Boolean(html[1]) !== Boolean(html[3])) return null;
	const attrs = readAttributes(html[2], ["src", "alt", "title", "width"]);
	if (attrs?.src === undefined) return null;
	const percent = attrs.width?.match(/^(\d+(?:\.\d+)?)%$/);
	const width = imageWidth(percent ? Number(percent[1]) : undefined);
	if (attrs.width !== undefined && width === undefined) return null;
	const align = imageAlign(html[1]?.toLowerCase());
	return {
		src: attrs.src,
		alt: attrs.alt ?? "",
		...(attrs.title === undefined ? null : { caption: attrs.title }),
		...(width === undefined ? null : { width }),
		...(align ? { align } : null),
	};
}

registerSchema<ImageProps>({
	type: "image",
	content: false,
	defaults: () => ({ src: "", alt: "" }),
	parsers: [
		{
			priority: 50,
			interruptsParagraph: true,
			parse(lines, index, ctx) {
				const props = parseImageLine(lines[index]);
				return props
					? { blocks: [ctx.createBlock("image", props)], next: index + 1 }
					: null;
			},
		},
	],
	plainText: (b) => imageCaption(b.props),
	pictures: {
		of: (b) => [b.props.src],
		swap: (b, from, to) => (b.props.src === from ? { src: to } : null),
	},
	toMarkdown: (b) => {
		const { src, caption } = b.props;
		const width = imageWidth(b.props.width);
		const align = imageAlign(b.props.align);
		// Markdown has no image size or alignment: HTML that GitHub renders too.
		if (width !== undefined || align) {
			const img = `<img${htmlAttributes({
				src,
				alt: b.props.alt,
				title: caption,
				width: width === undefined ? undefined : `${width}%`,
			})}>`;
			return align ? `<p align="${align}">${img}</p>` : img;
		}
		const alt = b.props.alt
			.replace(/[\r\n]+/g, " ")
			.replace(/([\\[\]])/g, "\\$1");
		const title =
			caption === undefined
				? ""
				: ` "${caption.replace(/[\r\n]+/g, " ").replace(/(["\\])/g, "\\$1")}"`;
		// With a title, an empty address needs its brackets.
		return `![${alt}](${src || !title ? encodeHref(src) : "<>"}${title})`;
	},
	toHtml: (b) => {
		const caption = imageCaption(b.props);
		const css = figureCss(b.props);
		const wide =
			imageWidth(b.props.width) === undefined ? "" : ' style="width: 100%"';
		return `<figure${css ? ` style="${css}"` : ""}><img src="${escapeHtml(
			safeImageSrc(b.props.src),
		)}" alt="${escapeHtml(b.props.alt)}"${wide}>${
			caption ? `<figcaption>${escapeHtml(caption)}</figcaption>` : ""
		}</figure>`;
	},
});

/* ------------------------------------------------------------------ */
/* Sticker                                                             */
/* ------------------------------------------------------------------ */

registerSchema<StickerProps>({
	type: "sticker",
	content: false,
	defaults: () => ({ src: "", name: "", width: STICKER_WIDTH, place: "line" }),
	parsers: [
		{
			// Before the picture it otherwise is.
			priority: 51,
			interruptsParagraph: true,
			parse(lines, index, ctx) {
				const props = parseSticker(lines[index]);
				return props
					? { blocks: [ctx.createBlock("sticker", props)], next: index + 1 }
					: null;
			},
		},
	],
	floats: (b) => b.props.place === "free",
	// Decoration: its name is not part of the text.
	plainText: () => "",
	toMarkdown: (b) => stickerMarkdown(b.props),
	toHtml: (b) => stickerHtml(b.props),
});

/* ------------------------------------------------------------------ */
/* Attachment                                                          */
/* ------------------------------------------------------------------ */

const HTML_ATTACHMENT = new RegExp(
	`^ {0,3}<a(?=\\s)${ATTRS}>[^<]*</a>[ \\t]*$`,
	"i",
);

const attachmentName = (props: AttachmentProps) =>
	props.name || nameFromUrl(props.src) || "file";

registerSchema<AttachmentProps>({
	type: "attachment",
	content: false,
	defaults: () => ({ src: "", name: "" }),
	parsers: [
		{
			priority: 50,
			interruptsParagraph: true,
			parse(lines, index, ctx) {
				const m = lines[index].match(HTML_ATTACHMENT);
				const attrs =
					m && readAttributes(m[1], ["href", "download", "data-size"]);
				// `download` is what tells an attachment from a link.
				if (attrs?.href === undefined || attrs.download === undefined)
					return null;
				const size = /^\d+$/.test(attrs["data-size"] ?? "")
					? Number(attrs["data-size"])
					: undefined;
				const block = ctx.createBlock("attachment", {
					src: attrs.href,
					name: attrs.download,
					...(size === undefined ? null : { size }),
				});
				return { blocks: [block], next: index + 1 };
			},
		},
	],
	plainText: (b) => b.props.name,
	toMarkdown: (b) => {
		const { src, name, size } = b.props;
		const label = attachmentName(b.props).replace(/[\r\n]+/g, " ");
		return `<a${htmlAttributes({
			href: src,
			download: name,
			"data-size":
				typeof size === "number" ? String(Math.round(size)) : undefined,
		})}>${escapeHtml(label)}</a>`;
	},
	toHtml: (b) => {
		const name = escapeHtml(attachmentName(b.props));
		const size = formatBytes(b.props.size);
		const [, kind] = /\.(\w{1,5})$/.exec(attachmentName(b.props)) ?? [];
		return `<p class="attachment"><a href="${escapeHtml(
			safeFileHref(b.props.src),
		)}" download="${name}"${kind ? ` data-ext="${kind}"` : ""}>${name}</a>${size ? ` <span>${size}</span>` : ""}</p>`;
	},
});

/* ------------------------------------------------------------------ */
/* Table                                                               */
/* ------------------------------------------------------------------ */

export type { TableProps } from "../model/table";

const SEPARATOR = /^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/;

function splitRow(line: string): string[] {
	let s = line.trim();
	if (s.startsWith("|")) s = s.slice(1);
	if (s.endsWith("|") && !s.endsWith("\\|")) s = s.slice(0, -1);
	const cells: string[] = [];
	let cur = "";
	for (let i = 0; i < s.length; i++) {
		if (s[i] === "\\" && s[i + 1] === "|") {
			cur += "|";
			i++;
		} else if (s[i] === "|") {
			cells.push(cur.trim());
			cur = "";
		} else cur += s[i];
	}
	cells.push(cur.trim());
	return cells;
}

export function emptyTable(rows = 3, cols = 3): TableProps {
	return {
		rows: Array.from({ length: rows }, () =>
			Array.from({ length: cols }, () => []),
		),
		align: Array.from({ length: cols }, () => null),
	};
}

registerSchema<TableProps>({
	type: "table",
	content: false,
	defaults: () => emptyTable(),
	parsers: [
		{
			priority: 60,
			interruptsParagraph: true,
			parse(lines, index, ctx) {
				const head = lines[index];
				const sep = lines[index + 1];
				if (!head?.includes("|") || !sep || !SEPARATOR.test(sep)) return null;
				const header = splitRow(head);
				const align: Align[] = splitRow(sep).map((c) =>
					c.startsWith(":") && c.endsWith(":")
						? "center"
						: c.endsWith(":")
							? "right"
							: c.startsWith(":")
								? "left"
								: null,
				);
				if (align.length !== header.length) return null;
				const rows: string[][] = [header];
				let i = index + 2;
				while (i < lines.length && lines[i].trim() && lines[i].includes("|")) {
					rows.push(splitRow(lines[i]));
					i++;
				}
				const cols = header.length;
				const cellRuns = rows.map((r) =>
					Array.from({ length: cols }, (_, c) =>
						ctx.parseInline((r[c] ?? "").replace(/<br\s*\/?>/gi, "\n")),
					),
				);
				const props: TableProps = { rows: cellRuns, align };
				const look = readLook(lines[i]);
				if (look) {
					Object.assign(props, cleanLook({ ...props, ...look }));
					i++;
				}
				return { blocks: [ctx.createBlock("table", props)], next: i };
			},
		},
	],
	// Of the cells that show, as a search finds them on the page.
	plainText: (b) => {
		const { covered } = tableLayout(b.props);
		return b.props.rows
			.flatMap((row, r) => row.filter((_, c) => !covered(r, c)))
			.map((cell) => textOf(cell))
			.join(" ");
	},
	toMarkdown: (b, ctx) => {
		const cell = (runs: Run[]) =>
			ctx.inline(runs).replace(/\|/g, "\\|").replace(/\n/g, "<br>") || " ";
		const lines = b.props.rows.map((row) => `| ${row.map(cell).join(" | ")} |`);
		const sep = b.props.align.map((a) =>
			a === "center"
				? ":---:"
				: a === "right"
					? "---:"
					: a === "left"
						? ":---"
						: "---",
		);
		lines.splice(1, 0, `| ${sep.join(" | ")} |`);
		const look = writeLook(b.props);
		if (look) lines.push(look);
		return lines.join("\n");
	},
	toHtml: (b, ctx) => {
		const { props } = b;
		const layout = tableLayout(props);
		const row = (cells: Run[][], r: number) => {
			const tag = r === 0 ? "th" : "td";
			const html = cells.map((runs, c) => {
				if (layout.covered(r, c)) return "";
				const { rows, cols } = layout.span(r, c);
				const align = tableAlignment(props.align?.[c]);
				const fill = layout.fill(r, c);
				const style = [
					align && `text-align:${align}`,
					fill && `background-color:${fill}`,
				]
					.filter(Boolean)
					.join(";");
				return `<${tag}${layout.shaded(r, c) ? " data-shaded" : ""}${
					rows > 1 ? ` rowspan="${rows}"` : ""
				}${cols > 1 ? ` colspan="${cols}"` : ""}${
					style ? ` style="${style}"` : ""
				}>${ctx.inlineHtml(runs)}</${tag}>`;
			});
			return `<tr>${html.join("")}</tr>`;
		};
		const [head = [], ...body] = props.rows;
		const rest = body.map((cells, i) => row(cells, i + 1)).join("");
		const open = openBorders(props);
		// A cell cannot span from the head into the body: then it is all body.
		const whole = layout.merges.some((area) => !area.row && area.rows > 1);
		return `<table${open ? ` data-open="${open}"` : ""}>${
			whole
				? `<tbody>${row(head, 0)}${rest}</tbody>`
				: `<thead>${row(head, 0)}</thead><tbody>${rest}</tbody>`
		}</table>`;
	},
});

/** The borders a table does not draw, for the stylesheet. */
export const openBorders = (props: TableProps): string | undefined =>
	[
		!tableOption(props, "endBorders") && "ends",
		!tableOption(props, "sideBorders") && "sides",
		!tableOption(props, "innerBorders") && "inner",
	]
		.filter(Boolean)
		.join(" ") || undefined;

export { createBlock };
