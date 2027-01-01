import {
	Fragment,
	type ReactNode,
	type PointerEvent as ReactPointerEvent,
	type RefObject,
	useCallback,
	useEffect,
	useLayoutEffect,
	useRef,
	useState,
	useSyncExternalStore,
} from "react";
import { createPortal } from "react-dom";
import { codeCommands } from "../../blocks/CodeBlock";
import { offeredSlashItems, type SlashItem } from "../../blocks/registry";
import {
	type TableCommands,
	tableChanges,
	tableCommands,
} from "../../blocks/TableBlock";
import { caretRect, getAnchorFocus, setAnchorFocus } from "../../dom/selection";
import { hasContent } from "../../model/schema";
import {
	bordersOf,
	TABLE_BORDERS,
	TABLE_OPTION_NAMES,
	tableOption,
} from "../../model/table";
import { markOf } from "../../model/textStyles";
import { TEXT_WEIGHTS } from "../../model/weight";
import {
	DEFAULT_KEYBOARD_TOOLBAR,
	type KeyboardPanelHooks,
	type KeyboardToolbarContext,
	type KeyboardToolbarItem,
	type KeyboardToolbarItemName,
} from "../../options";
import type { PluginTextStyle } from "../../plugin";
import {
	convertibleIds,
	deleteBlocks,
	deleteSelectedBlocks,
	duplicateBlocks,
	focusEnd,
	isBlockOfType,
	moveBy,
	selectedBlocks,
	setBlocksType,
	targetBlockIds,
} from "../../store/commands";
import { indentCode, insertAtCaret } from "../CodeArea";
import { CustomButton } from "../CustomButton";
import { useEditor, useRuntime } from "../context";
import { keepFocus } from "../Dropdown";
import { EmojiPanel, useWarmPanel } from "../emoji/EmojiPicker";
import { BLOCK_BUTTONS, MARKS } from "../FormatToolbar";
import { setDockTop } from "../floating";
import { type IconComponent, Icons } from "../icons";
import { BackRow, kindsOf } from "../Kinds";
import { LazyBoundary } from "../LazyPart";
import { LineColorMenu } from "../LineColorMenu";
import {
	PanelContent,
	type PanelDock,
	type PanelRequest,
} from "../plugins/panels";
import { placeItems } from "../plugins/place";
import { useButtons } from "../plugins/useButtons";
import { richControllers, scrollCaretIntoView } from "../RichText";
import { ReviewDock, useReview } from "../review";
import {
	type Align,
	BG_COLORS,
	LINE_HEIGHTS,
	same,
	TEXT_COLORS,
	useChoices,
	useSizes,
	useWeights,
} from "../StyleControls";
import { isSheet } from "../side/isSheet";
import { getSourceEditor } from "../source/registry";
import { insertSticker } from "../stickers";
import { CELL_FILLS } from "../TableMenus";
import { DEFAULT_LINE_HEIGHT, type InlineMark, useFormat } from "../useFormat";
import { VersionIcons } from "../versions/icons";
import {
	frequentOf,
	INSERT_TABS,
	insertTab,
	keepInsertTab,
	noteInsert,
} from "./insertTabs";
import { useResting, useRestRoom } from "./resting";
import { heldFinger, useHold } from "./useHold";
import type { KeyboardToolbarProps } from "./useKeyboardToolbar";
import { keyboardViewport as viewport } from "./viewport";

/** What stands in for the keyboard; "keys" waits for it to slide back in. */
type Panel =
	| "insert"
	| "format"
	| "table"
	| "emoji"
	| "turnInto"
	| "keys"
	/** One of a plugin, by its name. */
	| `plugin:${string}`;

const isPlugin = (panel: Panel | null): panel is `plugin:${string}` =>
	Boolean(panel?.startsWith("plugin:"));
/** Panels that are also there for selected blocks, without a keyboard. */
const forBlocks = (panel: Panel | null) =>
	panel === "turnInto" || panel === "format" || isPlugin(panel);

/** Fields the toolbar works on (not captions, addresses or searches). */
const FIELD =
	".fo-blocks [data-rich], .fo-blocks .fo-code-area-input, .fo-md-source :is(textarea, [contenteditable])";
const LISTS = ["bulleted", "numbered", "todo"];
const HIGHLIGHT = "#ffd00059";
/** What changes text, next to MARKS. */
const FORMATS = ["format", "highlight", "clearFormat", "painter", "link"];
/** Where a plugin's button is that does not say so. */
const WHILE_WRITING: KeyboardToolbarContext[] = [
	"text",
	"selection",
	"list",
	"block",
];
/** Text styles are in the style panel. */
const STYLES = ["paragraph", "h1", "h2", "h3"];
const GROUPS: SlashItem["group"][] = [
	"media",
	"list",
	"advanced",
	"basic",
	"structure",
];
const ALIGNS: [Align, IconComponent][] = [
	["left", Icons.AlignLeft],
	["center", Icons.AlignCenter],
	["right", Icons.AlignRight],
	["justify", Icons.AlignJustify],
];

/** What to do with the words that are offered. */
const WORDS = {
	takeAll: ["all", Icons.Check],
	takeWord: ["word", Icons.TakeWord],
	takeOther: ["another", Icons.Another],
	takeNone: ["none", Icons.Close],
} as const;

/** Until the keyboard has come up, or is known not to. */
const KEYBOARD_WAIT_MS = 600;
/** It may close and open again as the focus moves. */
const KEYBOARD_GONE_MS = 200;
/** Less than this next to the editor is a margin, not something of its own. */
const BESIDE = 160;
/** As long as styles may take to move the toolbar away. */
const LEAVE_MS = 320;
/** The same for a popover. */
const POPOVER_LEAVE_MS = 320;
/** With less room above the toolbar, a panel goes where the keyboard is. */
const POPOVER_ROOM = 240;
/** A sliding keyboard reports its height again within this time. */
const KEYBOARD_STILL_MS = 120;
/** A finger pulls the toolbar down this far, and the keyboard goes. */
const PULL = 28;
/** What a press puts the focus in, or does something of its own with. */
const TAKES_FOCUS =
	"[data-rich], input, textarea, select, button, a, summary, video, audio, [contenteditable='true'], [data-select-on-click], [data-tap]";

/** The top of the dock at `top`, or of what lies above it while changes are reviewed. */
const clearOf = (dock: HTMLElement, top: number) => {
	const more = dock.querySelector(".fo-review-dock")?.getBoundingClientRect();
	return more?.height
		? top - (dock.getBoundingClientRect().top - more.top)
		: top;
};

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
	stickers,
	popover,
	hooks,
	pullDown,
	rests,
}: KeyboardToolbarProps) {
	const runtime = useRuntime();
	const { store, t, root, layer, keyboard, options, extras, panels } = runtime;
	const pluginButtons = useButtons();
	/** What the open panel of a plugin was asked for. */
	const [request, setRequest] = useState<PanelRequest | null>(null);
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
	// Nor does what a code block shows of its lines.
	useEditor((s) => {
		const block = s.activeId && s.blocks[store.indexOf(s.activeId)];
		if (!block || block.type !== "code") return undefined;
		return `${block.props.wrap} ${block.props.lineNumbers} ${block.props.collapsed}`;
	});
	useEditor((s) => {
		const block = s.activeId && s.blocks[store.indexOf(s.activeId)];
		return block && block.type === "code" ? block.props.marks : undefined;
	});
	const [focused, setFocused] = useState(false);
	const [copied, setCopied] = useState(false);
	const lastCode = useRef<Element | null>(null);
	const [panel, setPanel] = useState<Panel | null>(null);
	const panelRef = useRef(panel);
	panelRef.current = panel;
	/** The panel is a popover: the keyboard stays, and nothing else moves. */
	const [floats, setFloats] = useState(false);
	const floatsRef = useRef(floats);
	floatsRef.current = floats;
	/** The popovers to draw: the open one, and those on their way out. */
	const [popovers, setPopovers] = useState<Panel[]>([]);
	if (floats && panel && !popovers.includes(panel))
		setPopovers([...popovers, panel]);
	const dock = useRef<HTMLDivElement>(null);
	/** Where it goes; it may still be on its way there. */
	const dockTop = useRef(0);
	/** A panel has come up from the bottom, where this would lie on its buttons. */
	const underSheet = useSyncExternalStore(
		runtime.side.subscribe,
		() => runtime.side.getName() !== null && isSheet(),
		() => false,
	);
	const { suggestions } = runtime;
	const suggestion = useSyncExternalStore(
		suggestions.subscribe,
		suggestions.getBar,
		() => "" as const,
	);
	useEffect(() => suggestions.attach(), [suggestions]);
	/** There is something to act on. */
	const review = useReview()?.view;
	// Drawn as changes: one decides on them, with buttons in the same place.
	const areDecided =
		blocksSelected &&
		review?.open &&
		review.look !== "before" &&
		selectedBlocks(store).every(({ id }) => review.rows.get(id)?.own);
	const wanted =
		mode !== "preview" &&
		(focused || (blocksSelected && !areDecided && !underSheet));
	const wantedRef = useRef(wanted);
	wantedRef.current = wanted;
	/** Shown; it is mounted a moment before and after, to travel with the keyboard. */
	const [open, setOpen] = useState(false);
	const [mounted, setMounted] = useState(false);
	if (wanted && !mounted) setMounted(true);
	const resting = useResting(rests && !wanted && !mounted);
	const restBar = useRef<HTMLDivElement>(null);
	// Something else has the bottom of the screen now: its panel is over.
	useEffect(() => {
		if (!resting && !wantedRef.current && floatsRef.current) setPanel(null);
	}, [resting]);

	useWarmPanel(root, layer, emojis, options.emojis && emojis?.length !== 0);

	/* ------------------------------ focus ------------------------------ */

	useEffect(() => {
		const element = root.current;
		if (!element) return;
		let timer = 0;
		const update = () => {
			// It is coming back.
			if (keyboard.held) return;
			// A field in a popover: it stays, with the keyboard, for its own text.
			const over = dock.current?.querySelector(".fo-dock-popover[data-open]");
			const on =
				Boolean(fieldOf(element)) ||
				Boolean(over?.contains(document.activeElement));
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
	}, [root, keyboard]);

	// A tap beside the text would take the focus and give it back a moment
	// later: the keyboard and the toolbar would leave and come again.
	useEffect(() => {
		const element = root.current;
		if (!element) return;
		let touch = false;
		const onPointerDown = (e: PointerEvent) => {
			touch = e.pointerType === "touch";
		};
		const onMouseDown = (e: MouseEvent) => {
			if (
				touch &&
				e.target instanceof Element &&
				!e.target.closest(TAKES_FOCUS) &&
				fieldOf(element)
			)
				e.preventDefault();
		};
		element.addEventListener("pointerdown", onPointerDown, true);
		element.addEventListener("mousedown", onMouseDown);
		return () => {
			element.removeEventListener("pointerdown", onPointerDown, true);
			element.removeEventListener("mousedown", onMouseDown);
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

	/** The caret goes where it was last; before there was any, to the end. */
	const goBack = useCallback(() => {
		const last = store.lastActiveId ? store.get(store.lastActiveId) : null;
		// Not a picture: that would be selected.
		if (last && (hasContent(last) || ["code", "table"].includes(last.type)))
			store.focus(last.id, "end");
		else focusEnd(store);
	}, [store]);

	const openPanel = useCallback(
		(next: Panel) => {
			if (!fieldOf(root.current)) {
				// It does not come up just to leave again.
				if (!wantedRef.current) setKeyboard(false);
				goBack();
			}
			const top = dock.current?.getBoundingClientRect().top ?? 0;
			const inPlace = panelRef.current && !floatsRef.current;
			const float = popover && !inPlace && top >= POPOVER_ROOM;
			setFloats(float);
			if (!float && (!inPlace || panelRef.current === "keys")) refocus(false);
			setPanel(next);
			// Its emoji button is likely next.
			if (next === "insert" && options.emojis) EmojiPanel.preload();
		},
		[refocus, root, goBack, setKeyboard, options.emojis, popover],
	);
	// Selected blocks have no keyboard to come back to.
	useEffect(() => {
		if (!blocksSelected && forBlocks(panelRef.current)) setPanel(null);
	}, [blocksSelected]);
	const showKeys = useCallback(() => {
		// It never left.
		if (floatsRef.current) return setPanel(null);
		setPanel("keys");
		refocus(true);
	}, [refocus]);

	/** Open a panel that selected blocks have too, or close it again. */
	const toggleFor = useCallback(
		(next: Panel) => {
			if (panelRef.current === next)
				return store.blockRange() ? setPanel(null) : showKeys();
			if (!store.blockRange()) return openPanel(next);
			setFloats(popover);
			setPanel(next);
		},
		[openPanel, showKeys, popover, store],
	);

	// While the toolbar is there, the plugins' panels are among its own.
	useEffect(() => {
		const own: PanelDock = {
			open(next) {
				if (!wantedRef.current || !extras.panels.has(next.name)) return false;
				const same = (a?: string[], b?: string[]) => a?.join() === b?.join();
				setRequest((now) =>
					now?.name === next.name && same(now.blockIds, next.blockIds)
						? now
						: next,
				);
				toggleFor(`plugin:${next.name}`);
				return true;
			},
			close() {
				if (!isPlugin(panelRef.current)) return;
				if (store.blockRange()) setPanel(null);
				else showKeys();
			},
		};
		panels.dock = own;
		return () => {
			if (panels.dock === own) panels.dock = null;
		};
	}, [panels, extras, toggleFor, showKeys, store]);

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
		if (!element || !panel || panel === "keys" || floats) return;
		const onClick = (e: MouseEvent) => {
			if (e.target instanceof Element && e.target.closest(FIELD)) showKeys();
		};
		element.addEventListener("click", onClick);
		return () => element.removeEventListener("click", onClick);
	}, [root, panel, floats, showKeys]);

	useEffect(() => {
		if (popovers.every((name) => floats && name === panel)) return;
		const timer = window.setTimeout(
			() =>
				setPopovers((all) => all.filter((name) => floats && name === panel)),
			POPOVER_LEAVE_MS,
		);
		return () => window.clearTimeout(timer);
	}, [popovers, floats, panel]);
	useEffect(() => {
		if (!floats || !panel) return;
		const onKey = (e: KeyboardEvent) => {
			if (e.key !== "Escape") return;
			e.preventDefault();
			e.stopPropagation();
			setPanel(null);
		};
		document.addEventListener("keydown", onKey, true);
		return () => document.removeEventListener("keydown", onKey, true);
	}, [floats, panel]);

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
			if (!el || !editor) return;
			const inPlace = panelRef.current && !floatsRef.current;
			// The panel keeps its height, and the toolbar its place, until the
			// keyboard is all the way up: following it there and back is a bounce.
			viewport.hold = Boolean(inPlace);
			const view = viewport.read();
			if (view.whole && panelRef.current === "keys") setPanel(null);
			el.toggleAttribute("data-keyboard", view.open);
			el.style.setProperty("--fo-panel", `${viewport.panelHeight}px`);
			// A panel sits where the keyboard is, also while that slides away.
			const height = inPlace ? viewport.full : view.height;
			const size = el.offsetHeight;
			const top = view.top + height - size;
			el.style.transform = `translateY(${top}px)`;
			dockTop.current = top;
			// Beside a list, say, it is as wide as the editor. A phone's margins
			// are not worth a toolbar that ends before the screen does.
			const box = editor.getBoundingClientRect();
			// Without what a panel beside the text takes.
			const width =
				box.width -
				(Number.parseFloat(editor.style.getPropertyValue("--fo-side")) || 0);
			const beside = window.innerWidth - width > BESIDE;
			el.style.left = beside ? `${box.left}px` : "";
			el.style.width = beside ? `${width}px` : "";
			el.style.setProperty("--fo-room", `${top - view.top}px`);
			if (!el.hasAttribute("data-placed")) {
				// Styles may animate moves, but not the one to the first place.
				el.getBoundingClientRect();
				el.setAttribute("data-placed", "");
			}
			if (!wantedRef.current) return;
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
			reveal(field, clearOf(el, top));
		},
		[root],
	);

	// biome-ignore lint/correctness/useExhaustiveDependencies: opening a panel changes the dock's height
	useLayoutEffect(() => {
		if (wanted) place(true);
	}, [wanted, panel, floats, place]);

	// With the keyboard on its way, wait for it: shown at once, the toolbar
	// would be at the bottom first and jump. A hardware keyboard never comes.
	useEffect(() => {
		if (!wanted) {
			setOpen(false);
			const timer = window.setTimeout(() => setMounted(false), LEAVE_MS);
			return () => window.clearTimeout(timer);
		}
		// A popover does not take the keyboard's place: it waits for it, too.
		const inPlace = panel && !floats;
		if (blocksSelected || inPlace || viewport.read().open) {
			setOpen(true);
			return;
		}
		const timer = window.setTimeout(() => setOpen(true), KEYBOARD_WAIT_MS);
		return () => window.clearTimeout(timer);
	}, [wanted, blocksSelected, panel, floats]);

	useEffect(() => {
		// Also while hidden: this is when the full height is seen.
		viewport.read();
		const vv = window.visualViewport;
		let frame = 0;
		let keyboardOpen = viewport.read().open;
		let width = window.innerWidth;
		let closed = 0;
		let still = 0;
		const onResize = () => {
			place(true);
			window.clearTimeout(closed);
			window.clearTimeout(still);
			const { open } = viewport.read();
			// Another keyboard than before, not as high: up when it stands still.
			if (open && panelRef.current === "keys")
				still = window.setTimeout(
					// Another panel may have been opened by now.
					() => setPanel((now) => (now === "keys" ? null : now)),
					KEYBOARD_STILL_MS,
				);
			const had = keyboardOpen && width === window.innerWidth;
			keyboardOpen = open;
			width = window.innerWidth;
			if (open) {
				if (wantedRef.current) setOpen(true);
				return;
			}
			// Put away with the system's own button or gesture, which leaves the
			// focus in the text: the writing is over, and so is the toolbar.
			const inPlace = () => panelRef.current && !floatsRef.current;
			if (!had || inPlace()) return;
			closed = window.setTimeout(() => {
				const field = fieldOf(root.current);
				if (field && !inPlace() && getSelection()?.isCollapsed !== false)
					field.blur();
			}, KEYBOARD_GONE_MS);
		};
		const onScroll = () => place(false);
		const onSelection = () => {
			if (frame || !dock.current) return;
			frame = requestAnimationFrame(() => {
				frame = 0;
				const el = dock.current;
				if (el)
					reveal(
						fieldOf(root.current),
						clearOf(el, el.getBoundingClientRect().top),
					);
			});
		};
		vv?.addEventListener("resize", onResize);
		vv?.addEventListener("scroll", onScroll);
		window.addEventListener("resize", onResize);
		document.addEventListener("selectionchange", onSelection);
		return () => {
			cancelAnimationFrame(frame);
			window.clearTimeout(closed);
			window.clearTimeout(still);
			vv?.removeEventListener("resize", onResize);
			vv?.removeEventListener("scroll", onScroll);
			window.removeEventListener("resize", onResize);
			document.removeEventListener("selectionchange", onSelection);
		};
	}, [place, root]);

	// What changes the text at the caret leaves that line in view.
	useEffect(() => {
		if (!panel || panel === "insert" || panel === "keys") return;
		const over = floats
			? dock.current?.querySelector<HTMLElement>(
					`.fo-dock-popover[data-panel="${panel}"]`,
				)
			: null;
		const top = over
			? dockTop.current -
				(Number.parseFloat(getComputedStyle(over).marginBottom) || 0) -
				over.offsetHeight
			: dockTop.current;
		if (blocksSelected) {
			const all = root.current?.querySelectorAll(".fo-blk.selected");
			if (!all?.length) return;
			const { left, top: start } = all[0].getBoundingClientRect();
			const end = all[all.length - 1].getBoundingClientRect().bottom;
			return showAbove(all[0], new DOMRect(left, start, 0, end - start), top);
		}
		const field = over && fieldOf(root.current);
		const line = field?.matches("[data-rich]") ? caretRect(field) : null;
		if (field && line) return showAbove(field, line, top);
	}, [floats, panel, root, blocksSelected]);

	useEffect(() => {
		if (!wanted) return;
		const editor = root.current;
		return () => {
			editor?.style.removeProperty("--fo-dock");
			setDockTop(null);
		};
	}, [wanted, root]);

	// On its way out it keeps the buttons it had.
	const shown = useRef<ReactNode>(null);
	if (!mounted && !resting) return null;
	const frame = (content: ReactNode) => {
		shown.current = content;
		return createPortal(
			// biome-ignore lint/a11y/noStaticElementInteractions: a press between the buttons must not take the focus either
			<div
				ref={dock}
				className="fo-dock"
				data-open={open && wanted ? "" : undefined}
				inert={!wanted}
				onMouseDown={keepFocus}
			>
				{content}
				<ReviewDock />
			</div>,
			layer,
		);
	};
	if (!wanted && !resting) return frame(shown.current);

	/* ----------------------------- commands ---------------------------- */

	const type = format.current?.type ?? "";
	const context: KeyboardToolbarContext = resting
		? "rest"
		: format.target === "source"
			? "source"
			: blocksSelected
				? "block"
				: suggestion
					? "suggestion"
					: format.focused && !format.collapsed
						? "selection"
						: type === "table" || type === "code"
							? type
							: LISTS.includes(type)
								? "list"
								: "text";
	const list = placeItems(
		(typeof items === "object" ? items[context] : undefined) ??
			DEFAULT_KEYBOARD_TOOLBAR[context],
		pluginButtons,
		({ in: { keyboard: place } }) => {
			const own = typeof place === "object" ? place.contexts : undefined;
			return (own ?? WHILE_WRITING).includes(context) && place;
		},
	);

	const table = () => {
		const el = fieldOf(root.current)?.closest(".fo-table-block");
		return el ? tableCommands.get(el)?.() : undefined;
	};
	const code = () => {
		const el = fieldOf(root.current)?.closest(".fo-code-block");
		// The focus goes a moment before its buttons do: they stay as they are.
		if (el) lastCode.current = el;
		return lastCode.current
			? codeCommands.get(lastCode.current)?.()
			: undefined;
	};
	/** What acts on lines of code waits until they show. */
	const folded = context === "code" && Boolean(code()?.folded);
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
		if (field instanceof HTMLTextAreaElement) insertAtCaret(field, emoji);
		else if (field) richControllers.get(field)?.insertText(emoji);
	};
	const insert = (item: SlashItem) => {
		// These need a caret, and what is typed next goes on there.
		if (resting && (item.action || item.run)) goBack();
		if (item.action && resting) return setPanel("emoji");
		if (item.action) return openPanel("emoji");
		showKeys();
		if (item.run) return item.run(runtime.api);
		format.insert(item.type, item.props, item.id);
	};
	const sayCopied = () => {
		setCopied(true);
		window.setTimeout(() => setCopied(false), 1200);
	};
	const copyMarkdown = () => {
		void runtime.api.copy({ format: "markdown", ids: targetBlockIds(store) });
	};
	const hide = () => {
		setPanel(null);
		fieldOf(root.current)?.blur();
		// Not after the moment left for the focus to come back: leave with the keyboard.
		setFocused(false);
		store.clearSelection();
	};

	/* ------------------------------ render ------------------------------ */

	type Action = [
		icon: IconComponent,
		label: string,
		run: () => void,
		state?: { on?: boolean; expanded?: boolean; disabled?: boolean },
	];
	/** An image has no text to format. */
	const noText = blocksSelected && !selectedBlocks(store).some(hasContent);
	const action = (name: KeyboardToolbarItemName): Action | null | undefined => {
		if (noText && (name in MARKS || FORMATS.includes(name))) return null;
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
		// Of none that one sees as the current one: a new line for it.
		if (resting && name === "todo")
			return [Icons.Todo, t("blocks.todo"), () => format.insert("todo")];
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
			// Of whole blocks, those that can change; an image is not among them.
			const chosen = blocksSelected
				? convertibleIds(store, targetBlockIds(store))
				: null;
			if (chosen && !chosen.length) return null;
			return [
				Icon,
				t(label),
				() => format.setType(type, props),
				{
					// Of several, only when all are: tapping then takes it off.
					on: chosen
						? chosen.every((id) => store.get(id)?.type === type)
						: format.is(type),
					disabled: !format.typeEnabled,
				},
			];
		}
		switch (name) {
			case "format":
				return [
					Icons.TextStyle,
					t("keyboard.format"),
					() => toggleFor("format"),
					{ expanded: panel === "format" },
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
							{ expanded: panel === "emoji" },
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
				return [
					Icons.Indent,
					t("toolbar.indent"),
					() => shiftIndent(1),
					{ disabled: folded },
				];
			case "outdent":
				return [
					Icons.Outdent,
					t("toolbar.outdent"),
					() => shiftIndent(-1),
					{ disabled: folded },
				];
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
					() => store.undo(resting),
					{ disabled: !canUndo },
				];
			case "redo":
				return [
					Icons.Redo,
					t("help.redo"),
					() => store.redo(resting),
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
			case "table":
				return [
					Icons.Table,
					t("blocks.table"),
					() => (panel === "table" ? showKeys() : openPanel("table")),
					{ expanded: panel === "table" },
				];
			case "wrap":
			case "lineNumbers":
				return [
					name === "wrap" ? Icons.Wrap : Icons.LineNumbers,
					t(`code.${name}`),
					() => code()?.toggle(name),
					{ on: Boolean(code()?.[name]), disabled: !code() || folded },
				];
			case "copyCode":
				return [
					copied ? Icons.Check : Icons.Copy,
					t("code.copy"),
					() => {
						code()?.copy();
						sayCopied();
					},
					{ disabled: !code() },
				];
			case "fold":
				return [
					folded ? Icons.ChevronDown : Icons.ChevronUp,
					folded
						? t("code.unfold", { count: code()?.folded ?? 0 })
						: t("code.fold"),
					() => code()?.fold(),
					{ disabled: !code() },
				];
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
					// While writing, the caret and the keyboard stay.
					() => duplicateBlocks(store, targetBlockIds(store), blocksSelected),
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
			case "selectAll":
				return [
					Icons.SelectAll,
					t("keyboard.selectAll"),
					() => {
						setPanel(null);
						fieldOf(root.current)?.blur();
						store.selectAllBlocks();
					},
				];
			case "turnInto":
				return [
					Icons.TurnInto,
					t("menu.turnInto"),
					() => toggleFor("turnInto"),
					{
						expanded: panel === "turnInto",
						disabled: !convertibleIds(store, targetBlockIds(store)).length,
					},
				];
			case "copyMarkdown":
				return [Icons.Markdown, t("menu.copyMarkdown"), copyMarkdown];
			case "copyAll":
				return [
					copied ? Icons.Check : Icons.Copy,
					t("keyboard.copyAll"),
					() =>
						void runtime.api.copy({ format: "markdown" }).then((done) => {
							// Without the check mark it is not on the clipboard.
							if (done) sayCopied();
						}),
				];
			case "find":
				return [
					VersionIcons.Search,
					t("find.title"),
					() => runtime.api.openFind(),
				];
			default:
				return null;
		}
	};

	/** With a panel open, the page does not look as it does without. */
	const press = (name: string) => {
		if (popover && !popovers.length) hooks?.press?.(name);
	};
	const renderItem = (item: KeyboardToolbarItem) => {
		if (typeof item === "object")
			return (
				<CustomButton
					item={item}
					keepFocus
					expanded={panel === `plugin:${item.panel}`}
					onPanel={(name) => panels.open(name, {})}
				/>
			);
		const words = WORDS[item as keyof typeof WORDS];
		if (words) {
			const [word, Icon] = words;
			return context === "suggestion" ? (
				<BarButton
					label={t(`suggestion.${word}`)}
					word={word}
					// While one waits there is only this to be done with it.
					disabled={suggestion === "waits" && word !== "none"}
					onClick={() => suggestions.press(word)}
				>
					<Icon size={22} />
				</BarButton>
			) : null;
		}
		if (item === "lineColor") {
			const now = code();
			return now ? (
				<LineColorMenu
					bar
					field={now.field}
					marks={now.marks}
					disabled={folded}
					onPick={now.setColor}
				/>
			) : null;
		}
		const found = action(item as KeyboardToolbarItemName);
		if (!found) return null;
		const [Icon, label, run, state] = found;
		return (
			<BarButton
				label={label}
				onClick={run}
				onPress={() => press(item as string)}
				{...state}
			>
				<Icon size={22} />
			</BarButton>
		);
	};

	const inserts = offeredSlashItems(options)
		.filter((item) => !STYLES.includes(item.id))
		.sort((a, b) => GROUPS.indexOf(a.group) - GROUPS.indexOf(b.group));
	const panelOpen =
		!floats &&
		panel !== null &&
		panel !== "keys" &&
		!(forBlocks(panel) && blocksSelected);

	const pluginPanel = (name: `plugin:${string}`) => {
		const id = name.slice("plugin:".length);
		const found = extras.panels.get(id);
		return found ? (
			<div
				className="fo-plugin-panel"
				data-panel={id}
				role="dialog"
				aria-label={t(found.title)}
			>
				<PanelContent
					panel={found}
					request={request?.name === id ? request : {}}
					close={panels.close}
				/>
			</div>
		) : null;
	};

	const panelContent = (name: Panel) =>
		isPlugin(name) ? (
			pluginPanel(name)
		) : name === "insert" ? (
			<InsertPanel items={inserts} onPick={insert} />
		) : name === "turnInto" ? (
			<TurnIntoPanel />
		) : name === "format" ? (
			<FormatPanel format={format} table={table()} />
		) : name === "table" ? (
			<TablePanel read={table} />
		) : name === "emoji" ? (
			<LazyBoundary part="emoji" kind="fill" onClose={showKeys}>
				<EmojiPanel
					anchor={null}
					groups={emojis}
					stickers={format.target === "source" ? undefined : stickers}
					onSticker={(sticker) =>
						void insertSticker(runtime, sticker).then(() => setPanel(null))
					}
					onPick={pickEmoji}
					onClose={showKeys}
				/>
			</LazyBoundary>
		) : null;

	const backdrop = (
		// Over the text: a tap beside the popover closes it, and nothing else.
		// biome-ignore lint/a11y/noStaticElementInteractions: Escape does the same
		<div
			className="fo-dock-backdrop"
			onPointerDown={() => setPanel(null)}
			onMouseDown={keepFocus}
		/>
	);

	if (resting)
		return (
			<>
				<RestBar label={t("keyboard.resting")} bar={restBar}>
					<BarButton
						label={t("toolbar.insert")}
						expanded={panel === "insert"}
						onPress={() => press("insert")}
						onClick={() => {
							if (panel) return setPanel(null);
							if (!popover) return openPanel("insert");
							// As with the keyboard, only that nothing gets the focus.
							setFloats(true);
							setPanel("insert");
						}}
					>
						<Icons.Plus size={24} />
					</BarButton>
					{list.map((item) => (
						<Fragment key={typeof item === "object" ? item.key : item}>
							{renderItem(item)}
						</Fragment>
					))}
					<BarButton label={t("keyboard.show")} onClick={goBack}>
						<Icons.Keyboard size={22} />
					</BarButton>
				</RestBar>
				{popovers.length
					? createPortal(
							<RestDock bar={restBar}>
								{backdrop}
								{popovers.map((name) => (
									<Popover
										key={name}
										name={name}
										open={floats && name === panel}
										bar={restBar}
										hooks={hooks}
									>
										{panelContent(name)}
									</Popover>
								))}
							</RestDock>,
							layer,
						)
					: null}
			</>
		);

	return frame(
		<>
			{popovers.length ? backdrop : null}
			<Bar
				label={t("keyboard.label")}
				context={context}
				onPull={pullDown ? hide : undefined}
			>
				{context === "suggestion" ? null : (
					<BarButton
						label={t("toolbar.insert")}
						expanded={panel === "insert"}
						onPress={() => press("insert")}
						onClick={() =>
							panel === "insert" ? showKeys() : openPanel("insert")
						}
					>
						<Icons.Plus size={24} />
					</BarButton>
				)}
				{list.map((item) => (
					<Fragment key={typeof item === "object" ? item.key : item}>
						{renderItem(item)}
					</Fragment>
				))}
				<BarButton
					label={t(panelOpen ? "keyboard.show" : "keyboard.hide")}
					onClick={panelOpen ? showKeys : hide}
				>
					{panelOpen ? (
						<Icons.Keyboard size={22} />
					) : (
						<Icons.HideKeyboard size={22} />
					)}
				</BarButton>
			</Bar>
			{popovers.map((name) => (
				<Popover
					key={name}
					name={name}
					open={floats && name === panel}
					hooks={hooks}
				>
					{panelContent(name)}
				</Popover>
			))}
			{panel && !floats ? (
				<div
					className={`fo-dock-panel${forBlocks(panel) && blocksSelected ? " fit" : ""}`}
				>
					{panelContent(panel)}
				</div>
			) : null}
		</>,
	);
}

/** At the bottom of the editor while the keyboard is away. */
function RestBar({
	label,
	bar,
	children,
}: {
	label: string;
	bar: RefObject<HTMLDivElement | null>;
	children: ReactNode;
}) {
	useRestRoom(bar);
	return (
		<div ref={bar} className="fo-rest" role="toolbar" aria-label={label}>
			{children}
		</div>
	);
}

/** Right on top of that bar, as wide as the editor: where its panels stand. */
function RestDock({
	bar,
	children,
}: {
	bar: RefObject<HTMLDivElement | null>;
	children: ReactNode;
}) {
	const { root } = useRuntime();
	const measure = useCallback(() => {
		const top = bar.current?.getBoundingClientRect().top ?? 0;
		const box = root.current?.getBoundingClientRect();
		return { top, left: box?.left ?? 0, width: box?.width ?? 0 };
	}, [bar, root]);
	const [{ top, left, width }, setAt] = useState(measure);
	useEffect(() => {
		const update = () => setAt(measure());
		window.addEventListener("resize", update);
		return () => window.removeEventListener("resize", update);
	}, [measure]);
	const style = { top, left, width, "--fo-room": `${top}px` };
	return (
		<div className="fo-dock fo-dock-rest" data-open="" style={style}>
			{children}
		</div>
	);
}

/**
 * One strip with every button, which slides sideways. Pulled down, it puts the
 * keyboard away.
 */
function Bar({
	label,
	context,
	onPull,
	children,
}: {
	label: string;
	context: KeyboardToolbarContext;
	/** Left out, pulling does nothing. */
	onPull?(): void;
	children: ReactNode;
}) {
	const from = useRef<{ x: number; y: number } | null>(null);
	/** The buttons to draw: those of now, and those on their way out. */
	const [rows, setRows] = useState([context]);
	if (!rows.includes(context))
		setRows([...rows, context].sort((a, b) => ORDER[a] - ORDER[b]));
	const drawn = useRef<Partial<Record<KeyboardToolbarContext, ReactNode>>>({});
	drawn.current[context] = children;
	const gone = useCallback(
		(row: KeyboardToolbarContext) =>
			setRows((all) => all.filter((other) => other !== row)),
		[],
	);

	const letGo = (e: ReactPointerEvent<HTMLElement>) => {
		if (!from.current) return;
		from.current = null;
		e.currentTarget.style.removeProperty("--fo-pull");
	};
	return (
		<div
			className="fo-dock-bar"
			role="toolbar"
			aria-label={label}
			onPointerDown={(e) => {
				if (onPull && e.pointerType !== "mouse" && e.isPrimary)
					from.current = { x: e.clientX, y: e.clientY };
			}}
			// Sideways the browser scrolls, and sends pointercancel.
			onPointerMove={(e) => {
				if (!from.current || !e.isPrimary || heldFinger()) return;
				const bar = e.currentTarget;
				const down = e.clientY - from.current.y;
				if (down < PULL || down < Math.abs(e.clientX - from.current.x)) {
					const give = Math.max(0, Math.min(8, down * 0.3));
					bar.style.setProperty("--fo-pull", `${give}px`);
					return;
				}
				// Without waiting for the finger to lift: it goes on down as it leaves.
				from.current = null;
				bar.style.setProperty("--fo-pull", "20px");
				window.setTimeout(
					() => bar.style.removeProperty("--fo-pull"),
					LEAVE_MS,
				);
				onPull?.();
			}}
			onPointerUp={letGo}
			onPointerCancel={letGo}
		>
			{rows.map((row) => (
				<Row
					key={row}
					name={row}
					side={
						row === context
							? undefined
							: ORDER[row] < ORDER[context]
								? "before"
								: "after"
					}
					onGone={gone}
				>
					{drawn.current[row]}
				</Row>
			))}
		</div>
	);
}

/** From left to right, as if all were one long strip. Writing is at its start. */
const ORDER: Record<KeyboardToolbarContext, number> = {
	source: 0,
	text: 1,
	list: 2,
	suggestion: 3,
	table: 4,
	code: 5,
	selection: 6,
	block: 7,
	/** Not in the strip: it has a place of its own. */
	rest: 8,
};

/**
 * The buttons of one context. When the context changes, a look with a
 * transition on `.fo-dock-items` gets both rows for as long as that takes: the
 * one that leaves has `data-side`, and the new one starts out with it. Without
 * a transition they are swapped at once.
 */
function Row({
	name,
	side,
	onGone,
	children,
}: {
	name: KeyboardToolbarContext;
	/** Which way it is out of sight; left out, these are the buttons of now. */
	side?: "before" | "after";
	onGone(name: KeyboardToolbarContext): void;
	children: ReactNode;
}) {
	const ref = useRef<HTMLDivElement>(null);
	const shown = useRef(false);
	// Styles let the buttons fade out where there are more.
	const edges = useCallback(() => {
		const el = ref.current;
		if (!el) return;
		const left = el.scrollWidth - el.clientWidth - el.scrollLeft;
		el.toggleAttribute("data-before", el.scrollLeft > 1);
		el.toggleAttribute("data-after", left > 1);
	}, []);
	useLayoutEffect(edges);
	useEffect(() => {
		window.addEventListener("resize", edges);
		return () => window.removeEventListener("resize", edges);
	}, [edges]);

	useLayoutEffect(() => {
		const el = ref.current;
		if (!el || side) return;
		const other = el.parentElement?.querySelector<HTMLElement>(
			":scope > [data-side]",
		);
		// The first row, or one that was still leaving: that turns around.
		if (!other || shown.current) return;
		if (!el.closest(".fo-dock")?.hasAttribute("data-open")) return;
		// It has been measured where it ends: getting to its start is no motion.
		el.style.transition = "none";
		el.dataset.side = other.dataset.side === "before" ? "after" : "before";
		el.getBoundingClientRect();
		el.style.transition = "";
		delete el.dataset.side;
	}, [side]);
	useLayoutEffect(() => {
		const el = ref.current;
		if (!el) return;
		shown.current = true;
		if (!side) return;
		const seen = el.closest(".fo-dock")?.hasAttribute("data-open");
		const ms = seen ? transitionMs(el) : 0;
		if (ms < 1) return onGone(name);
		const timer = window.setTimeout(() => onGone(name), ms + 40);
		return () => window.clearTimeout(timer);
	}, [side, name, onGone]);

	return (
		<div
			ref={ref}
			className="fo-dock-items"
			data-side={side}
			aria-hidden={side ? true : undefined}
			onScroll={edges}
		>
			{children}
		</div>
	);
}

function transitionMs(el: Element) {
	const { transitionDuration, transitionDelay } = getComputedStyle(el);
	const longest = (list: string) =>
		Math.max(...list.split(",").map((time) => Number.parseFloat(time) || 0));
	return (longest(transitionDuration) + longest(transitionDelay)) * 1000;
}

/**
 * A panel above the toolbar. It grows out of the middle of its button, from
 * about the button's size, and goes back there. Turned around half way, it
 * goes on from where it is.
 */
function Popover({
	name,
	open,
	bar: other,
	hooks,
	children,
}: {
	name: string;
	open: boolean;
	hooks?: KeyboardPanelHooks;
	/** The bar with its button, if that is not in the dock. */
	bar?: RefObject<HTMLElement | null>;
	children: ReactNode;
}) {
	const ref = useRef<HTMLDivElement>(null);
	const given = useRef(hooks);
	given.current = hooks;
	useLayoutEffect(() => {
		const el = ref.current;
		const dock = el?.closest(".fo-dock");
		if (!el || !dock) return;
		if (!open) {
			el.removeAttribute("data-open");
			return;
		}
		const place = () => {
			const bar = dock.getBoundingClientRect();
			const buttons = [
				...(other?.current?.querySelectorAll(".fo-icon-btn") ??
					dock.querySelectorAll(
						".fo-dock-items:not([data-side]) .fo-icon-btn",
					)),
			];
			const middle = (button?: Element) => {
				const box = button?.getBoundingClientRect();
				return box ? box.left + box.width / 2 - bar.left : 0;
			};
			// Its button may be out of sight, or gone: then from "+".
			let x = middle(buttons.find((b) => b.ariaExpanded === "true"));
			if (x < 12 || x > bar.width - 12) x = middle(buttons[0]);
			const box = getComputedStyle(el);
			const edge = Number.parseFloat(box.getPropertyValue("--edge")) || 8;
			const most = bar.width - el.offsetWidth - edge;
			const left = Math.max(edge, Math.min(x - el.offsetWidth / 2, most));
			const strip =
				other?.current ?? dock.querySelector<HTMLElement>(".fo-dock-bar");
			const gap = Number.parseFloat(box.marginBottom) || 0;
			const down = gap + (strip?.offsetHeight ?? 0) / 2;
			el.style.left = `${left}px`;
			el.style.transformOrigin = `${x - left}px calc(100% + ${down}px)`;
			el.style.setProperty("--from", `${Math.max(0.16, 44 / el.offsetWidth)}`);
		};
		place();
		// The first look is the small one, so that there is a way to go.
		el.getBoundingClientRect();
		el.setAttribute("data-open", "");
		const done = given.current?.open?.(el, heldFinger() ?? undefined);
		window.addEventListener("resize", place);
		return () => {
			window.removeEventListener("resize", place);
			done?.();
		};
	}, [open, other]);
	return (
		<div ref={ref} className="fo-dock-popover" data-panel={name} inert={!open}>
			{children}
		</div>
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

/**
 * Scroll the caret's line out from under a popover, but not under what floats
 * at the top. At the end of a text there is nothing left to scroll: that room
 * is lent. When the popover closes, the text goes back to where it was.
 */
function showAbove(
	of: Element,
	line: Pick<DOMRect, "top" | "bottom">,
	bottom: number,
) {
	const scroller = of.closest<HTMLElement>("[data-scroller]");
	if (!scroller) return;
	const top =
		scroller.getBoundingClientRect().top +
		(Number.parseFloat(getComputedStyle(scroller).scrollPaddingTop) || 0);
	const by = Math.min(line.bottom + 12 - bottom, line.top - top);
	if (by <= 0) return;
	const before = scroller.scrollTop;
	const missing = before + by - (scroller.scrollHeight - scroller.clientHeight);
	if (missing > 0) scroller.style.paddingBottom = `${Math.ceil(missing)}px`;
	const behavior = matchMedia("(prefers-reduced-motion: reduce)").matches
		? "auto"
		: "smooth";
	const to = before + by;
	let taken = false;
	const take = () => {
		taken = true;
	};
	scroller.addEventListener("touchmove", take, { passive: true });
	scroller.scrollTo({ top: to, behavior });
	return () => {
		scroller.removeEventListener("touchmove", take);
		// Back to where it was, unless someone has scrolled on since.
		if (!taken) scroller.scrollTo({ top: before, behavior });
		if (missing > 0)
			window.setTimeout(() => {
				scroller.style.paddingBottom = "";
			}, 400);
	};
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
	expanded,
	disabled,
	word,
	onPress,
	onClick,
	children,
}: {
	label: string;
	/** What it does with the words that are offered. */
	word?: string;
	on?: boolean;
	/** It opens a panel, which is open or not. */
	expanded?: boolean;
	disabled?: boolean;
	/** A finger is on the button of a panel. */
	onPress?(): void;
	onClick(): void;
	children: ReactNode;
}) {
	const hold = useHold(onClick, expanded);
	return (
		<button
			ref={hold.button}
			type="button"
			className={`fo-icon-btn${on || expanded ? " on" : ""}`}
			aria-label={label}
			aria-pressed={on}
			aria-expanded={expanded}
			data-word={word}
			disabled={disabled}
			onPointerDown={(e) => {
				if (expanded === false) onPress?.();
				hold.onPointerDown(e);
			}}
			onMouseDown={keepFocus}
			onClick={() => {
				if (!hold.justOpened()) onClick();
			}}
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
	const { t, extras } = useRuntime();
	const { sizes, nameOf } = useSizes();
	const showWeight = useWeights();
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
			{/* A table does not turn into any of these. */}
			<div className="fo-dock-types" hidden={Boolean(table)}>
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
			{extras.textStyles.map((style) => (
				<ChoiceChips key={style.key} of={style} format={format} />
			))}
			<Chips
				label={t("toolbar.fontSize")}
				values={sizes}
				say={(v) => nameOf(v) ?? (extras.sizes ? `${v}px` : v)}
				current={sizes.filter((v) =>
					same(
						v,
						format.style.size
							? Number.parseFloat(format.style.size)
							: format.computedSize,
					),
				)}
				disabled={!format.marksEnabled}
				reset={() => format.applyStyle("size", undefined)}
				onPick={(v) => format.applyStyle("size", `${v}px`)}
			/>
			<Chips
				label={t("toolbar.fontWeight")}
				values={TEXT_WEIGHTS}
				say={showWeight}
				read={(v) => t(`toolbar.weight_${v}`)}
				current={[Number(format.style.weight) || format.computedWeight]}
				disabled={!format.marksEnabled}
				reset={() => format.applyStyle("weight", undefined)}
				onPick={(v) => format.applyStyle("weight", String(v))}
			/>
			{table ? null : (
				<Chips
					label={t("toolbar.lineHeight")}
					values={LINE_HEIGHTS}
					current={[format.currentLineHeight]}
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

/** All there is to do with a table: the cells chosen, rows, columns, borders. */
function TablePanel({ read }: { read(): TableCommands | undefined }) {
	const { t } = useRuntime();
	// Again once the table is drawn: what can be done next depends on it.
	useSyncExternalStore(tableChanges.subscribe, tableChanges.read);
	const table = read();
	if (!table) return null;
	type Choice = [
		label: string,
		run: (() => void) | undefined,
		state?: { on?: boolean; danger?: boolean },
	];
	const row = (columns: number, choices: Choice[]) => (
		<div className="fo-dock-types" data-columns={columns}>
			{choices.map(([label, run, state]) => (
				<button
					key={label}
					type="button"
					className={
						[state?.on && "on", state?.danger && "danger"]
							.filter(Boolean)
							.join(" ") || undefined
					}
					aria-pressed={state?.on}
					disabled={!run}
					onMouseDown={keepFocus}
					onClick={run}
				>
					{label}
				</button>
			))}
		</div>
	);
	return (
		<div className="fo-dock-format fo-dock-table">
			<div className="fo-dock-colors">
				<span className="fo-dock-label">
					{table.cells > 1
						? t("table.fillCells", { n: table.cells })
						: t("table.fill")}
				</span>
				<div>
					{[undefined, ...CELL_FILLS].map((value) => (
						<button
							key={value ?? "none"}
							type="button"
							className={table.fill === value ? "on" : undefined}
							aria-label={
								value ? `${t("table.fill")} ${value}` : t("table.noFill")
							}
							aria-pressed={table.fill === value}
							onMouseDown={keepFocus}
							onClick={() => table.setFill(value)}
						>
							<i style={{ background: value }} />
						</button>
					))}
				</div>
			</div>
			{table.cells > 1
				? row(2, [
						[t("table.merge"), table.merge],
						[t("table.split"), table.split],
						[t("table.copyCells"), table.copy],
						[t("table.clearCells"), table.clear],
					])
				: row(3, [
						[t("table.mergeRight"), table.mergeRight],
						[t("table.mergeDown"), table.mergeDown],
						[t("table.split"), table.split],
					])}
			{row(2, [
				[t("table.rowAbove"), () => table.addRow(true)],
				[t("table.rowBelow"), () => table.addRow()],
				[t("table.colLeft"), () => table.addCol(true)],
				[t("table.colRight"), () => table.addCol()],
				[
					table.rows > 1
						? t("table.delRows", { n: table.rows })
						: t("table.delRow"),
					table.removeRow,
					{ danger: true },
				],
				[
					table.cols > 1
						? t("table.delCols", { n: table.cols })
						: t("table.delCol"),
					table.removeCol,
					{ danger: true },
				],
			])}
			{row(
				4,
				TABLE_BORDERS.map((borders) => [
					t(`table.borders_${borders}`),
					() => table.setBorders(borders),
					{ on: bordersOf(table.look) === borders },
				]),
			)}
			{row(
				2,
				TABLE_OPTION_NAMES.map((name) => [
					t(`table.${name}`),
					() => table.toggle(name),
					{ on: tableOption(table.look, name) },
				]),
			)}
		</div>
	);
}

/** A style that a plugin adds. */
function ChoiceChips({
	of,
	format,
}: {
	of: PluginTextStyle;
	format: ReturnType<typeof useFormat>;
}) {
	const { t } = useRuntime();
	const { choices, current, show } = useChoices(
		of,
		format.style[markOf(of)] ?? format.computed[markOf(of)],
	);
	return (
		<Chips
			label={t(of.title)}
			values={choices.map(({ value }) => value)}
			current={current}
			say={show}
			disabled={!format.marksEnabled}
			reset={() => format.applyStyle(markOf(of), undefined)}
			onPick={(value) => format.applyStyle(markOf(of), value)}
		/>
	);
}

/** One value out of a swipeable row. */
function Chips<V extends string | number>({
	label,
	values,
	say = String,
	read = String,
	current,
	disabled,
	reset,
	onPick,
}: {
	label: string;
	values: readonly V[];
	/** What stands on one, where that is not its value. */
	say?(value: V): ReactNode;
	/** The same in plain words, to be read out. */
	read?(value: V): string;
	current: readonly (V | null | undefined)[];
	disabled: boolean;
	/** Offers "default", for a value that can be unset. */
	reset?(): void;
	onPick(value: V): void;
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
						className={current.includes(value) ? "on" : undefined}
						aria-label={`${label} ${read(value)}`}
						aria-pressed={current.includes(value)}
						disabled={disabled}
						onMouseDown={keepFocus}
						onClick={() => onPick(value)}
					>
						{say(value)}
					</button>
				))}
			</div>
		</div>
	);
}

/** The tiles of what can be inserted; some ask which kind of it. */
function InsertPanel({
	items,
	onPick,
}: {
	items: SlashItem[];
	onPick(item: SlashItem): void;
}) {
	const { t } = useRuntime();
	const [parent, setParent] = useState<SlashItem | null>(null);
	const [tab, setTab] = useState(insertTab);
	const tabs = items.some((item) => item.group === "structure");
	// As it was when the panel opened: nothing moves under the finger.
	const [frequent] = useState(() => frequentOf(items));
	const shown = !tabs
		? items
		: tab === "frequent"
			? frequent
			: items.filter(
					(item) => (item.group === "structure") === (tab === "structure"),
				);
	const pick = (item: SlashItem) => {
		// Of a kind, such as a warning, what it is a kind of.
		if (tabs) noteInsert((parent ?? item).id);
		onPick(item);
	};
	return (
		<>
			{parent ? (
				<BackRow label={t(parent.label)} onBack={() => setParent(null)} />
			) : null}
			<div className="fo-dock-grid" data-tabs={tabs || undefined}>
				{(parent ? kindsOf(parent) : shown).map((item) => {
					const Icon = item.icon;
					return (
						<button
							key={item.id}
							type="button"
							onMouseDown={keepFocus}
							onClick={() => (item.kinds ? setParent(item) : pick(item))}
						>
							<span className="fo-dock-tile">
								<Icon size={24} style={{ color: item.color }} />
							</span>
							{t(item.label)}
						</button>
					);
				})}
			</div>
			{/* At the bottom, so that they stay put when a tab has more rows. */}
			{tabs && !parent ? (
				<div className="fo-dock-tabs" role="tablist">
					{INSERT_TABS.map((name) => (
						<button
							key={name}
							type="button"
							role="tab"
							aria-selected={name === tab}
							onMouseDown={keepFocus}
							onClick={() => {
								keepInsertTab(name);
								setTab(name);
							}}
						>
							{t(`slash.tabs.${name}`)}
						</button>
					))}
				</div>
			) : null}
		</>
	);
}
