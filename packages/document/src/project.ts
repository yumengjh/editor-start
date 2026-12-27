/** Blocks as they are read outside the editor: numbers and references in words. */

import type { DocEditor } from "./editor";
import { BREAK } from "./layout";
import { labelOf, type Resolved } from "./resolve";
import type { DocumentState } from "./state";
import { type FontStack, inlineStyle, styleOf } from "./styles";
import { type DocBlock, type Run, type StyleRule, textOf } from "./types";

export interface Entry {
	level: number;
	text: string;
	number?: string;
	block: string;
}

/** What a contents list shows. */
export function entriesOf({ headings }: Resolved, block: DocBlock) {
	const depth = Number(block.props.depth) || 3;
	const all = headings.filter(({ level, text }) => level <= depth && text);
	const top = Math.min(...all.map(({ level }) => level));
	return all.map((heading) => ({ ...heading, level: heading.level - top }));
}

/**
 * What goes into the HTML of a projected block besides its text. Kept here and
 * not in `props`: those may come from a document of someone else.
 */
const extras = new WeakMap<DocBlock, { css: string; entries?: Entry[] }>();

/** Text like the paragraphs around it: as large, in lines as high. */
export const LISTS = new Set(["bulleted", "numbered", "todo"]);

/** Blocks that come out as they are return themselves, others the same each time. */
export function createProjector() {
	const kept = new WeakMap<DocBlock, { key: string; made: DocBlock }>();
	return <B extends DocBlock>(
		blocks: readonly B[],
		resolved: Resolved,
		styles: Record<string, StyleRule> | undefined,
		lost: string,
		stack?: FontStack,
	): readonly B[] => {
		let changed = false;
		const { zh, latin } = styles?.body?.font ?? {};
		const font = [latin, zh].filter(Boolean).join(", ");
		const size = styles?.body?.size ? `${Number(styles.body.size)}px` : "";
		// A file has no sheet: what is not a paragraph has the font in its text.
		const inFont = (runs: Run[], isList = false) =>
			runs.map((run) => ({
				...run,
				marks: {
					...(font && !run.marks?.code && { "x-font": font }),
					...(size && isList && { size }),
					...run.marks,
				},
			}));
		const out = blocks.map((block) => {
			const number = resolved.numbers.get(block.id) ?? "";
			const id = styleOf(block);
			const own = block.props.align;
			const rule = id && styles?.[id];
			const css = id
				? inlineStyle(
						id,
						// Set back to the left, which the editor's own HTML does not say;
						// in the middle there is no first line to start further in.
						own === "left" ||
							((own === "center" || own === "right") &&
								(rule?.firstLine || id === "abstract"))
							? { ...styles, [id]: { ...rule, align: own } }
							: styles,
						stack,
					)
				: block.type === "toc" && styles?.body
					? // Like the text, but for where its lines begin and end.
						inlineStyle(
							"body",
							{
								body: {
									font: styles.body.font,
									size: styles.body.size,
									lineHeight: styles.body.lineHeight,
								},
							},
							stack,
						)
					: "";
			const isList = LISTS.has(block.type);
			const spread =
				(font && !id && (block.content || block.type === "table")) ||
				(size && isList);
			const entries =
				block.type === "toc"
					? entriesOf(resolved, block).map(
							({ level, text, number, block }) => ({
								level,
								text,
								number,
								block,
							}),
						)
					: undefined;
			const says: string[] = [];
			const content = block.content?.map((run): Run => {
				const label = labelOf(run.marks?.link);
				if (label === undefined) return run;
				const text = resolved.byLabel.get(label)?.text ?? lost;
				says.push(text);
				const { link: _, ...marks } = run.marks ?? {};
				return { ...run, text, marks };
			});
			if (!number && !css && !entries && !says.length && !spread) return block;
			changed = true;
			const key = JSON.stringify([number, css, entries, says, spread]);
			const old = kept.get(block);
			if (old?.key === key) return old.made as B;
			const whole =
				content && (number ? [{ text: spaced(number) }, ...content] : content);
			const { rows } = block.props;
			const made = {
				...block,
				...(whole && { content: spread ? inFont(whole, isList) : whole }),
				...(spread &&
					Array.isArray(rows) && {
						props: {
							...block.props,
							rows: rows.map((row: unknown) =>
								Array.isArray(row)
									? row.map((cell) =>
											Array.isArray(cell) ? inFont(cell) : cell,
										)
									: row,
							),
						},
					}),
			};
			extras.set(made, { css, entries });
			kept.set(block, { key, made });
			return made;
		});
		return changed ? out : blocks;
	};
}

/** "一、" and "（一）" bring their own space. */
export const spaced = (number: string) =>
	/[、）]$/.test(number) ? number : `${number}\u2002`;

const safe = (text: string) =>
	text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/** Only while the pages read it: a file has no use for the ids of blocks. */
let forPages = false;
const mark = (html: string, attributes: string) =>
	html.replace(/^<(\w+)/, `<$1 ${attributes}`);
const named = (html: string, block: DocBlock) =>
	forPages ? mark(html, `data-block="${safe(block.id)}"`) : html;

/** A heading or paragraph in its style. */
export function styledHtml(html: string, block: DocBlock): string {
	const css = extras.get(block)?.css;
	// The editor reads what it can add to right behind the name of the tag.
	return named(css ? mark(html, `style="${css}"`) : html, block).replace(
		/^<(\w+) (data-block="[^"]*") (style="[^"]*")/,
		"<$1 $3 $2",
	);
}

export const captionHtml = (block: DocBlock, text: string) =>
	named(
		`<p class="caption" style="text-align:center"${forPages ? ` data-kind="${safe(String(block.props.kind))}"` : ""}>${text}</p>`,
		block,
	);

export const breakHtml = ({ props }: DocBlock) =>
	forPages
		? `<div ${BREAK}="${props.numbers ? 1 : ""}"></div>`
		: '<div style="break-after: page"></div>';

/** Empty for a document that was not projected: there is nothing to list then. */
export function contentsHtml(block: DocBlock): string {
	const { entries, css } = extras.get(block) ?? {};
	if (!entries) return "";
	const rows = entries.map(({ level, number, text, block: to }) => {
		const said = `${number ? safe(spaced(number)) : ""}${safe(text)}`;
		const start = `<div style="padding-left:${level * 1.4}em"`;
		return forPages
			? `${start} data-to="${safe(to)}"><span>${said}</span><i></i></div>`
			: `${start}>${said}</div>`;
	});
	return `<nav class="toc"${css ? ` style="${css}"` : ""}>${rows.join("")}</nav>`;
}

export function titleOf(editor: DocEditor, state: DocumentState): string {
	const { info } = state.settings();
	const blocks = editor.getBlocks();
	const titled =
		blocks.find((block) => block.props.style === "title") ??
		blocks.find((block) => block.type === "heading");
	return String(info?.title ?? (titled ? textOf(titled) : ""));
}

/** The file that the editor makes, as elements, and what its sheet says. */
export async function readForPages(editor: DocEditor, state: DocumentState) {
	forPages = true;
	let file: File;
	try {
		file = editor.getFile("html");
	} finally {
		forPages = false;
	}
	const made = new DOMParser().parseFromString(await file.text(), "text/html");
	for (const script of made.querySelectorAll("script")) script.remove();
	const css = [...made.querySelectorAll("head style")]
		.map((style) => style.textContent)
		.join("\n")
		// There is no body in there; its width is that of the paper.
		.replace(
			/(^|\})body\{max-width:[^;]*;margin:[^;]*;padding:[^;]*;/g,
			"$1.body{",
		);
	return {
		css,
		title: titleOf(editor, state),
		nodes: [...made.body.children].map(
			(node) => document.importNode(node, true) as HTMLElement,
		),
	};
}
