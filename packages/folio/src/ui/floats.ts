import type { FloatPlace } from "../cover";
import { floats } from "../model/schema";
import type { EditorStore } from "../store/store";
import {
	MOUNTED_BLOCKS,
	SCROLLER_SELECTOR,
	scrollport,
} from "./virtual/blockGeometry";

const boxOf = (row: HTMLElement) =>
	// Rows of a long document hold their block's margins.
	(
		row.closest<HTMLElement>("li[data-virtual-index]") ?? row
	).getBoundingClientRect();

/** The height at which a block without any would be, before or after `row`. */
function lineAt(row: HTMLElement, after: boolean): number {
	if (row.closest("li[data-virtual-index]"))
		return after ? boxOf(row).bottom : boxOf(row).top;
	// Collapsing margins decide it: let the browser do that.
	const probe = document.createElement("div");
	row.parentElement?.insertBefore(probe, after ? row.nextSibling : row);
	const { top } = probe.getBoundingClientRect();
	probe.remove();
	return top;
}

/**
 * Where a block that floats is kept, for something at the height `y` of the
 * viewport: at the block it is over, so that it moves with that. Before it,
 * where typing in the block does not move it; or after it when the block is so
 * tall that a long document may not have its start on the page. `self` is the
 * block that is about to move, if it is there already: `index` is then without it.
 */
export function floatPlace(
	store: EditorStore,
	list: HTMLElement,
	y: number,
	self?: string,
): FloatPlace {
	let row: HTMLElement | null = null;
	let nearest = Number.POSITIVE_INFINITY;
	for (const el of list.querySelectorAll<HTMLElement>(MOUNTED_BLOCKS)) {
		const other = store.get(el.dataset.blockId ?? "");
		if (!other || other.id === self || floats(other)) continue;
		// It is not shown: nothing can be over it.
		if (el.dataset.hidden !== undefined) continue;
		const { top, bottom } = boxOf(el);
		const away = Math.max(top - y, y - bottom, 0);
		if (away >= nearest) continue;
		nearest = away;
		row = el;
	}
	if (!row) return { index: 0, line: list.getBoundingClientRect().top };
	const target = store.indexOf(row.dataset.blockId ?? "");
	const { top, bottom } = boxOf(row);
	const scroller = list.closest<HTMLElement>(SCROLLER_SELECTOR);
	const port = scroller ? scrollport(scroller) : null;
	const screen = port ? port.bottom - port.top : window.innerHeight;
	const after =
		// The first block has a look of its own that depends on being first.
		target === 0 || y > bottom || y - top > screen;
	const line = lineAt(row, after);
	const before = self === undefined ? -1 : store.indexOf(self);
	const index = target + (after ? 1 : 0);
	return { index: before >= 0 && before < index ? index - 1 : index, line };
}
