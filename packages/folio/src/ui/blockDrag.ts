import { flushSync } from "react-dom";
import { dragGroup, moveGroup } from "../store/commands";
import type { EditorStore } from "../store/store";
import { MOUNTED_BLOCKS, scrollAtEdge } from "./virtual/blockGeometry";

const THRESHOLD = 4;

/** Mounted wrappers stay in flow while their block contents are translated. */
function mountedVirtualSlot(elements: NodeListOf<HTMLElement>, y: number) {
	let low = 0;
	let high = elements.length;
	while (low < high) {
		const mid = Math.floor((low + high) / 2);
		const row = elements[mid].parentElement;
		if (!row) return null;
		const box = row.getBoundingClientRect();
		if (y < box.top) high = mid;
		else if (y >= box.bottom) low = mid + 1;
		else
			return (
				Number(row.dataset.virtualIndex) + Number(y > box.top + box.height / 2)
			);
	}
	return null;
}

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
	virtual: boolean;
	onPin(ids: readonly string[]): void;
	onClick(): void;
}) {
	const { store, id, container, scroller, virtual, onPin } = opts;
	const { clientY: startY, pointerId } = opts.event;
	const doc = container.ownerDocument;
	const view = doc.defaultView;
	if (!view) return;
	const blocks = store.state.blocks;
	const styled = new Set<HTMLElement>();
	const boxObserver = virtual ? new MutationObserver(() => layout()) : null;
	let ordinaryBoxes: { top: number; height: number }[] = [];
	let dragging = false;
	let pin = true;
	let first = 0;
	let last = 0;
	let start = 0;
	let at = 0;
	let pointerY = startY;
	let frame = 0;

	function begin() {
		[first, last] = dragGroup(store, id);
		if (first < 0 || last < first || last >= blocks.length) return false;
		const ids = blocks.slice(first, last + 1).map((block) => block.id);
		dragging = true;
		start = startY - container.getBoundingClientRect().top;
		at = first;
		if (virtual && container.firstElementChild) {
			boxObserver?.observe(container.firstElementChild, { childList: true });
		} else {
			ordinaryBoxes = Array.from(
				container.querySelectorAll<HTMLElement>(MOUNTED_BLOCKS),
				(element) => ({ top: element.offsetTop, height: element.offsetHeight }),
			);
		}
		container.dataset.sorting = "";
		doc.body.classList.add("fo-dragging-blocks");
		if (doc.activeElement instanceof HTMLElement) doc.activeElement.blur();
		view?.getSelection()?.removeAllRanges();
		onPin(ids);
		store.select(ids);
		return true;
	}

	function layout() {
		if (!dragging || store.state.blocks !== blocks) return;
		const elements = container.querySelectorAll<HTMLElement>(MOUNTED_BLOCKS);
		const probe = pointerY - container.getBoundingClientRect().top;
		const delta = probe - start;
		const count = last - first + 1;
		let slot: number;
		let groupHeight: number;
		if (virtual) {
			const tree = store.blockTree;
			const index = tree.indexAtOffset(probe);
			slot =
				mountedVirtualSlot(elements, pointerY) ??
				index + Number(probe > tree.offsetOf(index) + tree.heightOf(index) / 2);
			groupHeight = tree.offsetOf(last + 1) - tree.offsetOf(first);
		} else {
			slot = ordinaryBoxes.findIndex(
				({ top, height }) => probe <= top + height / 2,
			);
			if (slot === -1) slot = ordinaryBoxes.length;
			const end = ordinaryBoxes[last];
			groupHeight =
				(ordinaryBoxes[last + 1]?.top ?? end.top + end.height) -
				ordinaryBoxes[first].top;
		}
		// Translate the document slot to its position after removing the dragged group.
		at = slot <= first ? slot : slot > last ? slot - count : first;
		for (const element of elements) {
			const id = element.dataset.blockId;
			if (!id) continue;
			const index = store.indexOf(id);
			let shift = 0;
			if (index >= first && index <= last) {
				element.dataset.dragLift = "";
				shift = delta;
			} else if (index < first && index >= at) {
				shift = groupHeight;
			} else if (index > last && index - count < at) {
				shift = -groupHeight;
			}
			if (
				shift ||
				element.dataset.dragLift !== undefined ||
				styled.has(element)
			) {
				styled.add(element);
				element.style.transform = shift ? `translate3d(0, ${shift}px, 0)` : "";
			}
		}
		for (const element of styled)
			if (!element.isConnected) styled.delete(element);
	}

	const tick = () => {
		frame = 0;
		if (!dragging) return;
		if (scrollAtEdge(scroller, pointerY)) layout();
		frame = view.requestAnimationFrame(tick);
	};

	const move = (e: PointerEvent) => {
		if (e.pointerId !== pointerId) return;
		pointerY = e.clientY;
		if (!dragging && (Math.abs(pointerY - startY) < THRESHOLD || !begin()))
			return;
		layout();
		if (!frame && scroller) frame = view.requestAnimationFrame(tick);
	};

	const cleanup = () => {
		view.removeEventListener("pointermove", move);
		view.removeEventListener("pointerup", up);
		view.removeEventListener("pointercancel", pointerCancel);
		view.removeEventListener("keydown", key, true);
		view.removeEventListener("blur", cancel);
		scroller?.removeEventListener("scroll", layout);
		boxObserver?.disconnect();
		if (frame) view.cancelAnimationFrame(frame);
		if (dragging) {
			delete container.dataset.sorting;
			doc.body.classList.remove("fo-dragging-blocks");
			for (const element of styled) {
				element.style.transform = "";
				delete element.dataset.dragLift;
			}
		}
		dragging = false;
	};

	const release = () => {
		if (!pin) return;
		pin = false;
		onPin([]);
	};

	const cancel = () => {
		cleanup();
		release();
	};

	const pointerCancel = (e: PointerEvent) => {
		if (e.pointerId === pointerId) cancel();
	};

	const up = (e: PointerEvent) => {
		if (e.pointerId !== pointerId) return;
		if (!dragging) {
			cancel();
			if (store.state.blocks === blocks) opts.onClick();
			return;
		}
		pointerY = e.clientY;
		layout();
		const lift = new Map<HTMLElement, number>();
		for (const element of styled) {
			if (element.dataset.dragLift !== undefined)
				lift.set(element, element.getBoundingClientRect().top);
		}
		cleanup();
		if (store.state.blocks === blocks) {
			flushSync(() => moveGroup(store, first, last, at));
			for (const [element, top] of lift) {
				if (!element.isConnected) continue;
				const delta = top - element.getBoundingClientRect().top;
				element.animate(
					[
						{ transform: `translate3d(0, ${delta}px, 0)` },
						{ transform: "none" },
					],
					{ duration: 180, easing: "ease" },
				);
			}
		}
		release();
	};

	const key = (e: KeyboardEvent) => {
		if (e.key !== "Escape" || !dragging) return;
		e.preventDefault();
		e.stopPropagation();
		cancel();
	};

	onPin([id]);
	view.addEventListener("pointermove", move);
	view.addEventListener("pointerup", up);
	view.addEventListener("pointercancel", pointerCancel);
	view.addEventListener("keydown", key, true);
	view.addEventListener("blur", cancel);
	scroller?.addEventListener("scroll", layout, { passive: true });
	return cancel;
}
