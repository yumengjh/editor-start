import { UNFOLD } from "../../blocks/CodeBlock";
import { scrollRoom } from "../../dom/scrollRoom";
import { rangeForOffsets } from "../../dom/selection";
import { type FindMatch, searchText } from "./search";

const highlightName = "fo-find-current";
const fallbackClass = "fo-find-current-block";

function matchRanges(element: HTMLElement, match: FindMatch): Range[] {
	let segments: HTMLElement[];
	let separator = "";
	if (match.block.type === "table") {
		segments = Array.from(
			element.querySelectorAll<HTMLElement>("[data-cell] [data-rich]"),
		);
		separator = " ";
	} else if (match.block.type === "code") {
		segments = Array.from(
			element.querySelectorAll<HTMLElement>(".fo-code-area-layer > .fo-ln"),
		);
		separator = "\n";
	} else {
		const content =
			element.querySelector<HTMLElement>("[data-rich]") ??
			element.querySelector<HTMLElement>(".fo-blk-body");
		segments = content ? [content] : [];
	}

	const modelText = searchText(match.block);
	const text = segments.map((segment) => segment.textContent ?? "");
	// Empty code lines use a sentinel to preserve line height in the code layer.
	if (match.block.type === "code") {
		const lines = modelText.split("\n");
		for (let i = 0; i < text.length; i++) {
			if (lines[i] === "" && text[i] === "\u200b") text[i] = "";
		}
	}
	if (text.join(separator) !== modelText) return [];

	const ranges: Range[] = [];
	let offset = 0;
	for (const [i, segment] of segments.entries()) {
		const end = offset + text[i].length;
		const startInSegment = Math.max(0, match.start - offset);
		const endInSegment = Math.min(end, match.end) - offset;
		if (startInSegment < endInSegment) {
			ranges.push(rangeForOffsets(segment, startInSegment, endInSegment));
		}
		offset = end + separator.length;
		if (offset >= match.end) break;
	}
	return ranges;
}

function addHighlight(view: Window & typeof globalThis, ranges: Range[]) {
	const registry = view.CSS?.highlights;
	if (!registry || typeof view.Highlight !== "function" || !ranges.length)
		return;

	// The pseudo-element name is shared, but each editor removes only its own ranges.
	const highlight = registry.get(highlightName) ?? new view.Highlight();
	for (const range of ranges) highlight.add(range);
	registry.set(highlightName, highlight);
	return () => {
		for (const range of ranges) highlight.delete(range);
		if (highlight.size === 0 && registry.get(highlightName) === highlight) {
			registry.delete(highlightName);
		}
	};
}

export function watchMatch(scroller: HTMLElement, match: FindMatch) {
	const view = scroller.ownerDocument.defaultView;
	if (!view) return;
	const selector = `[data-block-id="${view.CSS.escape(match.block.id)}"]`;
	const findBlock = () =>
		Array.from(scroller.querySelectorAll<HTMLElement>(selector)).find(
			(block) => block.closest(".fo-editor-scroller") === scroller,
		);
	let disposed = false;
	let frame = 0;
	let removeHighlight: (() => void) | undefined;
	/** The match was in folded code: go to it once that has opened. */
	let opening = false;
	let asked = false;

	const draw = () => {
		frame = 0;
		removeHighlight?.();
		removeHighlight = undefined;
		const element = findBlock();
		if (!element) return;

		const folded = element.querySelector(".fo-code-block[data-folded]");
		if (folded && !asked) {
			// Once: who folds it again means it.
			asked = opening = true;
			folded.dispatchEvent(new view.CustomEvent(UNFOLD));
		}
		const ranges = matchRanges(element, match);
		removeHighlight = addHighlight(view, ranges);
		if (!removeHighlight) {
			element.classList.add(fallbackClass);
			removeHighlight = () => element.classList.remove(fallbackClass);
		}
		if (opening && ranges.length) {
			opening = false;
			reveal();
		}
	};
	const schedule = () => {
		if (!frame) frame = view.requestAnimationFrame(draw);
	};
	// The virtual list mounts a distant match after scrolling. Subsequent renders
	// can replace its text nodes, so refresh the range whenever the DOM changes.
	const observer = new view.MutationObserver(schedule);
	observer.observe(scroller, {
		subtree: true,
		childList: true,
		characterData: true,
	});
	schedule();
	function reveal() {
		if (disposed) return;
		const element = findBlock();
		if (!element) return;
		const rect = matchRanges(element, match)[0]?.getClientRects()[0];
		if (!rect) return;
		const viewport = scroller.getBoundingClientRect();
		const room = scrollRoom(scroller);
		const top = viewport.top + room.top;
		const bottom = viewport.bottom - room.bottom;
		if (rect.top < top || rect.bottom > bottom) {
			scroller.scrollTop += rect.top - (top + bottom) / 2;
		}
	}
	return {
		reveal,
		dispose() {
			disposed = true;
			observer.disconnect();
			view.cancelAnimationFrame(frame);
			removeHighlight?.();
		},
	};
}
