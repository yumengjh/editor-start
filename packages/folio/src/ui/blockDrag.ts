import { flushSync } from "react-dom";
import { dragGroup, moveGroup } from "../store/commands";
import type { EditorStore } from "../store/store";

const THRESHOLD = 4;
const EDGE = 48;

/**
 * Drag blocks by their handle, sortable-list style: the dragged group (with
 * its child blocks) follows the pointer and the other blocks slide out of the
 * way. On drop the group settles into its slot.
 *
 * Calls `onClick` instead when the pointer barely moved.
 */
export function startBlockDrag(opts: {
	store: EditorStore;
	id: string;
	event: PointerEvent | React.PointerEvent;
	container: HTMLElement;
	scroller: HTMLElement | null;
	onClick(): void;
}) {
	const { store, id, container, scroller } = opts;
	const startY = opts.event.clientY;
	let dragging = false;
	let els: HTMLElement[] = [];
	let tops: number[] = [];
	let heights: number[] = [];
	let g0 = 0;
	let g1 = 0;
	let groupH = 0;
	let start = 0;
	let dy = 0;
	let at = 0;
	let pointerY = startY;
	let raf = 0;

	const localY = (clientY: number) =>
		clientY - container.getBoundingClientRect().top;

	const begin = () => {
		dragging = true;
		[g0, g1] = dragGroup(store, id);
		const blocks = store.state.blocks;
		store.select(blocks.slice(g0, g1 + 1).map((b) => b.id));
		els = Array.from(
			container.querySelectorAll<HTMLElement>(":scope > [data-block-id]"),
		);
		tops = els.map((el) => el.offsetTop);
		heights = els.map((el) => el.offsetHeight);
		const after = g1 + 1 < els.length ? tops[g1 + 1] : tops[g1] + heights[g1];
		groupH = after - tops[g0];
		start = localY(startY);
		at = g0;
		document.body.classList.add("fo-dragging-blocks");
		container.dataset.sorting = "";
		for (let i = g0; i <= g1; i++) els[i].dataset.dragLift = "";
		(document.activeElement as HTMLElement | null)?.blur?.();
		window.getSelection()?.removeAllRanges();
	};

	const layout = () => {
		dy = localY(pointerY) - start;
		// Slot: how many remaining blocks have their middle above the pointer.
		const probe = localY(pointerY);
		let k = 0;
		at = 0;
		for (let i = 0; i < els.length; i++) {
			if (i >= g0 && i <= g1) continue;
			if (tops[i] + heights[i] / 2 < probe) at = k + 1;
			k++;
		}
		for (let i = 0; i < els.length; i++) {
			if (i >= g0 && i <= g1) {
				els[i].style.transform = `translate3d(0, ${dy}px, 0)`;
				continue;
			}
			const rank = i < g0 ? i : i - (g1 - g0 + 1);
			const shift =
				i < g0 && rank >= at ? groupH : i > g1 && rank < at ? -groupH : 0;
			els[i].style.transform = shift ? `translate3d(0, ${shift}px, 0)` : "";
		}
	};

	// Keep scrolling while the pointer rests near an edge.
	const tick = () => {
		raf = 0;
		if (!dragging || !scroller) return;
		const box = scroller.getBoundingClientRect();
		let step = 0;
		if (pointerY < box.top + EDGE)
			step = -Math.ceil((box.top + EDGE - pointerY) / 4);
		else if (pointerY > box.bottom - EDGE)
			step = Math.ceil((pointerY - (box.bottom - EDGE)) / 4);
		if (!step) return;
		const before = scroller.scrollTop;
		scroller.scrollTop += step;
		if (scroller.scrollTop !== before) layout();
		raf = requestAnimationFrame(tick);
	};

	const move = (e: PointerEvent) => {
		pointerY = e.clientY;
		if (!dragging) {
			if (Math.abs(e.clientY - startY) < THRESHOLD) return;
			begin();
		}
		layout();
		if (!raf) raf = requestAnimationFrame(tick);
	};

	const cleanup = () => {
		window.removeEventListener("pointermove", move);
		window.removeEventListener("pointerup", up);
		window.removeEventListener("keydown", key, true);
		if (raf) cancelAnimationFrame(raf);
		document.body.classList.remove("fo-dragging-blocks");
	};

	const reset = (animate: boolean) => {
		if (animate) container.dataset.sorting = "";
		else delete container.dataset.sorting;
		for (const el of els) {
			el.style.transform = "";
			delete el.dataset.dragLift;
		}
		if (animate) setTimeout(() => delete container.dataset.sorting, 180);
	};

	const up = () => {
		cleanup();
		if (!dragging) {
			opts.onClick();
			return;
		}
		const group = els.slice(g0, g1 + 1);
		const ghostTop = tops[g0] + dy;
		// Others jump to their real slots without animating; the group glides in.
		delete container.dataset.sorting;
		for (const el of els) {
			if (!group.includes(el)) el.style.transform = "";
		}
		let moved = false;
		flushSync(() => {
			moved = moveGroup(store, g0, g1, at);
		});
		if (!moved) {
			reset(true);
			return;
		}
		const newTop = group[0].offsetTop;
		for (const el of group) {
			el.style.transition = "none";
			el.style.transform = `translate3d(0, ${ghostTop - newTop}px, 0)`;
			delete el.dataset.dragLift;
		}
		void group[0].offsetWidth;
		for (const el of group) {
			el.style.transition = "transform 0.18s ease";
			el.style.transform = "";
		}
		setTimeout(() => {
			for (const el of group) el.style.transition = "";
		}, 200);
	};

	const key = (e: KeyboardEvent) => {
		if (e.key !== "Escape" || !dragging) return;
		e.preventDefault();
		e.stopPropagation();
		cleanup();
		reset(true);
	};

	window.addEventListener("pointermove", move);
	window.addEventListener("pointerup", up);
	window.addEventListener("keydown", key, true);
}
