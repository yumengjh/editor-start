import {
	type Caret,
	caretIn,
	type DocEditor,
	make,
	type PanelContext,
	type SlotContext,
} from "./editor";
import { fontStyle } from "./fonts";
import { icons } from "./icons";
import { messages } from "./locale";
import {
	PAGE_BREAK,
	readCaption,
	readFrontMatter,
	TOC,
	takeAttributes,
	writeAttributes,
	writeCaption,
	writeFrontMatter,
} from "./markdown";
import { referencePanel, stylePanel } from "./panels";
import {
	breakHtml,
	captionHtml,
	contentsHtml,
	entriesOf,
	spaced,
	styledHtml,
} from "./project";
import { labelOf, referenceTo, type Target, tidyReferences } from "./resolve";
import { pageOf } from "./setup";
import { documentSide, SIDE } from "./side";
import { DocumentState } from "./state";
import { alignOf, styleOf, wordSizes } from "./styles";
import type { CaptionKind, DocBlock, Run } from "./types";

const STYLE = "docStyle";
const REFERENCE = "docReference";
/** What a caption can belong to, and what it is called there. */
const CAPTIONED: Record<string, CaptionKind> = {
	image: "figure",
	board: "figure",
	table: "table",
	code: "code",
};
/** Above a table, below everything else: that is where readers look. */
const isAbove = (kind: CaptionKind) => kind === "table";

interface Reader {
	parseInline(text: string): Run[];
	createBlock(
		type: string,
		props?: Record<string, unknown>,
		content?: Run[],
	): DocBlock;
	readonly atStart: boolean;
}
interface Writer {
	inline(runs: Run[] | undefined): string;
	inlineHtml(runs: Run[] | undefined): string;
}

const newLabel = (kind: string) =>
	`${kind}:${Math.random().toString(36).slice(2, 8)}`;

export type DocumentPlugin = ReturnType<typeof documentPlugin>;

/**
 * Numbered headings, captions, references that follow them, a table of
 * contents, and styles that change in the whole document at once.
 */
export function documentPlugin() {
	/** By their store: the editor a host holds is not the object plugins get. */
	const states = new WeakMap<object, DocumentState>();
	const sides = new WeakMap<object, ReturnType<typeof documentSide>>();
	const open = new WeakMap<object, { close(): void }>();
	const stateOf = (editor: DocEditor) => {
		let state = states.get(editor.store);
		if (!state) {
			state = new DocumentState(editor);
			states.set(editor.store, state);
		}
		return state;
	};

	/**
	 * Taken out of an editor that still shows such blocks: their types stay known
	 * to the page, but nothing is worked out for them any more.
	 */
	const gone = new WeakSet<object>();
	const numberOf = (editor: DocEditor, block: DocBlock) =>
		gone.has(editor.store)
			? undefined
			: stateOf(editor).resolved.numbers.get(block.id);

	const number = {
		watch: (editor: DocEditor, block: DocBlock) =>
			numberOf(editor, block) ?? "",
		render(host: HTMLElement, first: SlotContext) {
			const draw = ({ editor, block }: SlotContext) => {
				const own = numberOf(editor, block);
				const name = spaced(own ?? "") === own ? "yd-no yd-tight" : "yd-no";
				host.replaceChildren(...(own ? [make("div", name, own)] : []));
			};
			draw(first);
			return { update: draw };
		},
	};

	/** Beside what the caret is in or what is selected; its caret is in it then. */
	const addCaption = (editor: DocEditor) => {
		const blocks = editor.getBlocks();
		const target = editor.getTargets().at(-1);
		let at = target
			? blocks.findIndex((block) => block.id === target.id)
			: blocks.length - 1;
		// Written on right below a picture: that is what it is about.
		if (!CAPTIONED[blocks[at]?.type] && CAPTIONED[blocks[at - 1]?.type]) at--;
		const kind = CAPTIONED[blocks[at]?.type] ?? "figure";
		const place = isAbove(kind) ? at : at + 1;
		// There is one already: go there.
		const near = blocks[isAbove(kind) ? at - 1 : at + 1];
		if (near?.type === "caption" && near.props.kind === kind)
			return editor.store.focus(near.id, "end");
		const id = `cap${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
		editor.store.commit([
			...blocks.slice(0, place),
			{
				id,
				type: "caption",
				props: { kind, label: newLabel(kind) },
				content: [],
			},
			...blocks.slice(place),
		]);
		requestAnimationFrame(() => editor.store.focus(id, "start"));
	};

	const refer = (editor: DocEditor, target: Target, caret: Caret | null) => {
		let { label } = target;
		if (!label) {
			label = newLabel("sec");
			editor.updateBlocks([target.block], { props: { label } });
		}
		const block = caret && editor.getBlock(caret.block);
		if (!caret || !block?.content) return;
		const next: Run[] = [];
		let left = caret.offset;
		let done = false;
		const add = () => {
			next.push({ text: "@", marks: { link: referenceTo(label) } });
			done = true;
		};
		for (const run of block.content) {
			if (done || left > run.text.length) {
				next.push(run);
				left -= run.text.length;
				continue;
			}
			if (left > 0) next.push({ ...run, text: run.text.slice(0, left) });
			add();
			if (left < run.text.length)
				next.push({ ...run, text: run.text.slice(left) });
		}
		if (!done) add();
		editor.updateBlocks([block.id], { content: next });
		requestAnimationFrame(() => editor.store.focus(block.id, caret.offset + 1));
	};

	/** At the top: a cover, the contents, and the text with pages from 1 on. */
	const addCover = (editor: DocEditor) => {
		const { t } = editor;
		const all = editor.getBlocks();
		const settings = all.filter((block) => block.type === "document");
		const rest = all.filter((block) => block.type !== "document");
		const { info } = stateOf(editor).settings();
		const stamp = Date.now().toString(36);
		let n = 0;
		const block = (type: string, props = {}, text?: string): DocBlock => ({
			id: `cover${stamp}${n++}`,
			type,
			props,
			...(text !== undefined && { content: text ? [{ text }] : [] }),
		});
		const line = (style: string, text: string) =>
			block("paragraph", { style }, text);
		const date = new Date().toLocaleDateString(editor.locale, {
			year: "numeric",
			month: "long",
			day: "numeric",
		});
		const title = line("title", String(info?.title ?? t("doc.coverTitle")));
		editor.store.commit([
			...settings,
			title,
			line("subtitle", String(info?.subtitle ?? t("doc.coverSubtitle"))),
			block("divider"),
			...t("doc.coverInfo", { date })
				.split("|")
				.map((text) => line("info", text)),
			block("pagebreak"),
			...(rest.some((each) => each.type === "toc") ? [] : [block("toc")]),
			block("pagebreak", { numbers: true }),
			...rest,
		]);
		requestAnimationFrame(() => editor.store.focus(title.id, "end"));
	};

	const preview = async (editor: DocEditor) => {
		const state = stateOf(editor);
		const { openPages } = await import("./pages");
		openPages(editor, state, pageOf(state.settings().page));
	};

	/** The document as a .docx, for a host to share or save in its own way. */
	const toWord = async (editor: DocEditor) => {
		const { makeWord } = await import("./word");
		return makeWord(editor, stateOf(editor));
	};
	/** Saves it, and says what could not be taken along. */
	const saveWord = async (editor: DocEditor) => {
		const { file, skipped } = await toWord(editor);
		const link = document.createElement("a");
		link.href = URL.createObjectURL(file);
		link.download = file.name;
		link.click();
		setTimeout(() => URL.revokeObjectURL(link.href), 60_000);
		return [...skipped].map(([type, n]) => {
			const key = `blocks.${type}`;
			const name = editor.t(key);
			return `${name === key ? type : name} × ${n}`;
		});
	};

	/** Takes in a .docx, and says what did not come along as it was. */
	const openWord = async (
		editor: DocEditor,
		file: File,
		{ replace = false }: { replace?: boolean } = {},
	) => {
		const { readWord } = await import("./readWord");
		return readWord(editor, stateOf(editor), file, replace);
	};

	const toggleSide = (editor: DocEditor) => {
		if (editor.getSide() === SIDE) return open.get(editor.store)?.close();
		let side = sides.get(editor.store);
		if (!side) {
			side = documentSide(
				stateOf(editor),
				editor,
				() => preview(editor),
				() => saveWord(editor),
				(file, replace) => openWord(editor, file, { replace }),
			);
			sides.set(editor.store, side);
		}
		open.set(editor.store, editor.openSide(side));
		// On a phone it comes up from below, where the keyboard and its toolbar are.
		const active = document.activeElement;
		if (
			matchMedia("(pointer: coarse)").matches &&
			active instanceof HTMLElement &&
			editor.root?.contains(active)
		)
			active.blur();
	};

	/** What is being typed with an input method is left alone until it is done. */
	let composing = false;
	const tidy = (editor: DocEditor, ids: readonly string[] | undefined) => {
		if (composing) return;
		const blocks = ids
			? ids.flatMap((id) => editor.getBlock(id) ?? [])
			: editor.getBlocks();
		for (const block of blocks) {
			const content = tidyReferences(block.content);
			if (!content) continue;
			const selection = getSelection();
			const caret = selection?.isCollapsed ? caretIn(editor) : null;
			editor.updateBlocks([block.id], { content }, { history: false });
			if (caret?.block === block.id) editor.store.focus(block.id, caret.offset);
		}
	};

	const writable = (editor: DocEditor & { getMode?(): string }) =>
		!["source", "split"].includes(editor.getMode?.() ?? "");
	const isCaptioned = (editor: DocEditor) =>
		Boolean(CAPTIONED[editor.getTargets()[0]?.type]);

	const attributes = {
		toMarkdown: writeAttributes,
		fromMarkdown: takeAttributes,
		toHtml: styledHtml,
		className: (block: DocBlock) => `yd-s-${styleOf(block) ?? "none"}`,
	};

	return {
		name: "document",
		/** For the toolbars: a style may center, or have lines of its own height. */
		blockStyle(block: DocBlock, editor: DocEditor) {
			const id = styleOf(block);
			if (!id) return undefined;
			const { styles } = stateOf(editor).settings();
			return {
				align: alignOf(styles, id),
				lineHeight: styles?.[id]?.lineHeight,
			};
		},
		textStyles: [fontStyle],
		sizes: ({ locale }: { locale: string }) =>
			wordSizes(locale.startsWith("zh")),
		messages,
		blocks: [
			{
				type: "document",
				slash: false as const,
				schema: {
					plainText: () => "",
					toHtml: () => "",
					toMarkdown: (block: DocBlock) => writeFrontMatter(block.props),
					parsers: [
						{
							priority: 900,
							parse(lines: string[], index: number, ctx: Reader) {
								if (index !== 0 || !ctx.atStart) return null;
								const found = readFrontMatter(lines);
								return (
									found && {
										blocks: [ctx.createBlock("document", { ...found.props })],
										next: found.next,
									}
								);
							},
						},
					],
				},
				// Only seen where changes to it are looked at.
				render(host: HTMLElement, { editor }: SlotContext) {
					if (gone.has(editor.store)) return;
					host.replaceChildren(
						make("div", "yd-note", editor.t("doc.settings")),
					);
				},
			},
			{
				type: "caption",
				slash: false as const,
				defaults: () => ({ kind: "figure" }),
				className: () => "yd-caption",
				placeholder: () => "doc.captionHint",
				slots: { prefix: number },
				schema: {
					content: true,
					toMarkdown: (block: DocBlock, ctx: Writer) =>
						writeCaption(ctx.inline(block.content), block),
					toHtml: (block: DocBlock, ctx: Writer) =>
						captionHtml(block, ctx.inlineHtml(block.content)),
					parsers: [
						{
							priority: 900,
							parse(lines: string[], index: number, ctx: Reader) {
								const found = readCaption(lines, index);
								if (!found) return null;
								const { kind, label, text, next } = found;
								return {
									blocks: [
										ctx.createBlock(
											"caption",
											{ kind, label },
											ctx.parseInline(text),
										),
									],
									next,
								};
							},
						},
					],
				},
			},
			{
				type: "toc",
				slash: false as const,
				schema: {
					plainText: () => "",
					toHtml: contentsHtml,
					toMarkdown: ({ props }: DocBlock) =>
						props.depth ? `[TOC]{depth=${props.depth}}` : "[TOC]",
					parsers: [
						{
							priority: 900,
							parse(lines: string[], index: number, ctx: Reader) {
								const found = lines[index].match(TOC);
								if (!found) return null;
								const depth = found[1] ? { depth: Number(found[1]) } : {};
								return {
									blocks: [ctx.createBlock("toc", depth)],
									next: index + 1,
								};
							},
						},
					],
				},
				render(host: HTMLElement, first: SlotContext) {
					let ctx = first;
					const state = stateOf(ctx.editor);
					const draw = () => {
						const { editor, block } = ctx;
						const all = entriesOf(state.resolved, block);
						const list = make("div", "yd-toc");
						for (const { block: id, level, number: own, text } of all) {
							const row = make("button", "");
							row.style.paddingLeft = `${level * 1.4}em`;
							if (own) row.append(make("span", "yd-number", spaced(own)));
							row.append(make("span", "yd-title", text));
							row.onclick = () => editor.scrollToBlock(id, "start");
							list.append(row);
						}
						if (!all.length)
							list.append(make("p", "", editor.t("doc.tocEmpty")));
						host.replaceChildren(list);
					};
					draw();
					return {
						update(next: SlotContext) {
							ctx = next;
							draw();
						},
						destroy: state.subscribe(draw),
					};
				},
			},
			{
				type: "pagebreak",
				slash: false as const,
				schema: {
					plainText: () => "",
					toHtml: breakHtml,
					toMarkdown: ({ props }: DocBlock) =>
						`<!-- pagebreak${props.numbers ? " numbers=1" : ""} -->`,
					parsers: [
						{
							priority: 900,
							interruptsParagraph: true,
							parse(lines: string[], index: number, ctx: Reader) {
								const found = lines[index].match(PAGE_BREAK);
								return (
									found && {
										blocks: [
											ctx.createBlock(
												"pagebreak",
												found[1] ? { numbers: true } : {},
											),
										],
										next: index + 1,
									}
								);
							},
						},
					],
				},
				render(host: HTMLElement, first: SlotContext) {
					const draw = ({ editor, block }: SlotContext) => {
						const line = make("div", "yd-break", editor.t("doc.pageBreak"));
						if (gone.has(editor.store)) line.textContent = "";
						else if (block.props.numbers || !editor.isReadOnly()) {
							const button = make("button", "", editor.t("doc.numbersHere"));
							button.setAttribute(
								"aria-pressed",
								String(Boolean(block.props.numbers)),
							);
							button.onclick = () =>
								editor.updateBlocks([block.id], {
									props: { numbers: block.props.numbers ? undefined : true },
								});
							line.append(button);
						}
						host.replaceChildren(line);
					};
					draw(first);
					return { update: draw };
				},
			},
		],
		extend: {
			heading: { ...attributes, slots: { prefix: number } },
			paragraph: attributes,
		},
		panels: {
			[STYLE]: { title: "doc.style", render: stylePanel(stateOf) },
			[REFERENCE]: {
				title: "doc.referenceTo",
				render: referencePanel(stateOf, refer),
			},
		} as Record<
			string,
			{
				title: string;
				render(
					el: HTMLElement,
					ctx: PanelContext,
				): { update(ctx: PanelContext): void };
			}
		>,
		slash: [
			{
				id: REFERENCE,
				label: "doc.reference",
				icon: icons.reference,
				keywords: [
					"reference",
					"ref",
					"引用",
					"交叉引用",
					"jiaocha",
					"yinyong",
				],
				group: "structure" as const,
				run: (editor: DocEditor) => editor.openPanel(REFERENCE),
			},
			{
				id: "docCaption",
				label: "doc.caption",
				icon: icons.caption,
				keywords: ["caption", "figure", "题注", "图注", "tizhu"],
				group: "structure" as const,
				run: addCaption,
			},
			{
				id: "docToc",
				label: "doc.toc",
				icon: icons.toc,
				keywords: ["toc", "contents", "目录", "mulu"],
				group: "structure" as const,
				run: (editor: DocEditor) => editor.insertBlock("toc"),
			},
			{
				id: "docPageBreak",
				label: "doc.pageBreak",
				icon: icons.pageBreak,
				keywords: ["page", "break", "分页", "fenye"],
				group: "structure" as const,
				run: (editor: DocEditor) => editor.insertBlock("pagebreak"),
			},
			{
				id: "docCover",
				label: "doc.cover",
				icon: icons.cover,
				keywords: ["cover", "title page", "封面", "fengmian"],
				group: "structure" as const,
				run: addCover,
			},
		],
		buttons: [
			{
				key: STYLE,
				title: "doc.style",
				icon: icons.style,
				panel: STYLE,
				// In the source it is the editor's own button that knows what to do.
				visible: writable,
				in: {
					toolbar: { instead: "blockType" },
					keyboard: {
						instead: "heading",
						contexts: ["text" as const, "list" as const, "selection" as const],
					},
				},
			},
			{
				key: "docCaption",
				title: "doc.caption",
				icon: icons.caption,
				visible: isCaptioned,
				onClick: addCaption,
				in: {
					// The row is as wide as a phone already: not at the end, out of sight.
					image: { after: "layout" },
					menu: true,
					keyboard: { contexts: ["block" as const, "table" as const] },
				},
			},
			{
				key: "docDocument",
				title: "doc.document",
				icon: icons.document,
				active: (editor: DocEditor) => editor.getSide() === SIDE,
				onClick: toggleSide,
				in: { corner: true },
			},
		],
		forHtml: <B extends DocBlock>(blocks: readonly B[], editor: DocEditor) =>
			stateOf(editor).forHtml(blocks),
		/** Shows the document on paper, to look at, print or save as PDF. */
		preview,
		toWord,
		openWord,
		onChange(
			change: { origin: string; blockIds?: readonly string[] },
			editor: DocEditor,
		) {
			if (change.origin === "edit") tidy(editor, change.blockIds);
			stateOf(editor).update(change.origin === "edit");
		},
		setup(editor: DocEditor) {
			gone.delete(editor.store);
			const state = stateOf(editor);
			state.update();
			const start = () => {
				composing = true;
			};
			const end = () => {
				composing = false;
			};
			// WebKit puts the caret at the start of the block for a click on a
			// reference, Chromium always before it: it goes to the nearer side.
			const click = (event: MouseEvent) => {
				const at = event.composedPath()[0];
				const link = at instanceof Element ? at.closest("a") : null;
				const rich = link?.closest(".fo-rich");
				if (
					!link ||
					!rich ||
					labelOf(link.getAttribute("href")) === undefined ||
					!editor.root?.contains(link) ||
					!getSelection()?.isCollapsed
				)
					return;
				const id =
					rich.closest<HTMLElement>("[data-block-id]")?.dataset.blockId;
				if (!id) return;
				const range = document.createRange();
				range.setStart(rich, 0);
				range.setEndBefore(link);
				const boxes = [...link.getClientRects()];
				const box =
					boxes.find(
						({ top, bottom, width }) =>
							width && event.clientY >= top && event.clientY <= bottom,
					) ?? link.getBoundingClientRect();
				const behind = event.clientX > box.left + box.width / 2;
				editor.store.focus(id, range.toString().length + (behind ? 1 : 0));
			};
			// The root is not there before the first frame.
			const frame = requestAnimationFrame(() => state.update());
			addEventListener("compositionstart", start, true);
			addEventListener("compositionend", end, true);
			addEventListener("click", click);
			return () => {
				cancelAnimationFrame(frame);
				removeEventListener("compositionstart", start, true);
				removeEventListener("compositionend", end, true);
				removeEventListener("click", click);
				state.destroy();
				gone.add(editor.store);
				open.get(editor.store)?.close();
				states.delete(editor.store);
				sides.delete(editor.store);
			};
		},
		addCaption,
	};
}
