/**
 * Selecting across blocks with a finger.
 *
 * Every block is an editable of its own, and the phone's selection handles
 * stop at the edge of the one they are in. When a handle is dragged past that
 * edge, the drag goes on here, from the letter where the selection began to
 * the letter under the finger. A selection across blocks, of text or of whole
 * blocks, gets two grips of the editor's own to change it.
 */

import {
	type PointerEvent as ReactPointerEvent,
	type RefObject,
	useCallback,
	useEffect,
	useLayoutEffect,
	useRef,
	useState,
} from "react";
import { getOffsets } from "../dom/selection";
import type { TextPoint } from "../store/selection";
import { useEditor, useRuntime } from "./context";
import type { TextSelectionController } from "./selection/controller";
import { TEXT_RICH } from "./selection/paint";
import {
	blockIdAtNode,
	SCROLLER_SELECTOR,
	scrollAtEdge,
} from "./virtual/blockGeometry";

/** How far from the end of the selected text its handle can be grabbed. */
const HANDLE_REACH = 36;
/** A finger wavers: leave the first block by this much before going on here. */
const EDGE_SLOP = 6;
/** From a line of text to the middle of its grip's dot. */
const DOT_GAP = 5;

interface Props {
	root: RefObject<HTMLDivElement | null>;
	/** The block at a point of the viewport, or the nearest one. */
	blockAt(x: number, y: number): string | null;
	text: TextSelectionController;
}

type Drag = {
	/** From the finger to the line it is dragging. */
	dy: number;
	x: number;
	y: number;
} & (
	| {
			/** A handle of the phone's, in the selected text of one block. */
			kind: "handle";
			rich: HTMLElement;
			blockId: string;
			/** The end that stays; null until it is known which one is dragged. */
			anchor: number | null;
			armed: boolean;
			/** The finger has left the block: the selection is ours. */
			out: boolean;
	  }
	/** A grip of a text selection. */
	| { kind: "text"; anchor: TextPoint }
	/** A grip of a block selection. */
	| { kind: "blocks"; anchor: string }
);

/** The selected text of one block, as text offsets. */
function selectedText(rich: HTMLElement) {
	const offsets = getOffsets(rich);
	return offsets && offsets.start !== offsets.end ? offsets : null;
}

export function TouchSelection({ root, blockAt, text }: Props) {
	const { store } = useRuntime();
	const kind = useEditor((s) => s.selection?.kind);
	/**
	 * A sticker's or an image's own handles are where the grips would be, and
	 * who pulls a corner of a picture wants it larger, not more of the text.
	 */
	const resizable = useEditor(({ selection, blocks }) => {
		if (selection?.kind !== "blocks" || selection.anchor !== selection.focus)
			return false;
		const block = blocks[store.indexOf(selection.anchor)];
		return (
			block?.type === "sticker" ||
			(block?.type === "image" && Boolean(block.props.src))
		);
	});
	/** Grips in use stay, also while the selection fits in one block. */
	const [gripping, setGripping] = useState(false);
	const start = useRef<HTMLDivElement>(null);
	const end = useRef<HTMLDivElement>(null);
	const drag = useRef<Drag | null>(null);
	const frame = useRef(0);

	/* ------------------------------ dragging ----------------------------- */

	const update = useCallback(() => {
		const now = drag.current;
		if (!now) return;
		const y = now.y - now.dy;
		if (now.kind === "blocks") {
			const to = blockAt(now.x, y);
			if (to) store.selectBlocks(now.anchor, to);
			return;
		}
		if (now.kind === "text") {
			const hit = text.hold(now.anchor, now.x, y);
			if (hit?.blockId === now.anchor.blockId)
				text.selectNative(now.anchor, hit.offset);
			return;
		}
		const box = now.rich.getBoundingClientRect();
		if (y > box.top - EDGE_SLOP && y < box.bottom + EDGE_SLOP) {
			// Back in the text: the phone's own selection again.
			if (now.out) store.clearSelection();
			now.out = false;
			setGripping(false);
			return;
		}
		if (now.anchor === null) {
			const offsets = selectedText(now.rich);
			if (!offsets) return;
			now.anchor = y < box.top ? offsets.end : offsets.start;
		}
		now.out = true;
		setGripping(true);
		text.hold({ blockId: now.blockId, offset: now.anchor }, now.x, y);
	}, [store, blockAt, text]);

	/** Scroll while the finger rests near the top or bottom edge. */
	const follow = useCallback(() => {
		if (frame.current) return;
		const scroller =
			root.current?.closest<HTMLElement>(SCROLLER_SELECTOR) ?? null;
		const tick = () => {
			frame.current = 0;
			const now = drag.current;
			if (!now || !store.state.selection) return;
			if (scrollAtEdge(scroller, now.y - now.dy)) update();
			frame.current = requestAnimationFrame(tick);
		};
		frame.current = requestAnimationFrame(tick);
	}, [root, store, update]);

	const stop = useCallback(() => {
		const was = drag.current;
		drag.current = null;
		cancelAnimationFrame(frame.current);
		frame.current = 0;
		setGripping(false);
		if (was && was.kind !== "blocks") text.release();
	}, [text]);

	/* ------------------------- the phone's handles ------------------------ */

	useEffect(() => {
		const element = root.current;
		if (!element) return;
		const handle = () =>
			drag.current?.kind === "handle" ? drag.current : null;
		// The browser took the touch, to scroll or for a second finger.
		const onCancel = () => {
			const now = handle();
			if (!now) return;
			if (now.out) store.clearSelection();
			stop();
		};
		const onStart = (e: TouchEvent) => {
			// A grip's drag has begun already, with its pointerdown.
			if (drag.current && drag.current.kind !== "handle") return;
			onCancel();
			const rich = document.activeElement;
			if (
				e.touches.length !== 1 ||
				store.state.selection ||
				!(rich instanceof HTMLElement) ||
				!element.contains(rich) ||
				!rich.matches(TEXT_RICH)
			)
				return;
			const blockId = blockIdAtNode(element, rich);
			if (!blockId) return;
			const { clientX: x, clientY: y } = e.touches[0];
			const now: Drag = {
				kind: "handle",
				rich,
				blockId,
				anchor: null,
				armed: false,
				out: false,
				dy: 0,
				x,
				y,
			};
			const offsets = selectedText(rich);
			let nearest = HANDLE_REACH;
			for (const [at, stays] of offsets
				? [
						[offsets.start, offsets.end],
						[offsets.end, offsets.start],
					]
				: []) {
				const box = text.rectOf({ blockId, offset: at });
				if (!box) continue;
				const away = Math.max(
					Math.abs(x - box.left),
					box.top - y,
					y - box.bottom,
				);
				if (away > nearest) continue;
				nearest = away;
				now.armed = true;
				now.anchor = stays;
				now.dy = y - (box.top + box.bottom) / 2;
			}
			drag.current = now;
		};
		const onMove = (e: TouchEvent) => {
			const now = handle();
			if (!now) return;
			if (e.touches.length !== 1) return onCancel();
			now.x = e.touches[0].clientX;
			now.y = e.touches[0].clientY;
			if (!now.armed) return;
			update();
			if (now.out) follow();
		};
		// A press that grows the selection as it moves is a drag of its end too.
		const onSelection = () => {
			const now = handle();
			if (now && !now.armed && selectedText(now.rich)) now.armed = true;
		};
		const onEnd = (e: TouchEvent) => {
			const now = handle();
			if (!now) return;
			// No click after it: that would clear the selection.
			if (now.out && e.cancelable) e.preventDefault();
			stop();
		};
		const passive = { passive: true };
		element.addEventListener("touchstart", onStart, passive);
		element.addEventListener("touchmove", onMove, passive);
		element.addEventListener("touchend", onEnd);
		element.addEventListener("touchcancel", onCancel);
		document.addEventListener("selectionchange", onSelection);
		return () => {
			stop();
			element.removeEventListener("touchstart", onStart);
			element.removeEventListener("touchmove", onMove);
			element.removeEventListener("touchend", onEnd);
			element.removeEventListener("touchcancel", onCancel);
			document.removeEventListener("selectionchange", onSelection);
		};
	}, [root, store, text, update, follow, stop]);

	/* ------------------------------- grips ------------------------------- */

	const place = useCallback(() => {
		const element = root.current;
		const origin = start.current?.offsetParent?.getBoundingClientRect();
		if (!element || !origin) return;
		const range = store.textRange();
		const bounds = store.blockRange();
		const { blocks } = store.state;
		const ends = [
			[start.current, range?.start, bounds?.start],
			[end.current, range?.end, bounds?.end],
		] as const;
		for (const [grip, point, index] of ends) {
			if (!grip) continue;
			const box = point
				? text.rectOf(point)
				: index === undefined
					? null
					: text.rectOf({ blockId: blocks[index].id, offset: 0 }, true);
			grip.hidden = !box;
			if (!box) continue;
			const last = grip === end.current;
			grip.toggleAttribute("data-text", Boolean(point));
			const gap = point ? DOT_GAP : 0;
			grip.style.setProperty("--line", `${box.height}px`);
			grip.style.left = `${(last ? box.right : box.left) - origin.left}px`;
			grip.style.top = `${(last ? box.bottom + gap : box.top - gap) - origin.top}px`;
		}
	}, [root, store, text]);

	const shown = (kind !== undefined && !resizable) || gripping;
	// After every render of the block list: what is selected may have moved.
	useLayoutEffect(place);
	useEffect(() => {
		const element = root.current;
		if (!shown || !element) return;
		const observer = new ResizeObserver(place);
		observer.observe(element);
		return () => observer.disconnect();
	}, [shown, root, place]);

	if (!shown) return null;

	const onGrip = (e: ReactPointerEvent<HTMLDivElement>, first: boolean) => {
		if (e.button !== 0) return;
		const range = store.textRange();
		const bounds = store.blockRange();
		const box = e.currentTarget.getBoundingClientRect();
		const at = {
			x: e.clientX,
			y: e.clientY,
			dy: e.clientY - (box.top + box.bottom) / 2,
		};
		if (range) {
			const line = Number.parseFloat(
				e.currentTarget.style.getPropertyValue("--line"),
			);
			// Aim at the middle of the line the dot hangs off.
			const off = DOT_GAP + (line || 0) / 2;
			drag.current = {
				...at,
				dy: at.dy + (first ? -off : off),
				kind: "text",
				anchor: first ? range.end : range.start,
			};
		} else if (bounds) {
			drag.current = {
				...at,
				// Aim inside the block the grip is on, not at its edge.
				dy: at.dy + (first ? -EDGE_SLOP : EDGE_SLOP),
				kind: "blocks",
				anchor: store.state.blocks[first ? bounds.end : bounds.start].id,
			};
		} else return;
		e.preventDefault();
		e.currentTarget.setPointerCapture(e.pointerId);
		setGripping(true);
	};
	const grip = (first: boolean) => (
		<div
			ref={first ? start : end}
			className={`fo-range-grip ${first ? "start" : "end"}`}
			data-interactive=""
			aria-hidden="true"
			// The letter under it has to be found while it is dragged.
			style={gripping ? { pointerEvents: "none" } : undefined}
			onMouseDown={(e) => e.preventDefault()}
			onPointerDown={(e) => onGrip(e, first)}
			onPointerMove={(e) => {
				const now = drag.current;
				if (!now || now.kind === "handle") return;
				now.x = e.clientX;
				now.y = e.clientY;
				update();
				follow();
			}}
			onPointerUp={stop}
			onPointerCancel={stop}
		/>
	);
	return (
		<>
			{grip(true)}
			{grip(false)}
		</>
	);
}
