import {
	type KeyboardEvent,
	type ReactNode,
	type PointerEvent as ReactPointerEvent,
	useCallback,
	useEffect,
	useLayoutEffect,
	useRef,
	useState,
	useSyncExternalStore,
} from "react";
import { readCaret } from "../dom/caret";
import { isMarkdownFile, type PastePayload, readClipboard } from "../dom/paste";
import { caretRect } from "../dom/selection";
import { createBlock, floats, hasContent, newId } from "../model/schema";
import type { Block } from "../model/types";
import { OWN } from "../review/types";
import {
	deleteSelectedBlocks,
	duplicateBlocks,
	focusEnd,
	indent,
	moveBy,
	selectedBlocks,
	writeBlocksToClipboard,
} from "../store/commands";
import { isVirtual, preloadsNow } from "../virtualConfig";
import { AnnotationMarks, BesideText } from "./annotations";
import { BlockMenu } from "./BlockMenu";
import { BlockView } from "./BlockView";
import { startBlockDrag } from "./blockDrag";
import { useEditor, useRuntime } from "./context";
import { followPointer, stopFollowing } from "./handle";
import { LoadNotice } from "./LazyPart";
import { useListPlace } from "./place";
import { transformPasted } from "./plugins/extras";
import { useReview } from "./review";
import type { Held, RowPlace } from "./review/layer";
import type { ReviewItem, ReviewOutcome, ReviewRows } from "./review/session";
import type { WritingProps } from "./review/writing";
import { toggleSelectionMark } from "./selection/commands";
import { TextSelectionController } from "./selection/controller";
import { markOfKey } from "./selection/keys";
import { stickerBehind } from "./stickers";
import { TouchSelection } from "./TouchSelection";
import {
	blockIdAtNode,
	MOUNTED_BLOCKS,
	SCROLLER_SELECTOR,
	scrollAtEdge,
	scrollport,
} from "./virtual/blockGeometry";
import { floatsAtEnds } from "./virtual/ends";
import { ListOrdinalCache } from "./virtual/listOrdinalCache";
import { useBlockHeights, useVirtualRuntime } from "./virtual/useBlockHeights";
import { useBlockPins } from "./virtual/useBlockPins";
import type { VirtualListHandle } from "./virtual/VirtualList";

/**
 * Until the windowing code arrives, nothing is drawn, rather than every block.
 * Only a document that is on the page and has grown past the threshold stays as
 * it is, and one whose code does not come is drawn whole: up to so many blocks.
 */
const PLAIN_WHILE_LOADING_UP_TO = 1000;
const findEditorScroller = (element: HTMLElement) =>
	element.closest<HTMLElement>(SCROLLER_SELECTOR);

interface Props {
	readOnly?: boolean;
	sourceCursor?: string | null;
}

export function BlockList(props: Props) {
	const { store, options, uploads, api, extras, panels } = useRuntime();
	const readOnly = props.readOnly ?? options.readOnly;
	/** What is about to be pasted, as the plugins want it. */
	const paste = useCallback(
		(payload: PastePayload | null) => transformPasted(extras, payload, api),
		[extras, api],
	);
	const blocks = useEditor((s) => s.blocks);
	const selection = useEditor((s) => s.selection);
	const blockSelection = selection?.kind === "blocks";
	/** Several blocks are selected: they have one handle. */
	const many = blockSelection && selection.anchor !== selection.focus;
	const activeId = useEditor((s) => s.activeId);
	const slashId = useEditor((s) => s.slash?.blockId);
	const font = useEditor((s) => s.settings.font);
	const wantVirtual = isVirtual(options.virtualize, blocks.length);
	// WYSIWYG has no mode button to hover, so only idle preloading applies.
	const preloadVirtual =
		!wantVirtual && preloadsNow(options.virtualize, blocks.length);
	const {
		runtime,
		failed: virtualFailed,
		retry: retryVirtual,
	} = useVirtualRuntime(wantVirtual, preloadVirtual);
	const virtual = wantVirtual && runtime !== null;
	const loadingVirtual = wantVirtual && runtime === null;
	const root = useRef<HTMLDivElement>(null);
	const virtualList = useRef<VirtualListHandle>(null);
	// To draw all of it only to put the list in its place took longer than the
	// code takes to come: 1 s with 700 blocks. But where most of it is there
	// already, and somebody writes in it, it stays there.
	const drawn = useRef(0);
	const waits =
		loadingVirtual &&
		(blocks.length > PLAIN_WHILE_LOADING_UP_TO ||
			(drawn.current * 2 < blocks.length && !virtualFailed));
	useLayoutEffect(() => {
		drawn.current = virtual || waits ? 0 : blocks.length;
	});
	const onMeasure = useBlockHeights(
		store,
		root,
		virtualList,
		runtime,
		virtual,
		font,
	);
	useListPlace(
		store,
		root,
		virtualList,
		virtual ? "virtual" : waits ? "none" : "plain",
	);
	const { focused, composing, composingId, endpoints } = useBlockPins(
		root,
		virtual,
	);
	/** What is changed in it is drawn there, however far one scrolls. */
	const panelId = useSyncExternalStore(
		panels.subscribe,
		() => panels.floating?.blockIds?.[0],
		() => undefined,
	);
	const [ordinals] = useState(() => new ListOrdinalCache());
	const [dragIds, setDragIds] = useState<readonly string[]>([]);
	const cancelDrag = useRef<(() => void) | undefined>(undefined);
	const [menu, setMenu] = useState<{
		id: string;
		rect: DOMRect;
		at: number;
	} | null>(null);
	const menuOf = useRef<string | undefined>(undefined);
	menuOf.current = menu?.id;
	const overlay = useRef<HTMLDivElement>(null);
	const [textSelection] = useState(() => new TextSelectionController(store));
	const touchPress = useRef(false);
	/** The sticker under the text that the press is for. */
	const behind = useRef<string | null>(null);
	const dragSelect = useRef<{
		pointerId: number;
		from: string;
		insideBlock: boolean;
		last: string | null;
		startX: number;
		startY: number;
		x: number;
		y: number;
	} | null>(null);

	ordinals.update(store);
	useLayoutEffect(
		() =>
			store.subscribeChanges((change) =>
				ordinals.update(store, change.blockIds),
			),
		[ordinals, store],
	);

	useLayoutEffect(() => {
		const unregister = store.registerBlockScroller((id, align, afterAlign) => {
			if (virtual) {
				const index = store.indexOf(id);
				if (!virtualList.current || index < 0) return false;
				virtualList.current.scrollToIndex(index, align, afterAlign);
				return true;
			}
			const block = root.current?.querySelector<HTMLElement>(
				`.fo-blocks > .fo-blk[data-block-id="${CSS.escape(id)}"], .fo-blocks > [data-review-place="own"][data-review-at="${CSS.escape(id)}"]`,
			);
			if (!block) return false;
			block.scrollIntoView({
				block: align === "auto" ? "nearest" : align,
				behavior: "instant",
			});
			afterAlign?.();
			return true;
		});
		return () => {
			cancelDrag.current?.();
			unregister();
		};
	}, [store, virtual]);

	// Apply caret requests once the new block DOM exists.
	useLayoutEffect(() => {
		store.flushFocus();
	});

	// Selection mode takes keyboard focus on the list itself.
	useEffect(() => {
		if (!blockSelection || readOnly) return;
		const active = document.activeElement as HTMLElement | null;
		if (
			active &&
			root.current?.contains(active) &&
			active.matches("input, textarea")
		)
			return;
		root.current?.focus({ preventScroll: true });
	}, [blockSelection, readOnly]);

	const blockAt = useCallback(
		(x: number, y: number) => {
			const element = root.current;
			const list = element?.querySelector<HTMLElement>(".fo-blocks");
			if (!list || !element) return null;
			const scroller = findEditorScroller(element);
			if (scroller) {
				const { top, bottom } = scrollport(scroller);
				y = Math.max(top, Math.min(bottom - 1, y));
			}
			const id = blockIdAtNode(
				list,
				element.ownerDocument.elementFromPoint(x, y),
			);
			if (id) return id;
			if (virtual) {
				const tree = store.blockTree;
				const index = tree.indexAtOffset(y - list.getBoundingClientRect().top);
				return index >= 0 ? tree.idAt(index) : null;
			}
			// Outside any block: nearest by vertical position.
			const rows = list.querySelectorAll<HTMLElement>(MOUNTED_BLOCKS);
			for (const row of rows) {
				if (y < row.getBoundingClientRect().bottom)
					return row.dataset.blockId ?? null;
			}
			return rows[rows.length - 1]?.dataset.blockId ?? null;
		},
		[store, virtual],
	);

	// Cross-block text selection: drags and Shift + click from text, drawing,
	// and the keyboard and clipboard while it is active (ui/selection).
	useLayoutEffect(() => {
		const element = root.current;
		if (!element) return;
		return textSelection.attach({
			root: element,
			overlay: () => overlay.current,
			blockAt,
			scroller: () => findEditorScroller(element),
			readOnly: () => readOnly,
		});
	}, [textSelection, blockAt, readOnly]);

	// Undo returns to where a change was made, also one made with a button.
	useEffect(() => {
		if (readOnly) return;
		const onSelection = () => {
			const field = document.activeElement;
			if (!field || !root.current?.contains(field)) return;
			if (store.state.selection) return;
			const caret = readCaret(field);
			if (caret) store.caret = caret;
		};
		document.addEventListener("selectionchange", onSelection);
		return () => document.removeEventListener("selectionchange", onSelection);
	}, [store, readOnly]);

	/* ------------------------- mouse range selection ------------------------- */

	/**
	 * A press on text with a sticker under it writes there, as ever. Pressing
	 * again, beside the letters, takes the sticker.
	 */
	const onMouseDown = (e: React.MouseEvent<HTMLDivElement>) => {
		behind.current = null;
		const { target } = e;
		if (readOnly || e.button !== 0 || !(target instanceof Element)) return;
		const rich = target.closest("[data-rich]");
		if (!rich || rich !== document.activeElement) return;
		behind.current = stickerBehind(e.currentTarget, e.clientX, e.clientY);
		if (behind.current) e.preventDefault();
	};

	const onPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
		touchPress.current = false;
		if (readOnly || e.button !== 0) return;
		const target = e.target as HTMLElement;
		if (!e.currentTarget.contains(target)) return;
		if (
			target.closest(
				".fo-blk-gutter, button, input, textarea, select, video, audio, iframe, [data-interactive], .fo-floating",
			)
		)
			return;
		// A finger may be starting a scroll: act on the finished tap instead.
		touchPress.current = e.pointerType === "touch";
		if (touchPress.current) return;
		// Presses on text select text; the rest of the surface selects blocks.
		if (textSelection.pointerDown(e.nativeEvent)) return;
		const id = blockIdAtNode(e.currentTarget, target);
		// Also a mouse beside a touch screen, where taps are held back.
		if (
			id &&
			(target.closest("[data-select-on-click]") ||
				target.matches('[data-tap="first"]'))
		) {
			e.preventDefault();
			store.select([id]);
			return;
		}
		if (
			e.shiftKey &&
			id &&
			store.state.activeId &&
			store.state.activeId !== id
		) {
			e.preventDefault();
			store.selectRange(store.state.activeId, id);
			return;
		}
		if (!id) store.clearSelection();
		const from = id ?? blockAt(e.clientX, e.clientY);
		if (!from) return;
		dragSelect.current = {
			pointerId: e.pointerId,
			from,
			insideBlock: id !== null,
			last: null,
			startX: e.clientX,
			startY: e.clientY,
			x: e.clientX,
			y: e.clientY,
		};
	};

	// The margins beside the text, up to the edge of the editor, select blocks too.
	useEffect(() => {
		const element = root.current;
		const frame = element?.closest<HTMLElement>(".folio");
		if (!element || !frame || readOnly) return;
		const onDown = (e: PointerEvent) => {
			const target = e.target;
			if (
				e.button !== 0 ||
				e.pointerType === "touch" ||
				!(target instanceof HTMLElement) ||
				target === element ||
				!target.contains(element)
			)
				return;
			// A press on the scrollbar is none on the page.
			const box = target.getBoundingClientRect();
			if (e.clientX >= box.left + target.clientLeft + target.clientWidth)
				return;
			const from = blockAt(e.clientX, e.clientY);
			if (!from) return;
			const { selection } = store.state;
			if (e.shiftKey && selection?.kind === "blocks") {
				store.selectBlocks(selection.anchor, from);
				return;
			}
			store.clearSelection();
			dragSelect.current = {
				pointerId: e.pointerId,
				from,
				insideBlock: false,
				last: null,
				startX: e.clientX,
				startY: e.clientY,
				x: e.clientX,
				y: e.clientY,
			};
		};
		// Shift + press extends the blocks, not the browser's selection, and
		// leaves the focus with them.
		const onMouseDown = (e: MouseEvent) => {
			if (
				e.shiftKey &&
				e.target instanceof HTMLElement &&
				e.target !== element &&
				e.target.contains(element) &&
				store.state.selection?.kind === "blocks"
			)
				e.preventDefault();
		};
		frame.addEventListener("pointerdown", onDown);
		frame.addEventListener("mousedown", onMouseDown);
		return () => {
			frame.removeEventListener("pointerdown", onDown);
			frame.removeEventListener("mousedown", onMouseDown);
		};
	}, [store, readOnly, blockAt]);

	useEffect(() => {
		const element = root.current;
		const doc = element?.ownerDocument;
		const view = doc?.defaultView;
		if (!element || !doc || !view || readOnly) return;
		const scroller = findEditorScroller(element);
		let frame = 0;
		const update = () => {
			const drag = dragSelect.current;
			if (!drag) return;
			const current = blockAt(drag.x, drag.y);
			if (!current || current === drag.last) return;
			if (!drag.last) {
				if (drag.insideBlock && current === drag.from) return;
				if (Math.hypot(drag.x - drag.startX, drag.y - drag.startY) < 6) return;
				view.getSelection()?.removeAllRanges();
				element.focus({ preventScroll: true });
			}
			drag.last = current;
			store.selectRange(drag.from, current);
		};
		const tick = () => {
			frame = 0;
			const drag = dragSelect.current;
			if (!drag?.last) return;
			if (scrollAtEdge(scroller, drag.y)) update();
			frame = view.requestAnimationFrame(tick);
		};
		const stop = () => {
			dragSelect.current = null;
			if (frame) view.cancelAnimationFrame(frame);
			frame = 0;
		};
		const move = (e: PointerEvent) => {
			const drag = dragSelect.current;
			if (!drag || e.pointerId !== drag.pointerId) return;
			if (!(e.buttons & 1)) return stop();
			drag.x = e.clientX;
			drag.y = e.clientY;
			update();
			if (scroller && drag.last && !frame)
				frame = view.requestAnimationFrame(tick);
		};
		const up = (e: PointerEvent) => {
			if (dragSelect.current?.pointerId === e.pointerId) stop();
		};
		const onScroll = () => {
			if (dragSelect.current?.last) update();
		};
		view.addEventListener("pointermove", move);
		view.addEventListener("pointerup", up);
		view.addEventListener("pointercancel", up);
		view.addEventListener("blur", stop);
		scroller?.addEventListener("scroll", onScroll, { passive: true });
		return () => {
			view.removeEventListener("pointermove", move);
			view.removeEventListener("pointerup", up);
			view.removeEventListener("pointercancel", up);
			view.removeEventListener("blur", stop);
			scroller?.removeEventListener("scroll", onScroll);
			stop();
		};
	}, [store, readOnly, blockAt]);

	/* ----------------------------- drag handle ------------------------------ */

	const onHandleDown = useCallback(
		(e: ReactPointerEvent, id: string) => {
			if (e.button !== 0) return;
			e.preventDefault();
			const container = root.current?.querySelector<HTMLElement>(".fo-blocks");
			if (!container) return;
			const handleRect = (
				e.currentTarget as HTMLElement
			).getBoundingClientRect();
			cancelDrag.current?.();
			const { shiftKey, clientY } = e;
			// A second click closes it.
			const wasOpen = menuOf.current === id;
			cancelDrag.current = startBlockDrag({
				store,
				id,
				event: e,
				container,
				scroller: findEditorScroller(container),
				virtual,
				onPin: (ids) => {
					setDragIds(ids);
					if (!ids.length) cancelDrag.current = undefined;
				},
				onClick: () => {
					const { selection, activeId } = store.state;
					if (shiftKey) {
						const from =
							selection?.kind === "blocks"
								? selection.anchor
								: (selection?.anchor.blockId ?? activeId ?? id);
						setMenu(null);
						store.selectBlocks(from, id);
						return;
					}
					// On selected text, the handle takes every block the text is in.
					const text = store.textRange();
					const at = store.indexOf(id);
					if (text && at >= text.startIndex && at <= text.endIndex)
						textSelection.toBlockSelection();
					else if (!store.isSelected(id)) store.select([id]);
					setMenu(wasOpen ? null : { id, rect: handleRect, at: clientY });
				},
			});
		},
		[store, virtual, textSelection],
	);

	// Where the mouse is, also before several blocks are selected.
	const pointer = useRef<{ y: number; over: Element | null } | null>(null);
	useEffect(() => {
		const element = root.current;
		const view = element?.ownerDocument.defaultView;
		if (!element || !view || readOnly) return;
		const move = (e: PointerEvent) => {
			const over = e.target;
			if (e.pointerType === "touch" || !(over instanceof Element)) return;
			// Not on a menu, a bar or a panel: the handle waits where it is.
			if (element.contains(over) || over.contains(element))
				pointer.current = { y: e.clientY, over };
		};
		view.addEventListener("pointermove", move, true);
		return () => view.removeEventListener("pointermove", move, true);
	}, [readOnly]);

	// biome-ignore lint/correctness/useExhaustiveDependencies: a change of the blocks or of the selection moves what is under the pointer
	useLayoutEffect(() => {
		const element = root.current;
		const list = element?.querySelector<HTMLElement>(".fo-blocks");
		const view = element?.ownerDocument.defaultView;
		if (!many || !element || !list || !view || readOnly) return;
		const follow = () => {
			const at = pointer.current;
			if (!at || list.closest(".fo-dragging-blocks")) return;
			// Beside the text: under the pointer may be the handle itself.
			let id = blockAt(list.getBoundingClientRect().right - 4, at.y);
			if (!id) return;
			const outside = !store.isSelected(id);
			if (outside) {
				// Another block has its own handle.
				if (at.over?.closest(".fo-blk:not(.selected)"))
					return stopFollowing(list);
				const ids = store.selectedIds();
				const above = store.indexOf(id) < store.indexOf(ids[0]);
				id = above ? ids[0] : ids[ids.length - 1];
			}
			const block = list.querySelector<HTMLElement>(
				`.fo-blk[data-block-id="${CSS.escape(id)}"]`,
			);
			if (block) followPointer(block, at.y, outside);
		};
		const again = () => {
			if (!menuOf.current) follow();
		};
		follow();
		const scroller = findEditorScroller(element) ?? view;
		view.addEventListener("pointermove", again);
		scroller.addEventListener("scroll", again, { passive: true });
		return () => {
			view.removeEventListener("pointermove", again);
			scroller.removeEventListener("scroll", again);
			stopFollowing(list);
		};
	}, [many, selection, blocks, readOnly, blockAt, store]);

	/* -------------------------- selection keyboard -------------------------- */

	const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
		const target = e.target;
		if (
			readOnly ||
			e.defaultPrevented ||
			e.nativeEvent.isComposing ||
			e.keyCode === 229 ||
			composing.current ||
			!(target instanceof HTMLElement) ||
			!e.currentTarget.contains(target)
		)
			return;
		const mod = e.metaKey || e.ctrlKey;
		const key = e.key.toLowerCase();
		const inSourceLike = target.closest(
			".fo-caption, .fo-image-url, .fo-attachment-name",
		);
		if (mod && key === "z" && !inSourceLike) {
			e.preventDefault();
			if (e.shiftKey) store.redo();
			else store.undo();
			return;
		}
		if (mod && key === "y" && !inSourceLike) {
			e.preventDefault();
			store.redo();
			return;
		}
		const plain = !e.altKey && !e.shiftKey;
		const page = plain && !mod && (e.key === "PageUp" || e.key === "PageDown");
		const boundary = plain && mod && (e.key === "Home" || e.key === "End");
		const upwards = e.key === "PageUp" || e.key === "Home";
		const scroller =
			virtual && (boundary || page)
				? findEditorScroller(e.currentTarget)
				: null;
		if (scroller && target.matches(".fo-tb .fo-rich[contenteditable=true]")) {
			const id = blockIdAtNode(e.currentTarget, target);
			const list = e.currentTarget.querySelector<HTMLElement>(".fo-blocks");
			if (!id || !list) return;
			const tree = store.blockTree;
			const caret = page ? caretRect(target) : null;
			const step = upwards ? -scroller.clientHeight : scroller.clientHeight;
			const probe =
				(caret?.top ?? target.getBoundingClientRect().top) -
				list.getBoundingClientRect().top;
			const index = page
				? tree.indexAtOffset(probe + step)
				: upwards
					? 0
					: tree.size - 1;
			if (index < 0) return;
			const next = tree.idAt(index);
			// Let native page keys move within an editor that spans a whole viewport.
			if (page && next === id) return;
			e.preventDefault();
			if (page) scroller.scrollBy({ top: step, behavior: "instant" });
			store.focus(
				next,
				caret
					? { x: caret.left, edge: upwards ? "bottom" : "top" }
					: upwards
						? "start"
						: "end",
			);
			if (boundary) store.scrollToBlock(next, upwards ? "start" : "end");
			return;
		}
		if (e.target !== root.current) return;
		const range = store.blockRange();
		if (!range) return;
		const mark = markOfKey(e);
		if (mark) {
			e.preventDefault();
			toggleSelectionMark(store, mark);
			return;
		}
		const blocksNow = store.state.blocks;
		const first = range.start;
		const last = range.end;
		if (scroller) {
			const tree = store.blockTree;
			const edge = upwards ? first : last;
			if (edge < 0) return;
			const delta = upwards ? -scroller.clientHeight : scroller.clientHeight;
			const index = page
				? tree.indexAtOffset(tree.offsetOf(edge) + delta)
				: upwards
					? 0
					: tree.size - 1;
			const id = tree.idAt(index);
			e.preventDefault();
			if (page) scroller.scrollBy({ top: delta, behavior: "instant" });
			store.scrollToBlock(id, page ? "auto" : upwards ? "start" : "end");
			store.select([id]);
		} else if (e.key === "Escape") {
			e.preventDefault();
			store.clearSelection();
		} else if (e.key === "Backspace" || e.key === "Delete") {
			e.preventDefault();
			deleteSelectedBlocks(store);
		} else if (e.key === "Enter") {
			e.preventDefault();
			const target = blocksNow[last];
			store.clearSelection();
			if (target && hasContent(target)) store.focus(target.id, "end");
			else if (target) {
				const fresh = createBlock("paragraph");
				store.insertAfter(target.id, [fresh], {
					focus: { blockId: fresh.id, position: "start" },
				});
			}
		} else if (
			e.altKey &&
			e.shiftKey &&
			(e.key === "ArrowUp" || e.key === "ArrowDown")
		) {
			e.preventDefault();
			moveBy(store, store.selectedIds(), e.key === "ArrowUp" ? -1 : 1);
		} else if (e.key === "ArrowUp" || e.key === "ArrowDown") {
			e.preventDefault();
			const up = e.key === "ArrowUp";
			let at = up ? first - 1 : last + 1;
			while (store.isHidden(blocksNow[at]?.id)) at += up ? -1 : 1;
			const next = blocksNow[at];
			if (next) {
				// Shift grows the range on the side it moves to.
				if (e.shiftKey)
					store.selectBlocks(blocksNow[up ? last : first].id, next.id);
				else store.select([next.id]);
				store.scrollToBlock(next.id);
			}
		} else if (mod && key === "a") {
			e.preventDefault();
			store.selectAllBlocks();
		} else if (mod && key === "d") {
			e.preventDefault();
			duplicateBlocks(store, store.selectedIds());
		} else if (e.key === "Tab") {
			e.preventDefault();
			indent(store, blocksNow[first].id, e.shiftKey ? -1 : 1);
		}
	};

	// Clipboard in block-selection mode. Listen on the document: with no text
	// selection, browsers don't reliably target the focused list element.
	useEffect(() => {
		const owns = () => {
			const active = document.activeElement;
			return (
				store.state.selection?.kind === "blocks" &&
				(active === root.current || active === document.body)
			);
		};
		const onCopy = (e: ClipboardEvent) => {
			if (!owns() || !e.clipboardData) return;
			e.preventDefault();
			writeBlocksToClipboard(store, selectedBlocks(store), e.clipboardData);
		};
		const onCut = (e: ClipboardEvent) => {
			if (!owns() || !e.clipboardData || readOnly) return;
			e.preventDefault();
			writeBlocksToClipboard(store, selectedBlocks(store), e.clipboardData);
			deleteSelectedBlocks(store);
		};
		const onPaste = (e: ClipboardEvent) => {
			// A block that took the paste may have selected what it inserted.
			if (e.defaultPrevented) return;
			if (!owns() || !e.clipboardData || readOnly) return;
			e.preventDefault();
			const payload = paste(readClipboard(e.clipboardData, store.readPasted));
			const range = store.blockRange();
			if (!payload || !range) return;
			const files = uploads.prepare(
				payload.kind === "files" ? payload.files : [],
			);
			const index = range.start;
			const all = store.state.blocks;
			const remaining = all
				.slice(0, range.start)
				.concat(all.slice(range.end + 1));
			const insert =
				payload.kind === "blocks"
					? payload.blocks.map((b) => ({ ...b, id: newId() }))
					: payload.kind === "text"
						? [createBlock("paragraph", {}, [{ text: payload.text }])]
						: files.blocks;
			if (!insert.length) return;
			const next = [
				...remaining.slice(0, index),
				...insert,
				...remaining.slice(index),
			];
			store.commit(next, {
				focus: { blockId: insert[insert.length - 1].id, position: "end" },
			});
			store.clearSelection();
			files.start();
		};
		document.addEventListener("copy", onCopy);
		document.addEventListener("cut", onCut);
		document.addEventListener("paste", onPaste);
		return () => {
			document.removeEventListener("copy", onCopy);
			document.removeEventListener("cut", onCut);
			document.removeEventListener("paste", onPaste);
		};
	}, [store, uploads, readOnly, paste]);

	const onDrop = (e: React.DragEvent<HTMLDivElement>) => {
		if (e.defaultPrevented) return;
		const dropped = Array.from(e.dataTransfer.files);
		// The editor frame imports Markdown files.
		if (readOnly || (options.dropImport && dropped.some(isMarkdownFile)))
			return;
		const files = uploads.accepted(dropped);
		if (!files.length) return;
		e.preventDefault();
		uploads.insertAfter(blockAt(e.clientX, e.clientY), files);
	};

	const onClick = (e: React.MouseEvent<HTMLDivElement>) => {
		if (behind.current) {
			touchPress.current = false;
			store.select([behind.current]);
			behind.current = null;
			return;
		}
		if (touchPress.current && e.target instanceof Element) {
			touchPress.current = false;
			const id = blockIdAtNode(e.currentTarget, e.target);
			const custom = e.target.closest("[data-tap]");
			// The block is selected already, or the tap is for a part of it.
			if (
				custom &&
				((store.selectedIds().length === 1 && store.selectedIds()[0] === id) ||
					e.target.closest(
						"a, label, summary, [data-live], [contenteditable]:not([contenteditable=false])",
					))
			)
				return;
			if (id && (custom || e.target.closest("[data-select-on-click]"))) {
				(document.activeElement as HTMLElement | null)?.blur();
				store.select([id]);
				return;
			}
			store.clearSelection();
		}
		if (readOnly || e.target !== e.currentTarget) return;
		const blocksEl = root.current?.querySelector(".fo-blocks");
		const bottom = blocksEl?.getBoundingClientRect().bottom ?? 0;
		if (e.clientY > bottom) focusEnd(store);
	};

	const review = useReview();
	const reviewed = review?.view.groups.length ? review.view : null;

	/** A proposed change, drawn at a block. */
	const reviewRow = (
		item: ReviewItem,
		at: string,
		place: RowPlace,
		ordinal: number,
		rows?: ReviewRows,
		coming?: string,
		held?: Held,
	) => {
		if (!review) return null;
		const { Row } = review.layer;
		const { view } = review;
		return (
			<Row
				key={`review:${place}:${item.key}`}
				item={item}
				at={at}
				place={place}
				ordinal={ordinal}
				current={item.group === view.current}
				leaves={rows?.leaves}
				linked={Boolean(rows?.leaves && rows.leaves.group === view.current)}
				coming={coming}
				held={held}
				go={view.go}
			/>
		);
	};

	/** What is at a block once the changes are accepted. */
	const outcomeOf = (
		index: number,
		rows: ReviewRows,
		outcome: ReviewOutcome,
	): ReactNode[] => {
		if (!review) return [];
		const { AfterRow, ApartRow } = review.layer;
		const block = blocks[index];
		const row = (item: ReviewItem, shown: Block | undefined) =>
			shown ? (
				<AfterRow
					key={`review:after:${item.key}`}
					item={item}
					block={shown}
					at={block.id}
					ordinal={outcome.ordinals.get(shown.id) ?? 0}
				/>
			) : null;
		const arrives = (item: ReviewItem) =>
			outcome.taken.has(item.group) && item.change.after
				? row(item, outcome.blocks.get(item.change.after.id))
				: null;
		const stays = outcome.blocks.get(block.id);
		const left = rows.leaves && outcome.taken.has(rows.leaves.group);
		// What is not in it is not left out in silence.
		const apart = (start: boolean) =>
			outcome.left
				.filter(
					({ at, before, item }) =>
						at === block.id && before === start && !item.choices,
				)
				.map(({ item }) => (
					<ApartRow
						key={`review:apart:${item.key}`}
						item={item}
						at={block.id}
					/>
				));
		const choice = outcome.left.find(
			({ at, item }) => at === block.id && item.choices,
		);
		return [
			...apart(true),
			...rows.before.map(arrives),
			left
				? null
				: stays === block || !rows.own
					? blockView(index, choice ? "modified" : rows.own?.kind)
					: row(rows.own, stays),
			// About this block: right below it.
			choice && (
				<ApartRow
					key={`review:apart:${choice.item.key}`}
					item={choice.item}
					at={block.id}
				/>
			),
			...rows.after.map(arrives),
			...apart(false),
		];
	};

	/**
	 * A block, among the changes proposed next to it. All of them lie side by
	 * side, each with a key: one that comes or goes leaves the block, and the
	 * caret in it, alone.
	 */
	const renderBlock = (index: number): ReactNode[] => {
		const block = blocks[index];
		const rows = reviewed?.rows.get(block.id);
		const landed = review?.view.landed.has(block.id);
		const coming = reviewed?.coming.get(block.id);
		/** A gap that is about to be filled. */
		const slot = (how: "before" | "after") => {
			if (!review || !reviewed?.open || !coming?.split(" ").includes(how))
				return [];
			const { Slot } = review.layer;
			const found = reviewed.gaps.get(`${block.id} ${how}`) ?? [];
			const slots: ReactNode[] = [];
			for (let i = 0; i < found.length; i++) {
				// What is new and stays together takes one place.
				const from = i;
				while (!found[i].move && found[i + 1] && !found[i + 1].move) i++;
				const gap = found[i];
				slots.push(
					<Slot
						key={`slot:${gap.key}`}
						gap={gap}
						count={i - from + 1}
						at={block.id}
						how={how}
					/>,
				);
			}
			return slots;
		};
		const later = reviewed?.later.get(block.id);
		if (!reviewed || !rows)
			return [
				...slot("before"),
				blockView(index, landed ? "landed" : later, coming),
				...slot("after"),
			];
		if (reviewed.outcome) return outcomeOf(index, rows, reviewed.outcome);
		if (!reviewed.open || reviewed.look === "before")
			return [
				blockView(
					index,
					rows.own?.kind ??
						(rows.leaves ? "moved" : undefined) ??
						(rows.before.length ? "before" : "after") +
							([...rows.before, ...rows.after].every(({ move }) => move)
								? " move"
								: ""),
					coming,
				),
			];
		const ordinal = ordinals.get(blocks, index);
		// Not under the caret: a block that is being written stays one.
		const own = activeId === block.id ? undefined : (rows.own ?? rows.leaves);
		/** But all around it stays, when what one writes is the change. */
		const writes =
			activeId === block.id && rows.own?.set.id === OWN ? rows.own : undefined;
		/** What is right below is about this block: one frame around both. */
		const clash =
			rows.after[0]?.fit.state === "conflict" ? rows.after[0] : undefined;
		const held =
			clash && (clash.group === reviewed.current ? "current" : "also");
		let number = block.type === "numbered" ? ordinal : 0;
		const between = (item: ReviewItem) => {
			const { before, after } = item.change;
			number =
				(after ?? before)?.type === "numbered"
					? ((after && reviewed.numbers.get(after.id)) ?? number + 1)
					: 0;
			return reviewRow(
				item,
				block.id,
				"between",
				number,
				undefined,
				undefined,
				item === clash ? "below" : undefined,
			);
		};
		return [
			...slot("before"),
			...rows.before.map(between),
			own
				? reviewRow(
						own,
						block.id,
						rows.own ? "own" : "leaves",
						// It becomes an item of a list: there is no number yet.
						block.type === "numbered"
							? ordinal
							: (reviewed.numbers.get(block.id) ?? ordinal),
						rows,
						coming,
						held,
					)
				: blockView(
						index,
						writes
							? undefined
							: landed
								? "landed"
								: (rows.own?.kind ?? (rows.leaves ? "moved" : later)),
						coming,
						held,
						writes && {
							item: writes,
							current: writes.group === reviewed.current,
							whole: reviewed.entered === block.id,
						},
					),
			...rows.after.map(between),
			...slot("after"),
		];
	};
	const blockView = (
		index: number,
		mark?: string,
		coming?: string,
		held?: Held,
		writes?: WritingProps,
	) => {
		const block = blocks[index];
		const layer = writes && review?.layer;
		return (
			<BlockView
				key={block.id}
				block={block}
				index={index}
				ordinal={
					reviewed?.outcome?.ordinals.get(block.id) ??
					ordinals.get(blocks, index)
				}
				readOnly={readOnly}
				sourceCursor={props.sourceCursor === block.id}
				live
				mark={mark}
				coming={coming}
				held={held}
				writing={layer && (writes.whole ? "whole" : "only")}
				over={layer && <layer.Over {...writes} />}
				under={layer && <layer.Under {...writes} />}
				onHandleDown={onHandleDown}
			/>
		);
	};
	const pinnedKeys = virtual
		? [
				activeId,
				focused,
				composingId,
				...endpoints,
				// Both ends of the editor-managed selection stay mounted.
				...(selection?.kind === "text"
					? [selection.anchor.blockId, selection.focus.blockId]
					: selection
						? [selection.anchor, selection.focus]
						: []),
				menu?.id,
				slashId,
				panelId,
				...dragIds,
				...floatsAtEnds(blocks.length, (i) => floats(blocks[i])).map(
					(i) => blocks[i].id,
				),
			].filter((id): id is string => Boolean(id))
		: undefined;
	const heightIndex = store.blockTree;
	/** Nothing is written yet, whatever lies over the empty page. */
	const isSingle =
		blocks.length -
			floatsAtEnds(blocks.length, (i) => floats(blocks[i])).length ===
		1;

	return (
		// biome-ignore lint/a11y/noStaticElementInteractions: editor surface
		<div
			ref={root}
			className="fo-block-list"
			data-text-selection={selection?.kind === "text" ? "" : undefined}
			data-many={many ? "" : undefined}
			tabIndex={-1}
			onKeyDown={onKeyDown}
			onPointerDown={onPointerDown}
			onMouseDown={onMouseDown}
			onDragOver={(e) =>
				e.dataTransfer.types.includes("Files") && e.preventDefault()
			}
			onDrop={onDrop}
			onClick={onClick}
		>
			{virtual && runtime ? (
				<runtime.VirtualList
					ref={virtualList}
					className={`fo-blocks fo-blocks-virtual${isSingle ? " fo-blocks-single" : ""}`}
					count={blocks.length}
					heightIndex={heightIndex}
					getKey={(index) => heightIndex.idAt(index)}
					indexOfKey={(key) =>
						typeof key === "string" ? heightIndex.indexOf(key) : -1
					}
					renderItem={renderBlock}
					pinnedKeys={pinnedKeys}
					overscan={options.virtualize.overscan}
					onMeasure={onMeasure}
					scrollTarget={findEditorScroller}
				/>
			) : waits ? (
				<div className="fo-blocks" data-loading="">
					<LoadNotice
						part="longDoc"
						kind="inline"
						failed={virtualFailed}
						onRetry={retryVirtual}
					/>
				</div>
			) : (
				<div className="fo-blocks" data-single={isSingle ? "" : undefined}>
					{blocks.flatMap((_, index) => renderBlock(index))}
				</div>
			)}
			<div ref={overlay} className="fo-selection-overlay" aria-hidden="true" />
			{reviewed?.open && reviewed.look === "diff" && review ? (
				<review.layer.MoveLine view={reviewed} />
			) : null}
			<BesideText
				review={reviewed?.open && reviewed.look === "diff" ? review : null}
			/>
			<AnnotationMarks />
			{readOnly ? null : (
				<TouchSelection root={root} blockAt={blockAt} text={textSelection} />
			)}
			{menu ? (
				<BlockMenu
					id={menu.id}
					rect={menu.rect}
					at={menu.at}
					onClose={() => setMenu(null)}
				/>
			) : null}
		</div>
	);
}
