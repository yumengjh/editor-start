import {
	Fragment,
	type ReactNode,
	useCallback,
	useEffect,
	useLayoutEffect,
	useRef,
	useState,
} from "react";
import { createPortal } from "react-dom";
import { offeredSlashItems, type SlashItem } from "../../blocks/registry";
import { type TableCommands, tableCommands } from "../../blocks/TableBlock";
import { caretRect, getAnchorFocus, setAnchorFocus } from "../../dom/selection";
import { serializeMarkdown } from "../../markdown";
import {
	DEFAULT_KEYBOARD_TOOLBAR,
	type KeyboardToolbarContext,
	type KeyboardToolbarItem,
	type KeyboardToolbarItemName,
} from "../../options";
import {
	convertibleIds,
	deleteBlocks,
	deleteSelectedBlocks,
	duplicateBlocks,
	focusEnd,
	isBlockOfType,
	moveBy,
	setBlocksType,
	targetBlockIds,
} from "../../store/commands";
import { indentCode } from "../CodeArea";
import { CustomButton } from "../CustomButton";
import { useEditor, useRuntime } from "../context";
import { keepFocus } from "../Dropdown";
import { EmojiPanel } from "../emoji/EmojiPicker";
import { BLOCK_BUTTONS, MARKS } from "../FormatToolbar";
import { setDockTop } from "../floating";
import { type IconComponent, Icons } from "../icons";
import { LazyBoundary } from "../LazyPart";
import { richControllers, scrollCaretIntoView } from "../RichText";
import {
	type Align,
	BG_COLORS,
	FONT_SIZES,
	LINE_HEIGHTS,
	TEXT_COLORS,
} from "../StyleControls";
import { getSourceEditor } from "../source/registry";
import { DEFAULT_LINE_HEIGHT, type InlineMark, useFormat } from "../useFormat";
import type { KeyboardToolbarProps } from "./useKeyboardToolbar";
import { KeyboardViewport } from "./viewport";

/** What stands in for the keyboard; "keys" waits for it to slide back in. */
type Panel = "insert" | "format" | "emoji" | "turnInto" | "keys";

/** Fields the toolbar works on (not captions, addresses or searches). */
const FIELD =
	".fo-blocks [data-rich], .fo-blocks .fo-code-area-input, .fo-md-source :is(textarea, [contenteditable])";
const LISTS = ["bulleted", "numbered", "todo"];
const HIGHLIGHT = "#ffd00059";
/** Text styles are in the style panel. */
const STYLES = ["paragraph", "h1", "h2", "h3"];
const GROUPS: SlashItem["group"][] = ["media", "list", "advanced", "basic"];
const ALIGNS: [Align, IconComponent][] = [
	["left", Icons.AlignLeft],
	["center", Icons.AlignCenter],
	["right", Icons.AlignRight],
	["justify", Icons.AlignJustify],
];

const fieldOf = (root: HTMLElement | null) => {
	const active = document.activeElement;
	return active instanceof HTMLElement &&
		root?.contains(active) &&
		active.matches(FIELD)
		? active
		: null;
};

export default function KeyboardToolbar({
	items,
	emojis,
}: KeyboardToolbarProps) {
	const runtime = useRuntime();
	const { store, t, root, layer, keyboard, options } = runtime;
	const format = useFormat();
	const mode = useEditor((s) => s.mode);
	const blocksSelected = useEditor((s) => s.selection?.kind === "blocks");
	const canUndo = useEditor((s) => s.canUndo);
	const canRedo = useEditor((s) => s.canRedo);
	const checked = useEditor((s) => {
		const id = s.activeId;
		return Boolean(id && s.blocks[store.indexOf(id)]?.props.checked);
	});
	// Aligning a column changes nothing else the toolbar shows.
	useEditor((s) => {
		const id = s.activeId;
		return id ? s.blocks[store.indexOf(id)]?.props.align : undefined;
	});
	const [focused, setFocused] = useState(false);
	const [panel, setPanel] = useState<Panel | null>(null);
	const panelRef = useRef(panel);
	panelRef.current = panel;
	const [viewport] = useState(() => new KeyboardViewport());
	const dock = useRef<HTMLDivElement>(null);
	const visible = mode !== "preview" && (focused || blocksSelected);

	/* ------------------------------ focus ------------------------------ */

	useEffect(() => {
		const element = root.current;
		if (!element) return;
		let timer = 0;
		const update = () => {
			const on = Boolean(fieldOf(element));
			setFocused(on);
			if (!on) setPanel(null);
		};
		// Focus passes through nothing on its way from one block to the next.
		const later = () => {
			window.clearTimeout(timer);
			timer = window.setTimeout(update, 60);
		};
		const now = () => {
			window.clearTimeout(timer);
			update();
		};
		now();
		document.addEventListener("focusin", now);
		document.addEventListener("focusout", later);
		return () => {
			window.clearTimeout(timer);
			document.removeEventListener("focusin", now);
			document.removeEventListener("focusout", later);
		};
	}, [root]);

	/** Fields opened from now on bring up the keyboard, or do not. */
	const setKeyboard = useCallback(
		(shown: boolean) => {
			keyboard.hidden = !shown;
			if (!shown) return;
			for (const el of root.current?.querySelectorAll<HTMLElement>(
				'[inputmode="none"]',
			) ?? [])
				el.removeAttribute("inputmode");
		},
		[keyboard, root],
	);
	// However the panel closes, the next field gets its keyboard back.
	useEffect(() => {
		if (!panel || panel === "keys") setKeyboard(true);
	}, [panel, setKeyboard]);
	useEffect(() => () => setKeyboard(true), [setKeyboard]);

	/**
	 * Show or hide the keyboard and keep the caret. Browsers look at
	 * `inputmode` when a field gets the focus, so give it the focus again.
	 */
	const refocus = useCallback(
		(shown: boolean) => {
			setKeyboard(shown);
			const el = fieldOf(root.current);
			if (!el) return;
			const controller = richControllers.get(el);
			const caret = controller ? getAnchorFocus(el) : null;
			const pending = controller?.pending;
			if (!shown) el.inputMode = "none";
			el.blur();
			el.focus({ preventScroll: true });
			if (caret) setAnchorFocus(el, caret.anchor, caret.focus);
			if (pending) controller?.applyMarks(pending);
		},
		[root, setKeyboard],
	);

	const openPanel = useCallback(
		(next: Panel) => {
			if (!fieldOf(root.current)) focusEnd(store);
			if (!panelRef.current || panelRef.current === "keys") refocus(false);
			setPanel(next);
			// Its emoji button is likely next.
			if (next === "insert" && options.emojis) EmojiPanel.preload();
		},
		[refocus, root, store, options.emojis],
	);
	// Selected blocks have no keyboard to come back to.
	useEffect(() => {
		if (!blocksSelected && panelRef.current === "turnInto") setPanel(null);
	}, [blocksSelected]);
	const showKeys = useCallback(() => {
		setPanel("keys");
		refocus(true);
	}, [refocus]);

	// The "/" menu's emoji item opens the panel here.
	const opener = runtime.emoji;
	useEffect(() => {
		const open = () => openPanel("emoji");
		opener.current = open;
		return () => {
			if (opener.current === open) opener.current = null;
		};
	}, [opener, openPanel]);

	// Tapping the text goes back to typing.
	useEffect(() => {
		const element = root.current;
		if (!element || !panel || panel === "keys") return;
		const onClick = (e: MouseEvent) => {
			if (e.target instanceof Element && e.target.closest(FIELD)) showKeys();
		};
		element.addEventListener("click", onClick);
		return () => element.removeEventListener("click", onClick);
	}, [root, panel, showKeys]);

	// Without a keyboard to wait for (a hardware one), stop waiting.
	useEffect(() => {
		if (panel !== "keys") return;
		const timer = window.setTimeout(() => setPanel(null), 600);
		return () => window.clearTimeout(timer);
	}, [panel]);

	/* ---------------------------- placement ---------------------------- */

	/** Put the dock on the keyboard; `reflow` also makes room for it. */
	const place = useCallback(
		(reflow: boolean) => {
			const el = dock.current;
			const editor = root.current;
			const view = viewport.read();
			if (!el || !editor) return;
			if (view.open && panelRef.current === "keys") setPanel(null);
			el.toggleAttribute("data-keyboard", view.open);
			el.style.setProperty("--fo-panel", `${viewport.panelHeight}px`);
			// A panel sits where the keyboard is, also while that slides away.
			const height = panelRef.current ? viewport.full : view.height;
			const size = el.offsetHeight;
			const top = view.top + height - size;
			el.style.transform = `translateY(${top}px)`;
			setDockTop(top);
			if (!reflow) return;
			editor.style.setProperty("--fo-dock", "0px");
			const covered = editor.getBoundingClientRect().bottom - (height - size);
			const most = viewport.full - (height - size);
			editor.style.setProperty(
				"--fo-dock",
				`${Math.max(0, Math.min(covered, most))}px`,
			);
			// iOS moves the page up to show the field; with room made there is no
			// need, and a page that does not scroll could not be moved back.
			const page = document.documentElement;
			if (view.top > 0 && page.scrollHeight <= page.clientHeight + 1)
				window.scrollTo(0, 0);
			const field = fieldOf(editor);
			if (field?.matches("[data-rich]")) scrollCaretIntoView(field);
			reveal(field, top);
		},
		[root, viewport],
	);

	// biome-ignore lint/correctness/useExhaustiveDependencies: opening a panel changes the dock's height
	useLayoutEffect(() => {
		if (visible) place(true);
	}, [visible, panel, place]);

	useEffect(() => {
		// Also while hidden: this is when the full height is seen.
		viewport.read();
		const vv = window.visualViewport;
		let frame = 0;
		const onResize = () => place(true);
		const onScroll = () => place(false);
		const onSelection = () => {
			if (frame || !dock.current) return;
			frame = requestAnimationFrame(() => {
				frame = 0;
				const top = dock.current?.getBoundingClientRect().top;
				if (top !== undefined) reveal(fieldOf(root.current), top);
			});
		};
		vv?.addEventListener("resize", onResize);
		vv?.addEventListener("scroll", onScroll);
		window.addEventListener("resize", onResize);
		document.addEventListener("selectionchange", onSelection);
		return () => {
			cancelAnimationFrame(frame);
			vv?.removeEventListener("resize", onResize);
			vv?.removeEventListener("scroll", onScroll);
			window.removeEventListener("resize", onResize);
			document.removeEventListener("selectionchange", onSelection);
		};
	}, [place, viewport, root]);

	useEffect(() => {
		if (!visible) return;
		const editor = root.current;
		return () => {
			editor?.style.removeProperty("--fo-dock");
			setDockTop(null);
		};
	}, [visible, root]);

	if (!visible) return null;

	/* ----------------------------- commands ---------------------------- */

	const type = format.current?.type ?? "";
	const context: KeyboardToolbarContext =
		format.target === "source"
			? "source"
			: blocksSelected
				? "block"
				: format.focused && !format.collapsed
					? "selection"
					: type === "table" || type === "code"
						? type
						: LISTS.includes(type)
							? "list"
							: "text";
	const list =
		(typeof items === "object" ? items[context] : undefined) ??
		DEFAULT_KEYBOARD_TOOLBAR[context];

	const table = () => {
		const el = fieldOf(root.current)?.closest(".fo-table-block");
		return el ? tableCommands.get(el)?.() : undefined;
	};
	const shiftIndent = (delta: 1 | -1) => {
		const field = fieldOf(root.current);
		if (context === "code" && field instanceof HTMLTextAreaElement)
			indentCode(field, delta);
		else format.shiftIndent(delta);
	};
	const move = (dir: -1 | 1) => {
		const ids = targetBlockIds(store);
		moveBy(store, ids, dir);
		if (ids[0]) store.scrollToBlock(ids[0]);
	};
	const pickEmoji = (emoji: string) => {
		const source = getSourceEditor(store);
		if (format.target === "source" && source) {
			const { start, end } = source.selection();
			source.replace(start, end, emoji);
			source.select(start + emoji.length, start + emoji.length);
			return;
		}
		if (!fieldOf(root.current)) focusEnd(store);
		const field = fieldOf(root.current);
		if (field) richControllers.get(field)?.insertText(emoji);
	};
	const insert = (item: SlashItem) => {
		if (item.action) return openPanel("emoji");
		setPanel("keys");
		refocus(true);
		format.insert(item.type, item.props, item.id);
	};
	const copyMarkdown = () => {
		const ids = new Set(targetBlockIds(store));
		const text = serializeMarkdown(
			store.state.blocks.filter((b) => ids.has(b.id)),
		).trimEnd();
		if (navigator.clipboard) {
			void navigator.clipboard.writeText(text).catch(() => {});
			return;
		}
		// Pages on plain http have no clipboard API.
		const onCopy = (e: ClipboardEvent) => {
			e.clipboardData?.setData("text/plain", text);
			e.preventDefault();
			e.stopImmediatePropagation();
		};
		document.addEventListener("copy", onCopy, true);
		document.execCommand("copy");
		document.removeEventListener("copy", onCopy, true);
	};
	const hide = () => {
		setPanel(null);
		fieldOf(root.current)?.blur();
		store.clearSelection();
	};

	/* ------------------------------ render ------------------------------ */

	type Action = [
		icon: IconComponent,
		label: string,
		run: () => void,
		state?: { on?: boolean; disabled?: boolean },
	];
	const action = (name: KeyboardToolbarItemName): Action | null | undefined => {
		if (name in MARKS) {
			const { Icon, label } = MARKS[name as InlineMark];
			return [
				Icon,
				t(label),
				() => format.toggleMark(name as InlineMark),
				{
					on: Boolean(format.marks[name as InlineMark]),
					disabled: !format.marksEnabled,
				},
			];
		}
		if (name === "h1" || name === "h2" || name === "h3") {
			const item = format.typeItems.find((i) => i.id === name);
			return (
				item && [
					item.icon,
					t(item.label),
					() => format.setType(item.type, item.props),
					{ on: item === format.currentItem, disabled: !format.typeEnabled },
				]
			);
		}
		if (name === "todo" && format.is("todo"))
			return [
				Icons.Todo,
				t("keyboard.check"),
				() => {
					const id = targetBlockIds(store)[0];
					if (id) store.updateProps(id, { checked: !checked });
				},
				{ on: checked },
			];
		if (name in BLOCK_BUTTONS) {
			const { type, Icon, label, props } = BLOCK_BUTTONS[name];
			return [
				Icon,
				t(label),
				() => format.setType(type, props),
				{ on: format.is(type), disabled: !format.typeEnabled },
			];
		}
		switch (name) {
			case "format":
				return [
					Icons.TextStyle,
					t("keyboard.format"),
					() => (panel === "format" ? showKeys() : openPanel("format")),
					{ on: panel === "format" },
				];
			case "heading": {
				const levels = format.typeItems.filter((i) => i.type === "heading");
				if (!levels.length) return null;
				const heading = format.is("heading");
				const at = format.currentItem ? levels.indexOf(format.currentItem) : -1;
				// Levels 4 to 6 come from Markdown; the next step is a paragraph.
				const next = heading && at < 0 ? undefined : levels[at + 1];
				return [
					levels[at]?.icon ?? Icons.Heading,
					t("keyboard.heading"),
					() => format.setType(next?.type ?? "paragraph", next?.props),
					{ on: heading, disabled: !format.typeEnabled },
				];
			}
			case "painter":
				return [
					Icons.Painter,
					t("toolbar.painter"),
					format.togglePainter,
					{
						on: Boolean(format.painter),
						disabled: !format.focused && !format.painter,
					},
				];
			case "emoji":
				return options.emojis
					? [
							Icons.Smile,
							t("emoji.title"),
							() => (panel === "emoji" ? showKeys() : openPanel("emoji")),
							{ on: panel === "emoji" },
						]
					: null;
			case "highlight":
				return [
					Icons.Highlight,
					t("toolbar.highlight"),
					() =>
						format.applyStyle("bg", format.style.bg ? undefined : HIGHLIGHT),
					{ on: Boolean(format.style.bg), disabled: !format.marksEnabled },
				];
			case "link":
				return [
					Icons.Link,
					t("format.link"),
					format.link,
					{ on: Boolean(format.marks.link), disabled: !format.linkEnabled },
				];
			case "clearFormat":
				return [
					Icons.Eraser,
					t("toolbar.clearFormat"),
					format.clearFormat,
					{ disabled: !format.marksEnabled },
				];
			case "indent":
				return [Icons.Indent, t("toolbar.indent"), () => shiftIndent(1)];
			case "outdent":
				return [Icons.Outdent, t("toolbar.outdent"), () => shiftIndent(-1)];
			case "image":
				return [Icons.Image, t("blocks.image"), () => format.insert("image")];
			case "attachment":
				return options.attachments
					? [
							Icons.Paperclip,
							t("blocks.attachment"),
							() => format.insert("attachment"),
						]
					: null;
			case "divider":
				return [
					Icons.Divider,
					t("blocks.divider"),
					() => format.insert("divider"),
				];
			case "undo":
				return [
					Icons.Undo,
					t("help.undo"),
					() => store.undo(),
					{ disabled: !canUndo },
				];
			case "redo":
				return [
					Icons.Redo,
					t("help.redo"),
					() => store.redo(),
					{ disabled: !canRedo },
				];
			case "addRow":
				return [Icons.RowBelow, t("table.rowBelow"), () => table()?.addRow()];
			case "addColumn":
				return [Icons.ColRight, t("table.colRight"), () => table()?.addCol()];
			case "addRowAbove":
				return [
					Icons.RowAbove,
					t("table.rowAbove"),
					() => table()?.addRow(true),
				];
			case "addColumnLeft":
				return [Icons.ColLeft, t("table.colLeft"), () => table()?.addCol(true)];
			case "deleteRow":
				return [Icons.RowDelete, t("table.delRow"), () => table()?.removeRow()];
			case "deleteColumn":
				return [Icons.ColDelete, t("table.delCol"), () => table()?.removeCol()];
			case "deleteTable":
				return [Icons.Trash, t("table.delTable"), () => table()?.removeTable()];
			case "moveUp":
				return [Icons.ArrowUp, t("menu.moveUp"), () => move(-1)];
			case "moveDown":
				return [Icons.ArrowDown, t("menu.moveDown"), () => move(1)];
			case "duplicate":
				return [
					Icons.Duplicate,
					t("menu.duplicate"),
					() => duplicateBlocks(store, targetBlockIds(store)),
				];
			case "delete":
				return [
					Icons.Trash,
					t("menu.delete"),
					() =>
						store.blockRange()
							? deleteSelectedBlocks(store)
							: deleteBlocks(store, targetBlockIds(store)),
				];
			// Through the copy and cut events, as with a keyboard: they know what
			// is selected, also across blocks, and work on pages without https.
			case "copy":
				return [
					Icons.Copy,
					t("keyboard.copy"),
					() => document.execCommand("copy"),
				];
			case "cut":
				return [
					Icons.Cut,
					t("keyboard.cut"),
					() => document.execCommand("cut"),
				];
			case "selectBlock":
				return [
					Icons.SelectBlock,
					t("keyboard.selectBlock"),
					() => {
						setPanel(null);
						const ids = targetBlockIds(store);
						fieldOf(root.current)?.blur();
						store.select(ids);
					},
				];
			case "turnInto":
				return [
					Icons.TurnInto,
					t("menu.turnInto"),
					() => {
						if (panel === "turnInto")
							blocksSelected ? setPanel(null) : showKeys();
						else if (blocksSelected) setPanel("turnInto");
						else openPanel("turnInto");
					},
					{
						on: panel === "turnInto",
						disabled: !convertibleIds(store, targetBlockIds(store)).length,
					},
				];
			case "copyMarkdown":
				return [Icons.Markdown, t("menu.copyMarkdown"), copyMarkdown];
			default:
				return null;
		}
	};

	const renderItem = (item: KeyboardToolbarItem) => {
		if (typeof item === "object") return <CustomButton item={item} keepFocus />;
		const found = action(item);
		if (!found) return null;
		const [Icon, label, run, state] = found;
		return (
			<BarButton label={label} onClick={run} {...state}>
				<Icon size={22} />
			</BarButton>
		);
	};

	const inserts = offeredSlashItems(options)
		.filter((item) => !STYLES.includes(item.id))
		.sort((a, b) => GROUPS.indexOf(a.group) - GROUPS.indexOf(b.group));
	const open =
		panel !== null &&
		panel !== "keys" &&
		!(panel === "turnInto" && blocksSelected);

	return createPortal(
		// biome-ignore lint/a11y/noStaticElementInteractions: a press between the buttons must not take the focus either
		<div ref={dock} className="fo-dock" onMouseDown={keepFocus}>
			<div
				className="fo-dock-bar"
				role="toolbar"
				aria-label={t("keyboard.label")}
			>
				<BarButton
					label={t("toolbar.insert")}
					on={panel === "insert"}
					onClick={() =>
						panel === "insert" ? showKeys() : openPanel("insert")
					}
				>
					<Icons.Plus size={24} />
				</BarButton>
				{/* A new context starts at its first button. */}
				<div className="fo-dock-items" key={context}>
					{list.map((item) => (
						<Fragment key={typeof item === "object" ? item.key : item}>
							{renderItem(item)}
						</Fragment>
					))}
				</div>
				<BarButton
					label={t(open ? "keyboard.show" : "keyboard.hide")}
					onClick={open ? showKeys : hide}
				>
					{open ? (
						<Icons.Keyboard size={22} />
					) : (
						<Icons.HideKeyboard size={22} />
					)}
				</BarButton>
			</div>
			{panel ? (
				<div
					className={`fo-dock-panel${panel === "turnInto" && blocksSelected ? " fit" : ""}`}
				>
					{panel === "insert" ? (
						<div className="fo-dock-grid">
							{inserts.map((item) => {
								const Icon = item.icon;
								return (
									<button
										key={item.id}
										type="button"
										onMouseDown={keepFocus}
										onClick={() => insert(item)}
									>
										<span className="fo-dock-tile">
											<Icon size={24} />
										</span>
										{t(item.label)}
									</button>
								);
							})}
						</div>
					) : panel === "turnInto" ? (
						<TurnIntoPanel />
					) : panel === "format" ? (
						<FormatPanel format={format} table={table()} />
					) : panel === "emoji" ? (
						<LazyBoundary part="emoji" kind="fill" onClose={showKeys}>
							<EmojiPanel
								anchor={null}
								groups={emojis}
								onPick={pickEmoji}
								onClose={showKeys}
							/>
						</LazyBoundary>
					) : null}
				</div>
			) : null}
		</div>,
		layer,
	);
}

/** The kinds of block the target blocks can become. */
function TurnIntoPanel() {
	const { store, t, options } = useRuntime();
	useEditor((s) => s.blocks);
	const blocks = convertibleIds(store, targetBlockIds(store))
		.map((id) => store.get(id))
		.filter((block) => block !== undefined);
	return (
		<div className="fo-dock-grid">
			{offeredSlashItems(options)
				.filter((item) => item.turnInto)
				.map(({ id, type, props, label, icon: Icon }) => {
					const on =
						blocks.length > 0 &&
						blocks.every((block) => isBlockOfType(block, type, props));
					return (
						<button
							key={id}
							type="button"
							className={on ? "on" : undefined}
							aria-pressed={on}
							onMouseDown={keepFocus}
							onClick={() => setBlocksType(store, type, props)}
						>
							<span className="fo-dock-tile">
								<Icon size={24} />
							</span>
							{t(label)}
						</button>
					);
				})}
		</div>
	);
}

/** Scroll whatever scrolls so that the caret is above the dock. */
function reveal(field: HTMLElement | null, dockTop: number) {
	if (!field) return;
	const rect = field.matches("[data-rich]")
		? caretRect(field)
		: field.getBoundingClientRect();
	// A field taller than the screen: leave it to the browser.
	if (!rect || rect.height > dockTop) return;
	const hidden = rect.bottom + 12 - dockTop;
	if (hidden <= 0) return;
	const scroller = field.closest<HTMLElement>("[data-scroller]");
	const before = scroller?.scrollTop ?? 0;
	if (scroller) scroller.scrollTop += hidden;
	const left = hidden - ((scroller?.scrollTop ?? 0) - before);
	if (left > 1) window.scrollBy(0, left);
}

function BarButton({
	label,
	on,
	disabled,
	onClick,
	children,
}: {
	label: string;
	on?: boolean;
	disabled?: boolean;
	onClick(): void;
	children: ReactNode;
}) {
	return (
		<button
			type="button"
			className={`fo-icon-btn${on ? " on" : ""}`}
			aria-label={label}
			aria-pressed={on}
			disabled={disabled}
			onMouseDown={keepFocus}
			onClick={onClick}
		>
			{children}
		</button>
	);
}

function FormatPanel({
	format,
	table,
}: {
	format: ReturnType<typeof useFormat>;
	/** The table the caret is in: alignment is its column's. */
	table?: TableCommands;
}) {
	const { t } = useRuntime();
	const colors = (kind: "color" | "bg", values: string[]) => (
		<div className="fo-dock-colors">
			<span className="fo-dock-label">
				{t(kind === "color" ? "toolbar.color" : "toolbar.highlight")}
			</span>
			<div>
				{[undefined, ...values].map((value) => (
					<button
						key={value ?? "none"}
						type="button"
						className={format.style[kind] === value ? "on" : undefined}
						aria-label={
							value ??
							t(
								kind === "color"
									? "toolbar.defaultColor"
									: "toolbar.noHighlight",
							)
						}
						aria-pressed={format.style[kind] === value}
						disabled={!format.marksEnabled}
						onMouseDown={keepFocus}
						onClick={() => format.applyStyle(kind, value)}
					>
						<i style={{ background: value }} />
					</button>
				))}
			</div>
		</div>
	);
	return (
		<div className="fo-dock-format">
			<div className="fo-dock-types">
				{format.typeItems.map((item) => (
					<button
						key={item.id}
						type="button"
						className={item === format.currentItem ? "on" : undefined}
						aria-pressed={item === format.currentItem}
						disabled={!format.typeEnabled}
						onMouseDown={keepFocus}
						onClick={() => format.setType(item.type, item.props)}
					>
						{t(item.label)}
					</button>
				))}
			</div>
			<div className="fo-dock-row">
				{Object.entries(MARKS).map(([key, { Icon, label }]) => (
					<BarButton
						key={key}
						label={t(label)}
						on={Boolean(format.marks[key as InlineMark])}
						disabled={!format.marksEnabled}
						onClick={() => format.toggleMark(key as InlineMark)}
					>
						<Icon size={21} />
					</BarButton>
				))}
			</div>
			{colors("color", TEXT_COLORS)}
			{colors(
				"bg",
				BG_COLORS.filter((c) => c !== "#00000000"),
			)}
			<div className="fo-dock-row">
				{ALIGNS.filter(([a]) => !table || a !== "justify").map(
					([align, Icon]) => (
						<BarButton
							key={align}
							label={t(`toolbar.align_${align}`)}
							on={
								(table ? (table.current ?? "left") : format.currentAlign) ===
								align
							}
							disabled={!format.typeEnabled}
							onClick={() =>
								table && align !== "justify"
									? table.align(align)
									: format.applyBlockStyle(
											"align",
											align === "left" ? undefined : align,
										)
							}
						>
							<Icon size={21} />
						</BarButton>
					),
				)}
				<BarButton
					label={t("toolbar.clearFormat")}
					disabled={!format.marksEnabled}
					onClick={format.clearFormat}
				>
					<Icons.Eraser size={21} />
				</BarButton>
			</div>
			<Chips
				label={t("toolbar.fontSize")}
				values={FONT_SIZES}
				current={
					format.style.size
						? Number.parseFloat(format.style.size)
						: format.computedSize
				}
				disabled={!format.marksEnabled}
				reset={() => format.applyStyle("size", undefined)}
				onPick={(v) => format.applyStyle("size", `${v}px`)}
			/>
			{table ? null : (
				<Chips
					label={t("toolbar.lineHeight")}
					values={LINE_HEIGHTS}
					current={format.currentLineHeight}
					disabled={!format.typeEnabled}
					onPick={(v) =>
						format.applyBlockStyle(
							"lineHeight",
							v === DEFAULT_LINE_HEIGHT ? undefined : v,
						)
					}
				/>
			)}
		</div>
	);
}

/** One value out of a swipeable row. */
function Chips({
	label,
	values,
	current,
	disabled,
	reset,
	onPick,
}: {
	label: string;
	values: number[];
	current: number | null;
	disabled: boolean;
	/** Offers "default", for a value that can be unset. */
	reset?(): void;
	onPick(value: number): void;
}) {
	const { t } = useRuntime();
	const row = useRef<HTMLDivElement>(null);
	// Start at the value in use.
	useLayoutEffect(() => {
		const el = row.current;
		const on = el?.querySelector<HTMLElement>(".on");
		if (el && on) el.scrollLeft = on.offsetLeft - el.offsetLeft - 60;
	}, []);
	return (
		<div className="fo-dock-chips">
			<span className="fo-dock-label">{label}</span>
			<div ref={row}>
				{reset ? (
					<button
						type="button"
						disabled={disabled}
						onMouseDown={keepFocus}
						onClick={reset}
					>
						{t("toolbar.default")}
					</button>
				) : null}
				{values.map((value) => (
					<button
						key={value}
						type="button"
						className={value === current ? "on" : undefined}
						aria-label={`${label} ${value}`}
						aria-pressed={value === current}
						disabled={disabled}
						onMouseDown={keepFocus}
						onClick={() => onPick(value)}
					>
						{value}
					</button>
				))}
			</div>
		</div>
	);
}
