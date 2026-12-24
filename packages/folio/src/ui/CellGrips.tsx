import {
	type PointerEvent as ReactPointerEvent,
	type RefObject,
	useCallback,
	useEffect,
	useLayoutEffect,
	useRef,
	useState,
} from "react";
import type { CellBox } from "../model/table";
import { SCROLLER_SELECTOR, scrollAtEdge } from "./virtual/blockGeometry";

type Pos = [row: number, col: number];
interface Drag {
	/** The corner that stays. */
	anchor: Pos;
	/** From the finger to the cell it means: the dot is on the corner. */
	dx: number;
	dy: number;
	x: number;
	y: number;
	/** Held still where it began, nothing scrolls. */
	moved: boolean;
}

/** Into the cell from its corner. */
const INSET = 6;
const SLOP = 8;
/** This near to the side of a wide table a finger scrolls it. */
const EDGE = 28;

/**
 * Two dots on the corners of the cells that are chosen, to choose more with a
 * finger: a drag that starts in a cell scrolls the page or the table. The focus
 * and the phone's keyboard stay as they are.
 */
export function CellGrips({
	wrap,
	box,
	several,
	cornerOf,
	onDrag,
	onEnd,
}: {
	wrap: RefObject<HTMLDivElement | null>;
	box: CellBox;
	/** More than one cell: only then there is something at the first corner. */
	several: boolean;
	/** The cell that shows at a place. */
	cornerOf(row: number, col: number): Pos;
	onDrag(anchor: Pos, to: Pos): void;
	onEnd(): void;
}) {
	const start = useRef<HTMLDivElement>(null);
	const end = useRef<HTMLDivElement>(null);
	const drag = useRef<Drag | null>(null);
	const frame = useRef(0);
	const [gripping, setGripping] = useState(false);

	const place = useCallback(() => {
		const root = wrap.current;
		const view = root
			?.querySelector(".fo-table-scroll")
			?.getBoundingClientRect();
		if (!root || !view) return;
		const origin = root.getBoundingClientRect();
		const corners = [
			[start.current, box.r0, box.c0],
			[end.current, box.r1, box.c1],
		] as const;
		for (const [grip, row, col] of corners) {
			if (!grip) continue;
			const [r, c] = cornerOf(row, col);
			const cell = root
				.querySelector(`[data-cell="${r}:${c}"]`)
				?.getBoundingClientRect();
			const last = grip === end.current;
			const x = cell && (last ? cell.right : cell.left);
			// Out of sight in a wide table.
			grip.hidden = !x || x < view.left - 2 || x > view.right + 2;
			if (!cell || !x) continue;
			grip.style.left = `${x - origin.left}px`;
			grip.style.top = `${(last ? cell.bottom : cell.top) - origin.top}px`;
		}
	}, [wrap, box, cornerOf]);
	// After every render of the table: its cells may have moved.
	useLayoutEffect(place);
	useEffect(() => {
		const scroll = wrap.current?.querySelector(".fo-table-scroll");
		const table = scroll?.firstElementChild;
		if (!scroll || !table) return;
		const observer = new ResizeObserver(place);
		observer.observe(scroll);
		observer.observe(table);
		scroll.addEventListener("scroll", place, { passive: true });
		return () => {
			observer.disconnect();
			scroll.removeEventListener("scroll", place);
		};
	}, [wrap, place]);

	/** The cell at a point, or the nearest one of the table. */
	const cellAt = (x: number, y: number): Pos | null => {
		const table = wrap.current?.querySelector("table");
		if (!table) return null;
		const all = table.getBoundingClientRect();
		const px = Math.max(all.left + 2, Math.min(all.right - 2, x));
		const py = Math.max(all.top + 2, Math.min(all.bottom - 2, y));
		for (const cell of table.querySelectorAll<HTMLElement>("[data-cell]")) {
			const at = cell.getBoundingClientRect();
			if (px < at.left || px > at.right || py < at.top || py > at.bottom)
				continue;
			const [row, col] = (cell.dataset.cell ?? "").split(":").map(Number);
			return [row, col];
		}
		return null;
	};

	// The loop outlives the render it began in.
	const update = useRef(() => {});
	update.current = () => {
		const now = drag.current;
		const to = now && cellAt(now.x - now.dx, now.y - now.dy);
		if (now && to) onDrag(now.anchor, to);
	};
	const follow = () => {
		const scroll = wrap.current?.querySelector(".fo-table-scroll");
		const page = wrap.current?.closest<HTMLElement>(SCROLLER_SELECTOR) ?? null;
		const tick = () => {
			const now = drag.current;
			if (!now) return;
			if (now.moved) {
				if (scroll) {
					const view = scroll.getBoundingClientRect();
					const over =
						now.x < view.left + EDGE
							? now.x - view.left - EDGE
							: Math.max(0, now.x - view.right + EDGE);
					if (over)
						scroll.scrollLeft +=
							Math.ceil(Math.abs(over) / 4) * Math.sign(over);
				}
				scrollAtEdge(page, now.y - now.dy);
				update.current();
			}
			frame.current = requestAnimationFrame(tick);
		};
		frame.current = requestAnimationFrame(tick);
	};
	const stop = () => {
		cancelAnimationFrame(frame.current);
		if (!drag.current) return;
		if (drag.current.moved) update.current();
		drag.current = null;
		setGripping(false);
		onEnd();
	};
	useEffect(() => () => cancelAnimationFrame(frame.current), []);

	const onGrip = (e: ReactPointerEvent<HTMLDivElement>, first: boolean) => {
		if (e.button !== 0 || !e.isPrimary) return;
		// The caret, and the keyboard with it, stays in its cell.
		e.preventDefault();
		const dot = e.currentTarget.getBoundingClientRect();
		const inset = first ? -INSET : INSET;
		drag.current = {
			anchor: first ? [box.r1, box.c1] : [box.r0, box.c0],
			dx: e.clientX - (dot.left + dot.right) / 2 + inset,
			dy: e.clientY - (dot.top + dot.bottom) / 2 + inset,
			x: e.clientX,
			y: e.clientY,
			moved: false,
		};
		e.currentTarget.setPointerCapture(e.pointerId);
		setGripping(true);
		follow();
	};
	const grip = (first: boolean) => (
		<div
			ref={first ? start : end}
			className={`fo-range-grip ${first ? "start" : "end"}`}
			aria-hidden="true"
			onMouseDown={(e) => {
				e.preventDefault();
				e.stopPropagation();
			}}
			onPointerDown={(e) => onGrip(e, first)}
			onPointerMove={(e) => {
				const now = drag.current;
				if (!now) return;
				if (Math.hypot(e.clientX - now.x, e.clientY - now.y) > SLOP)
					now.moved = true;
				if (!now.moved) return;
				now.x = e.clientX;
				now.y = e.clientY;
			}}
			onPointerUp={stop}
			onPointerCancel={stop}
		/>
	);
	return (
		<>
			{several || gripping ? grip(true) : null}
			{grip(false)}
		</>
	);
}
