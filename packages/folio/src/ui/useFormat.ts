import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { getSlashItems, type SlashItem } from "../blocks/registry";
import { serializeMarkdown } from "../markdown";
import { createBlock } from "../model/schema";
import { type TableProps, writeLook } from "../model/table";
import { markOf, textStyle, textStyles } from "../model/textStyles";
import type {
	Block,
	BlockProps,
	MarkKey,
	Marks,
	StyleMark,
	ToggleMark,
} from "../model/types";
import { STYLE_MARKS } from "../model/types";
import {
	chosenProps,
	indent,
	insertBlock,
	setBlockStyle,
	setBlocksType,
	targetBlockIds,
} from "../store/commands";
import { owns, useEditor, useRuntime } from "./context";
import { richControllers } from "./RichText";
import type { Align } from "./StyleControls";
import { blocksFormat } from "./selection/commands";
import { getSourceEditor, onSourceSelection } from "./source/registry";
import { sourceCommands } from "./sourceViewLoader";

type Target = "blocks" | "source";
export type InlineMark = ToggleMark;
export const DEFAULT_LINE_HEIGHT = 1.75;

const inlineKeys = ["bold", "italic", "underline", "strike", "code"] as const;
const styleKeys = STYLE_MARKS;
const emptyFormat = {
	marks: {} as Partial<Record<MarkKey, boolean>>,
	style: {} as Partial<Record<StyleMark, string>>,
	computedSize: null as number | null,
	computedWeight: null as number | null,
	/** What plugins read from the look of the block, for text with no style of its own. */
	computed: {} as Partial<Record<StyleMark, string>>,
	focused: false,
	collapsed: true,
};

const TYPE_IDS = ["paragraph", "h1", "h2", "h3", "quote", "callout", "code"];

/** Source mode wraps the selection in these (Markdown has no underline: `<u>`). */
const DELIMS: Record<InlineMark, [string, string]> = {
	bold: ["**", "**"],
	italic: ["*", "*"],
	underline: ["<u>", "</u>"],
	strike: ["~~", "~~"],
	code: ["`", "`"],
};

/** Markdown typed into the source editor for "insert block". */
const SOURCE_SNIPPETS: Record<string, string> = {
	paragraph: "",
	h1: "# ",
	h2: "## ",
	h3: "### ",
	bulleted: "- ",
	numbered: "1. ",
	todo: "- [ ] ",
	quote: "> ",
	callout: "> [!NOTE]\n> ",
	code: "```\n\n```",
	image: "![](https://)",
	attachment: '<a href="https://" download="file">file</a>',
	divider: "---",
};

function activeRich() {
	const el = document.activeElement as HTMLElement | null;
	return el?.matches?.("[data-rich]") ? el : null;
}

/**
 * What the formatting toolbars show and do: the format at the selection, the
 * target blocks, and the commands, in the block editor and in source mode.
 */
export function useFormat() {
	const runtime = useRuntime();
	const { store, t } = runtime;
	const mode = useEditor((s) => s.mode);
	const activeId = useEditor((s) => s.activeId);
	// First block of a block selection or of a cross-block text selection.
	const firstSelected = useEditor((s) => {
		if (!s.selection) return null;
		const bounds = store.selectionBounds();
		return bounds ? (s.blocks[bounds.start]?.id ?? null) : null;
	});
	/** Several blocks, or whole ones: not a part of one block's text. */
	const beyondText = useEditor((s) => s.selection !== null);
	// The block the type / alignment controls reflect. Select only the fields
	// shown, so typing in that block does not re-render the toolbar.
	const targetId = firstSelected ?? activeId ?? store.lastActiveId;
	const blockAt = (blocks: Block[]) =>
		targetId ? blocks[store.indexOf(targetId)] : undefined;
	const blockType = useEditor((s) => blockAt(s.blocks)?.type ?? null);
	const blockLevel = useEditor(
		(s) => Number(blockAt(s.blocks)?.props.level) || undefined,
	);
	const blockAlign = useEditor((s) => {
		const block = blockAt(s.blocks);
		return block?.content ? block.props.align : undefined;
	});
	/** What a plugin gives the block, as text: the same one draws nothing anew. */
	const givenStyle = useEditor((s) => {
		const { plugins } = runtime.extras;
		if (!plugins.some((plugin) => plugin.blockStyle)) return "";
		// It may have changed without the block.
		void s.refreshes;
		const block = blockAt(s.blocks);
		const given = block
			? plugins.flatMap((each) => each.blockStyle?.(block, runtime.api) ?? [])
			: [];
		return given.length ? JSON.stringify(Object.assign({}, ...given)) : "";
	});
	const given: { align?: Align; lineHeight?: number } = givenStyle
		? JSON.parse(givenStyle)
		: {};
	const baseAlign = given.align ?? "left";
	const baseLineHeight = given.lineHeight ?? DEFAULT_LINE_HEIGHT;
	const blockLineHeight = useEditor(
		(s) => Number(blockAt(s.blocks)?.props.lineHeight) || baseLineHeight,
	);
	const [target, setTarget] = useState<Target>(
		mode === "source" ? "source" : "blocks",
	);
	const [richState, setRichState] = useState(emptyFormat);
	const richRef = useRef(richState);
	const { marks, style, computedSize, computedWeight, computed } = richState;
	const [lineType, setLineType] = useState<{ type: string; level?: number }>({
		type: "paragraph",
	});
	const lineRef = useRef(lineType);
	const [painter, setPainter] = useState<Marks | null>(null);
	const readOnly = runtime.options.readOnly;

	/** The source editor (textarea or CodeMirror) the commands act on. */
	const sourceEditor = useCallback(
		() => getSourceEditor(runtime.store),
		[runtime],
	);
	/** What formats the selected text. */
	const controller = useCallback(() => {
		const whole = blocksFormat(runtime.store);
		if (whole) return whole;
		const rich = activeRich();
		return rich && owns(runtime, rich) ? richControllers.get(rich) : undefined;
	}, [runtime]);

	useEffect(() => {
		if (mode === "source") setTarget("source");
		else if (mode === "wysiwyg") setTarget("blocks");
	}, [mode]);

	const refresh = useCallback(
		(element: Element | null = document.activeElement) => {
			const active =
				element instanceof HTMLElement && owns(runtime, element)
					? element
					: null;
			const whole = blocksFormat(runtime.store);
			const state = (
				whole ?? (active ? richControllers.get(active) : undefined)
			)?.state();
			// Far from what is on screen, a selected block has no element.
			const field = whole
				? runtime.root.current?.querySelector(
						`.fo-blk[data-block-id="${CSS.escape(whole.blockId)}"] [data-rich]`,
					)
				: active;
			const look = state && field ? getComputedStyle(field) : null;
			// Those that have a name need not be whole pixels.
			const exact = runtime.extras.sizes ? 100 : 1;
			const computedSize = look
				? Math.round(Number.parseFloat(look.fontSize) * exact) / exact
				: null;
			const computedWeight = look ? Number(look.fontWeight) : null;
			const computed: Partial<Record<StyleMark, string>> = {};
			if (look)
				for (const each of textStyles())
					computed[markOf(each)] = each.read(
						look.getPropertyValue(each.css),
						true,
					);
			const previous = richRef.current;
			const next = state
				? { ...state, computedSize, computedWeight, computed, focused: true }
				: emptyFormat;
			if (
				previous.focused !== next.focused ||
				previous.collapsed !== next.collapsed ||
				!Object.is(previous.computedSize, next.computedSize) ||
				!Object.is(previous.computedWeight, next.computedWeight) ||
				styleKeys.some(
					(key) => previous.computed[key] !== next.computed[key],
				) ||
				inlineKeys.some((key) => previous.marks[key] !== next.marks[key]) ||
				styleKeys.some((key) => previous.style[key] !== next.style[key])
			) {
				richRef.current = next;
				setRichState(next);
			}
			const editor = active?.closest(".fo-md-source")
				? getSourceEditor(runtime.store)
				: undefined;
			if (editor) {
				const line = sourceCommands?.lineBlockType(editor);
				if (
					line &&
					(line.type !== lineRef.current.type ||
						line.level !== lineRef.current.level)
				) {
					lineRef.current = line;
					setLineType(line);
				}
			}
		},
		[runtime],
	);

	useEffect(() => {
		const doc = runtime.root.current?.ownerDocument;
		if (!doc) return;
		const ownsElement = (element: Element | null): element is HTMLElement => {
			if (!(element instanceof HTMLElement)) return false;
			const owner = element.closest(".folio, .folio-layer");
			return owner === runtime.root.current || owner === runtime.layer;
		};
		const onSelection = (event: Event) => {
			const active = doc.activeElement;
			if (event.target !== doc && event.target !== active) return;
			if (
				ownsElement(active) &&
				(richControllers.has(active) || active.closest(".fo-md-source"))
			)
				refresh(active);
		};
		const onFocusIn = (event: FocusEvent) => {
			const element = event.target instanceof Element ? event.target : null;
			if (!ownsElement(element)) return;
			if (element.closest(".fo-md-source")) setTarget("source");
			else if (element.closest(".fo-block-list")) setTarget("blocks");
			refresh(element);
		};
		const onFocusOut = (event: FocusEvent) => {
			if (!(event.target instanceof Element) || !ownsElement(event.target))
				return;
			const next =
				event.relatedTarget instanceof Element ? event.relatedTarget : null;
			if (!ownsElement(next)) refresh(null);
		};
		doc.addEventListener("selectionchange", onSelection);
		doc.addEventListener("focusin", onFocusIn);
		doc.addEventListener("focusout", onFocusOut);
		return () => {
			doc.removeEventListener("selectionchange", onSelection);
			doc.removeEventListener("focusin", onFocusIn);
			doc.removeEventListener("focusout", onFocusOut);
		};
	}, [refresh, runtime]);

	// CodeMirror reports its selection after the DOM's selectionchange.
	useEffect(
		() =>
			onSourceSelection(runtime.store, () => {
				const active = document.activeElement;
				if (active?.closest(".fo-md-source")) refresh(active);
			}),
		[refresh, runtime],
	);

	// What the store has selected changes, and is formatted, without moving the
	// native caret: refresh from the store.
	useEffect(() => {
		const off = store.subscribe((changed) => {
			const edited = changed.has("blocks") && store.state.selection !== null;
			if (
				changed.has("selection") ||
				// The style of the block may say another font or size.
				changed.has("refreshes") ||
				edited
			)
				refresh();
			// The size it has as another kind of block shows once it is drawn.
			if (edited) setTimeout(refresh, 0);
		});
		return () => {
			off();
		};
	}, [store, refresh]);

	/* ------------------------------ format painter ----------------------------- */

	// Armed: the next text selection made in this editor receives the copied marks.
	useEffect(() => {
		if (!painter) return;
		const root = runtime.root.current;
		root?.setAttribute("data-painter", "");
		const apply = () =>
			setTimeout(() => {
				const c = controller();
				if (!c || c.state().collapsed) return;
				c.applyMarks(painter);
				setPainter(null);
			}, 0);
		const onKey = (e: KeyboardEvent) => {
			if (e.key === "Escape") setPainter(null);
		};
		// Selecting by touch has no end to wait for: there the button applies it.
		if (!runtime.options.keyboardToolbar)
			document.addEventListener("mouseup", apply);
		document.addEventListener("keydown", onKey);
		return () => {
			root?.removeAttribute("data-painter");
			document.removeEventListener("mouseup", apply);
			document.removeEventListener("keydown", onKey);
		};
	}, [painter, runtime, controller]);

	const after = () => setTimeout(refresh, 0);

	/* ------------------------------ current type ------------------------------ */

	const current = useMemo(() => {
		if (target === "source") return lineType;
		return blockType ? { type: blockType, level: blockLevel } : null;
	}, [target, lineType, blockType, blockLevel]);

	const allowed = runtime.options.slashItems;
	const typeItems = useMemo(
		() =>
			TYPE_IDS.filter((id) => !allowed || allowed.includes(id))
				.map((id) => getSlashItems().find((i) => i.id === id))
				.filter(Boolean) as SlashItem[],
		[allowed],
	);
	const currentItem = current
		? typeItems.find(
				(i) =>
					i.type === current.type &&
					(i.props?.level === undefined || i.props.level === current.level),
			)
		: undefined;

	/* -------------------------------- actions -------------------------------- */

	const toggleMark = (key: InlineMark) => {
		if (target === "source") {
			const ed = sourceEditor();
			if (ed)
				sourceCommands?.wrapSelection(
					ed,
					DELIMS[key][0],
					DELIMS[key][1],
					t("toolbar.text"),
				);
		} else controller()?.toggle(key);
		after();
	};

	const link = () => {
		if (target === "source") {
			const ed = sourceEditor();
			if (ed) sourceCommands?.insertLink(ed, t("toolbar.linkText"));
		} else runtime.requestLink();
	};

	const clearFormat = () => {
		if (target === "source") {
			const ed = sourceEditor();
			if (ed) sourceCommands?.clearInlineSyntax(ed);
		} else controller()?.applyMarks(null);
		after();
	};

	const togglePainter = () => {
		if (painter) {
			const c = controller();
			if (runtime.options.keyboardToolbar && c && !c.state().collapsed) {
				c.applyMarks(painter);
				after();
			}
			setPainter(null);
			return;
		}
		const m = controller()?.state().marks;
		if (!m) return;
		setPainter({
			bold: m.bold || undefined,
			italic: m.italic || undefined,
			underline: m.underline || undefined,
			strike: m.strike || undefined,
			code: m.code || undefined,
			...controller()?.state().style,
		});
	};

	const shiftIndent = (delta: 1 | -1) => {
		if (target === "source") {
			const ed = sourceEditor();
			if (ed) sourceCommands?.indentLines(ed, delta);
			return;
		}
		const id = targetBlockIds(store)[0];
		if (id) indent(store, id, delta);
	};

	const setType = (type: string, props?: BlockProps) => {
		if (target === "source") {
			const ed = sourceEditor();
			if (!ed || !sourceCommands) return;
			const { fenceSelection, setLinePrefix } = sourceCommands;
			if (type === "code") fenceSelection(ed);
			else if (type === "heading")
				setLinePrefix(ed, `${"#".repeat(Number(props?.level) || 1)} `);
			else if (type === "quote") setLinePrefix(ed, "> ");
			else if (type === "callout")
				setLinePrefix(ed, (i) => (i === 0 ? "> [!NOTE]\n> " : "> "));
			else if (type === "bulleted") setLinePrefix(ed, "- ");
			else if (type === "numbered") setLinePrefix(ed, (i) => `${i + 1}. `);
			else if (type === "todo") setLinePrefix(ed, "- [ ] ");
			else setLinePrefix(ed, "");
		} else setBlocksType(store, type, props);
		after();
	};

	/** Insert a new block (or its Markdown in the source editor). */
	const insert = (type: string, props?: BlockProps, id = type) => {
		if (target === "source") {
			const ed = sourceEditor();
			if (!ed || !sourceCommands) return;
			const { insertSnippet, tableSnippet } = sourceCommands;
			if (type === "table") {
				const p = chosenProps(store, type, props) as TableProps;
				const col = t("toolbar.column");
				const look = writeLook(p);
				insertSnippet(
					ed,
					tableSnippet(p.rows.length, p.align.length, col) +
						(look && `\n${look}`),
					[2, 2 + col.length + 2],
				);
			} else if (type === "image")
				insertSnippet(ed, SOURCE_SNIPPETS.image, [4, 12]);
			else if (type === "attachment")
				insertSnippet(ed, SOURCE_SNIPPETS.attachment, [9, 17]);
			else
				insertSnippet(
					ed,
					SOURCE_SNIPPETS[id] ??
						serializeMarkdown([createBlock(type, props)])
							.trimEnd()
							// The line to write on, behind its sign.
							.replace(/^>$/m, "> "),
				);
			return;
		}
		insertBlock(store, type, chosenProps(store, type, props));
	};

	/** Text color / background / size: a mark in the editor, a `<span>` in source. */
	const applyStyle = (key: StyleMark, value: string | undefined) => {
		if (target === "source") {
			const ed = sourceEditor();
			if (!ed || !value) return;
			const prop =
				key === "color"
					? "color"
					: key === "bg"
						? "background-color"
						: key === "weight"
							? "font-weight"
							: (textStyle(key)?.css ?? "font-size");
			sourceCommands?.wrapStyleSpan(ed, `${prop}: ${value}`, t("toolbar.text"));
		} else controller()?.setStyle(key, value);
		after();
	};

	/** Alignment / line height of the target blocks (or source lines). */
	const applyBlockStyle = (
		key: "align" | "lineHeight",
		value: string | number | undefined,
	) => {
		if (target === "source") {
			const ed = sourceEditor();
			if (ed)
				sourceCommands?.setLineStyle(
					ed,
					key === "align" ? "align" : "line-height",
					value === undefined ? null : String(value),
				);
			return;
		}
		// Only what differs is kept: from the plugin's, if one has something to say.
		const base = key === "align" ? baseAlign : baseLineHeight;
		const own = value ?? (key === "align" ? "left" : DEFAULT_LINE_HEIGHT);
		setBlockStyle(store, { [key]: own === base ? undefined : own });
	};

	const rawAlign = target === "source" ? undefined : blockAlign;
	const currentAlign: Align =
		rawAlign === "center" ||
		rawAlign === "right" ||
		rawAlign === "justify" ||
		(rawAlign === "left" && given.align)
			? rawAlign
			: target === "source"
				? "left"
				: baseAlign;
	const currentLineHeight =
		target === "source" ? DEFAULT_LINE_HEIGHT : blockLineHeight;

	const sourceReady = mode === "source" || mode === "split";
	const marksEnabled =
		!readOnly && (target === "source" ? sourceReady : richState.focused);
	// The link field edits a part of one block's text: not offered beyond that.
	const linkEnabled =
		!readOnly &&
		(target === "source"
			? sourceReady
			: richState.focused && !richState.collapsed && !beyondText);
	const typeEnabled = !readOnly && (target === "source" || Boolean(current));
	const is = (type: string) => current?.type === type;

	return {
		target,
		marks,
		style,
		computedSize,
		computedWeight,
		computed,
		focused: richState.focused,
		collapsed: richState.collapsed,
		painter,
		togglePainter,
		current,
		typeItems,
		currentItem,
		toggleMark,
		link,
		clearFormat,
		shiftIndent,
		setType,
		insert,
		applyStyle,
		applyBlockStyle,
		currentAlign,
		currentLineHeight,
		marksEnabled,
		linkEnabled,
		typeEnabled,
		is,
	};
}
