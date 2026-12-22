import {
	Fragment,
	type ReactNode,
	useCallback,
	useEffect,
	useMemo,
	useRef,
	useState,
} from "react";
import {
	getSlashItems,
	offeredSlashItems,
	type SlashItem,
} from "../blocks/registry";
import { emptyTable } from "../blocks/schemas";
import { serializeMarkdown } from "../markdown";
import { createBlock } from "../model/schema";
import type {
	Block,
	BlockProps,
	MarkKey,
	Marks,
	StyleMark,
	ToggleMark,
} from "../model/types";
import type { CustomItem, ToolbarItem } from "../options";
import {
	indent,
	insertBlock,
	setBlockStyle,
	setBlocksType,
	targetBlockIds,
} from "../store/commands";
import { CustomButton } from "./CustomButton";
import { owns, useEditor, useRuntime } from "./context";
import { Dropdown, keepFocus, MenuItem } from "./Dropdown";
import type { Anchor } from "./floating";
import { type IconComponent, Icons } from "./icons";
import { richControllers } from "./RichText";
import {
	type Align,
	AlignSelect,
	ColorControl,
	FontSizeSelect,
	LineHeightSelect,
} from "./StyleControls";
import { getSourceEditor, onSourceSelection } from "./source/registry";
import { sourceCommands } from "./sourceViewLoader";
import { TableSizePicker } from "./TableSizePicker";

type Target = "blocks" | "source";
type InlineMark = ToggleMark;
const DEFAULT_LINE_HEIGHT = 1.75;

const inlineKeys = ["bold", "italic", "underline", "strike", "code"] as const;
const styleKeys = ["color", "bg", "size"] as const;
const emptyFormat = {
	marks: {} as Partial<Record<MarkKey, boolean>>,
	style: {} as Partial<Record<StyleMark, string>>,
	computedSize: null as number | null,
	focused: false,
	collapsed: true,
};

const TYPE_IDS = ["paragraph", "h1", "h2", "h3", "quote", "callout", "code"];
const GROUPS: SlashItem["group"][] = ["basic", "list", "advanced", "media"];
/** Source mode wraps the selection in these (Markdown has no underline: `<u>`). */
const DELIMS: Record<InlineMark, [string, string]> = {
	bold: ["**", "**"],
	italic: ["*", "*"],
	underline: ["<u>", "</u>"],
	strike: ["~~", "~~"],
	code: ["`", "`"],
};
const MARKS: Record<
	InlineMark,
	{ Icon: IconComponent; label: string; kbd: string }
> = {
	bold: { Icon: Icons.Bold, label: "format.bold", kbd: "B" },
	italic: { Icon: Icons.Italic, label: "format.italic", kbd: "I" },
	underline: { Icon: Icons.Underline, label: "format.underline", kbd: "U" },
	strike: { Icon: Icons.Strike, label: "format.strike", kbd: "⇧X" },
	code: { Icon: Icons.CodeInline, label: "format.code", kbd: "E" },
};
const BLOCK_BUTTONS: Record<
	string,
	{ type: string; Icon: IconComponent; label: string; props?: BlockProps }
> = {
	bulleted: { type: "bulleted", Icon: Icons.Bullet, label: "blocks.bulleted" },
	numbered: {
		type: "numbered",
		Icon: Icons.Numbered,
		label: "blocks.numbered",
	},
	todo: { type: "todo", Icon: Icons.Todo, label: "blocks.todo" },
	quote: { type: "quote", Icon: Icons.Quote, label: "blocks.quote" },
	callout: { type: "callout", Icon: Icons.Info, label: "blocks.callout" },
	codeBlock: { type: "code", Icon: Icons.Code, label: "blocks.code" },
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

export function FormatToolbar({ items }: { items: ToolbarItem[] }) {
	const runtime = useRuntime();
	const { store, t, mac } = runtime;
	const mode = useEditor((s) => s.mode);
	const activeId = useEditor((s) => s.activeId);
	// First block of a block selection or of a cross-block text selection.
	const firstSelected = useEditor((s) => {
		if (!s.selection) return null;
		const bounds = store.selectionBounds();
		return bounds ? (s.blocks[bounds.start]?.id ?? null) : null;
	});
	const crossText = useEditor((s) => s.selection?.kind === "text");
	const canUndo = useEditor((s) => s.canUndo);
	const canRedo = useEditor((s) => s.canRedo);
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
	const blockLineHeight = useEditor(
		(s) => Number(blockAt(s.blocks)?.props.lineHeight) || DEFAULT_LINE_HEIGHT,
	);
	const [target, setTarget] = useState<Target>(
		mode === "source" ? "source" : "blocks",
	);
	const [richState, setRichState] = useState(emptyFormat);
	const richRef = useRef(richState);
	const { marks, style, computedSize } = richState;
	const [lineType, setLineType] = useState<{ type: string; level?: number }>({
		type: "paragraph",
	});
	const lineRef = useRef(lineType);
	const [painter, setPainter] = useState<Marks | null>(null);
	const mod = mac ? "⌘" : "Ctrl+";
	const readOnly = runtime.options.readOnly;

	/** The source editor (textarea or CodeMirror) the commands act on. */
	const sourceEditor = useCallback(
		() => getSourceEditor(runtime.store),
		[runtime],
	);
	const controller = useCallback(() => {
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
			const controller = active ? richControllers.get(active) : undefined;
			const state = controller?.state();
			const computedSize =
				state && active
					? Math.round(Number.parseFloat(getComputedStyle(active).fontSize))
					: null;
			const previous = richRef.current;
			const next = state
				? { ...state, computedSize, focused: true }
				: emptyFormat;
			if (
				previous.focused !== next.focused ||
				previous.collapsed !== next.collapsed ||
				!Object.is(previous.computedSize, next.computedSize) ||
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

	// A cross-block selection changes, and is formatted, without moving the
	// native caret (it waits at the range start): refresh from the store.
	useEffect(() => {
		const off = store.subscribe((changed) => {
			if (
				changed.has("selection") ||
				(changed.has("blocks") && store.state.selection?.kind === "text")
			)
				refresh();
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
				const p = (props ?? emptyTable()) as ReturnType<typeof emptyTable>;
				const col = t("toolbar.column");
				insertSnippet(ed, tableSnippet(p.rows.length, p.align.length, col), [
					2,
					2 + col.length + 2,
				]);
			} else if (type === "image")
				insertSnippet(ed, SOURCE_SNIPPETS.image, [4, 12]);
			else if (type === "attachment")
				insertSnippet(ed, SOURCE_SNIPPETS.attachment, [9, 17]);
			else
				insertSnippet(
					ed,
					SOURCE_SNIPPETS[id] ??
						serializeMarkdown([createBlock(type, props)]).trimEnd(),
				);
			return;
		}
		insertBlock(store, type, type === "table" && !props ? emptyTable() : props);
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
						: "font-size";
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
		setBlockStyle(store, { [key]: value });
	};

	const rawAlign = target === "source" ? undefined : blockAlign;
	const currentAlign: Align =
		rawAlign === "center" || rawAlign === "right" || rawAlign === "justify"
			? rawAlign
			: "left";
	const currentLineHeight =
		target === "source" ? DEFAULT_LINE_HEIGHT : blockLineHeight;

	const sourceReady = mode === "source" || mode === "split";
	const marksEnabled =
		!readOnly && (target === "source" ? sourceReady : richState.focused);
	// The link field edits one block's selection: not offered across blocks.
	const linkEnabled =
		!readOnly &&
		(target === "source"
			? sourceReady
			: richState.focused && !richState.collapsed && !crossText);
	const typeEnabled = !readOnly && (target === "source" || Boolean(current));
	const is = (type: string) => current?.type === type;

	/* -------------------------------- render --------------------------------- */

	const renderItem = (item: ToolbarItem): ReactNode => {
		if (typeof item === "object")
			return <CustomButton item={item as CustomItem} keepFocus />;
		if (item === "|") return <span className="fo-sep" />;
		if (item in MARKS) {
			const { Icon, label, kbd } = MARKS[item as InlineMark];
			return (
				<ToolButton
					label={`${t(label)}  ${mod}${kbd}`}
					on={Boolean(marks[item as InlineMark])}
					disabled={!marksEnabled}
					onClick={() => toggleMark(item as InlineMark)}
				>
					<Icon size={20} />
				</ToolButton>
			);
		}
		if (item in BLOCK_BUTTONS) {
			const { type, Icon, label, props } = BLOCK_BUTTONS[item];
			return (
				<ToolButton
					label={t(label)}
					on={is(type)}
					disabled={!typeEnabled}
					onClick={() => setType(type, props)}
				>
					<Icon size={20} />
				</ToolButton>
			);
		}
		switch (item) {
			case "insert":
				return (
					<InsertMenu
						disabled={readOnly}
						onPick={(it, anchor) =>
							it.action
								? runtime.emoji.current?.(anchor)
								: insert(it.type, it.props, it.id)
						}
					/>
				);
			case "undo":
			case "redo": {
				const undo = item === "undo";
				return (
					<ToolButton
						label={`${t(`help.${item}`)}  ${mod}${undo ? "Z" : "⇧Z"}`}
						disabled={readOnly || !(undo ? canUndo : canRedo)}
						onClick={() => (undo ? store.undo() : store.redo())}
					>
						{undo ? <Icons.Undo size={20} /> : <Icons.Redo size={20} />}
					</ToolButton>
				);
			}
			case "painter":
				return (
					<ToolButton
						label={t("toolbar.painter")}
						on={Boolean(painter)}
						disabled={
							readOnly ||
							target === "source" ||
							(!richState.focused && !painter)
						}
						onClick={togglePainter}
					>
						<Icons.Painter size={20} />
					</ToolButton>
				);
			case "clearFormat":
				return (
					<ToolButton
						label={t("toolbar.clearFormat")}
						disabled={!marksEnabled}
						onClick={clearFormat}
					>
						<Icons.Eraser size={20} />
					</ToolButton>
				);
			case "fontSize":
				return (
					<FontSizeSelect
						current={style.size ? Number.parseFloat(style.size) : computedSize}
						disabled={!marksEnabled}
						onPick={(s) => applyStyle("size", s ? `${s}px` : undefined)}
					/>
				);
			case "color":
			case "highlight": {
				const key = item === "color" ? "color" : "bg";
				return (
					<ColorControl
						kind={key}
						current={style[key]}
						disabled={!marksEnabled}
						onPick={(c) => applyStyle(key, c)}
					/>
				);
			}
			case "align":
				return (
					<AlignSelect
						current={currentAlign}
						disabled={!typeEnabled}
						onPick={(a) =>
							applyBlockStyle("align", a === "left" ? undefined : a)
						}
					/>
				);
			case "lineHeight":
				return (
					<LineHeightSelect
						current={currentLineHeight}
						disabled={!typeEnabled}
						onPick={(v) =>
							applyBlockStyle(
								"lineHeight",
								v === DEFAULT_LINE_HEIGHT ? undefined : v,
							)
						}
					/>
				);
			case "blockType":
				return (
					<TypeSelect
						items={typeItems}
						current={currentItem}
						disabled={!typeEnabled}
						onPick={(it) => setType(it.type, it.props)}
					/>
				);
			case "link":
				return (
					<ToolButton
						label={`${t("format.link")}  ${mod}K`}
						on={Boolean(marks.link)}
						disabled={!linkEnabled}
						onClick={link}
					>
						<Icons.Link size={20} />
					</ToolButton>
				);
			case "indent":
				return (
					<SplitButton
						label={t("toolbar.indent")}
						menuLabel={t("toolbar.indentMenu")}
						disabled={!typeEnabled}
						onClick={() => shiftIndent(1)}
						icon={<Icons.Indent size={20} />}
					>
						{(close) => (
							<>
								<MenuItem
									icon={<Icons.Indent size={16} />}
									label={t("toolbar.indent")}
									hint={<kbd>Tab</kbd>}
									onClick={() => {
										close();
										shiftIndent(1);
									}}
								/>
								<MenuItem
									icon={<Icons.Outdent size={16} />}
									label={t("toolbar.outdent")}
									hint={<kbd>⇧ Tab</kbd>}
									onClick={() => {
										close();
										shiftIndent(-1);
									}}
								/>
							</>
						)}
					</SplitButton>
				);
			case "outdent":
				return (
					<ToolButton
						label={t("toolbar.outdent")}
						disabled={!typeEnabled}
						onClick={() => shiftIndent(-1)}
					>
						<Icons.Outdent size={20} />
					</ToolButton>
				);
			case "table":
				return (
					<Dropdown
						className="fo-table-menu"
						trigger={({ ref, open, toggle }) => (
							<button
								ref={ref}
								type="button"
								className={`fo-icon-btn${open ? " on" : ""}`}
								title={t("blocks.table")}
								aria-label={t("blocks.table")}
								aria-haspopup="menu"
								aria-expanded={open}
								disabled={readOnly}
								onMouseDown={keepFocus}
								onClick={toggle}
							>
								<Icons.Table size={20} />
							</button>
						)}
					>
						{(close) => (
							<TableSizePicker
								onPick={(rows, cols) => {
									close();
									insert("table", emptyTable(rows, cols));
								}}
							/>
						)}
					</Dropdown>
				);
			case "emoji":
				return runtime.options.emojis ? (
					<button
						type="button"
						className="fo-icon-btn"
						title={t("emoji.title")}
						aria-label={t("emoji.title")}
						aria-haspopup="dialog"
						disabled={readOnly}
						onMouseDown={keepFocus}
						onClick={(e) =>
							runtime.emoji.current?.(e.currentTarget.getBoundingClientRect())
						}
					>
						<Icons.Smile size={20} />
					</button>
				) : null;
			case "image":
			case "attachment":
			case "divider":
				if (item === "attachment" && !runtime.options.attachments) return null;
				return (
					<ToolButton
						label={t(`blocks.${item}`)}
						disabled={readOnly}
						onClick={() => insert(item)}
					>
						{item === "image" ? (
							<Icons.Image size={20} />
						) : item === "attachment" ? (
							<Icons.Paperclip size={20} />
						) : (
							<Icons.Divider size={20} />
						)}
					</ToolButton>
				);
			default:
				return null;
		}
	};

	return (
		<div
			className="fo-format-toolbar"
			role="toolbar"
			aria-label={t("toolbar.label")}
		>
			<div className="fo-format-toolbar-inner">
				{items.map((item, i) => (
					<Fragment key={typeof item === "object" ? item.key : `${item}${i}`}>
						{renderItem(item)}
					</Fragment>
				))}
			</div>
		</div>
	);
}

function ToolButton(props: {
	label: string;
	on?: boolean;
	disabled?: boolean;
	onClick(): void;
	children: ReactNode;
}) {
	return (
		<button
			type="button"
			className={`fo-icon-btn${props.on ? " on" : ""}`}
			title={props.label}
			aria-label={props.label}
			aria-pressed={props.on === undefined ? undefined : props.on}
			disabled={props.disabled}
			onMouseDown={keepFocus}
			onClick={props.onClick}
		>
			{props.children}
		</button>
	);
}

/** Main action plus a chevron that opens related options. */
function SplitButton(props: {
	label: string;
	menuLabel: string;
	icon: ReactNode;
	disabled?: boolean;
	onClick(): void;
	children(close: () => void): ReactNode;
}) {
	return (
		<span className={`fo-split-btn${props.disabled ? " disabled" : ""}`}>
			<button
				type="button"
				className="fo-icon-btn"
				title={props.label}
				aria-label={props.label}
				disabled={props.disabled}
				onMouseDown={keepFocus}
				onClick={props.onClick}
			>
				{props.icon}
			</button>
			<Dropdown
				trigger={({ ref, open, toggle }) => (
					<button
						ref={ref}
						type="button"
						className={`fo-chevron-btn${open ? " on" : ""}`}
						title={props.menuLabel}
						aria-label={props.menuLabel}
						aria-haspopup="menu"
						aria-expanded={open}
						disabled={props.disabled}
						onMouseDown={keepFocus}
						onClick={toggle}
					>
						<Icons.ChevronDown size={12} />
					</button>
				)}
			>
				{props.children}
			</Dropdown>
		</span>
	);
}

/** The green "+" button: insert any block type. */
function InsertMenu({
	disabled,
	onPick,
}: {
	disabled: boolean;
	onPick(item: SlashItem, anchor: Anchor): void;
}) {
	const { t, options } = useRuntime();
	const anchor = useRef<Anchor>({ left: 0, top: 0, bottom: 0 });
	const items = offeredSlashItems(options).sort(
		(a, b) => GROUPS.indexOf(a.group) - GROUPS.indexOf(b.group),
	);
	return (
		<Dropdown
			className="fo-insert-menu"
			trigger={({ ref, open, toggle }) => (
				<button
					ref={ref}
					type="button"
					className={`fo-insert-btn${open ? " open" : ""}`}
					title={t("toolbar.insert")}
					aria-label={t("toolbar.insert")}
					aria-haspopup="menu"
					aria-expanded={open}
					disabled={disabled}
					onMouseDown={keepFocus}
					onClick={(e) => {
						anchor.current = e.currentTarget.getBoundingClientRect();
						toggle();
					}}
				>
					<Icons.Plus size={16} strokeWidth={2.2} />
				</button>
			)}
		>
			{(close) =>
				items.map((item, i) => {
					const Icon = item.icon;
					return (
						<Fragment key={item.id}>
							{item.group !== items[i - 1]?.group ? (
								<div className="fo-menu-group">
									{t(`slash.groups.${item.group}`)}
								</div>
							) : null}
							<MenuItem
								icon={<Icon size={16} />}
								label={t(item.label)}
								hint={item.hint ? <kbd>{item.hint}</kbd> : undefined}
								onClick={() => {
									close();
									onPick(item, anchor.current);
								}}
							/>
						</Fragment>
					);
				})
			}
		</Dropdown>
	);
}

function TypeSelect({
	items,
	current,
	disabled,
	onPick,
}: {
	items: SlashItem[];
	current?: SlashItem;
	disabled: boolean;
	onPick(item: SlashItem): void;
}) {
	const { t } = useRuntime();
	return (
		<Dropdown
			className="fo-type-menu"
			role="listbox"
			trigger={({ ref, open, toggle }) => (
				<button
					ref={ref}
					type="button"
					className={`fo-type-select${open ? " open" : ""}`}
					disabled={disabled}
					aria-haspopup="listbox"
					aria-expanded={open}
					title={t("menu.turnInto")}
					onMouseDown={keepFocus}
					onClick={toggle}
				>
					{/* Every label sits in the same grid cell, hidden but the current
					    one, so the button is as wide as the longest label: no
					    ellipsis and no jump when the type changes. The chevron
					    follows the current label; spare width stays at the end. */}
					<span className="fo-type-label">
						{items.map((item) => (
							<span key={item.id} className="fo-type-sizer" aria-hidden="true">
								{t(item.label)}
							</span>
						))}
						<span className="fo-type-sizer" aria-hidden="true">
							{t("toolbar.mixed")}
						</span>
						<span className="fo-type-current">
							<span className="fo-type-text">
								{current ? t(current.label) : t("toolbar.mixed")}
							</span>
							<Icons.ChevronDown size={12} />
						</span>
					</span>
				</button>
			)}
		>
			{(close) =>
				items.map((item) => {
					const ItemIcon = item.icon;
					const on = item === current;
					return (
						<MenuItem
							key={item.id}
							icon={<ItemIcon size={16} />}
							label={t(item.label)}
							on={on}
							hint={
								on ? (
									<Icons.Check size={14} />
								) : item.hint ? (
									<kbd>{item.hint}</kbd>
								) : undefined
							}
							onClick={() => {
								close();
								onPick(item);
							}}
						/>
					);
				})
			}
		</Dropdown>
	);
}
