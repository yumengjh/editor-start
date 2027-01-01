import { choose } from "../outline";
import type { EditorStore } from "../store/store";
import { goToDocumentPlace, leavePlace } from "./place";
import { getViewHandle } from "./viewHandles";

/** Somebody is taken to a block, in whichever view is open. */
export function goToBlock(
	store: EditorStore,
	root: HTMLElement | null,
	id: string,
	align: "center" | "start",
) {
	leavePlace(store);
	store.reveal(id);
	const isHeading = store.get(id)?.type === "heading";
	if (isHeading && align === "start") choose(store, root, id);
	const { mode } = store.state;
	if (mode === "source") return toLine(store, root, store.rangeOf(id)?.from);
	if (mode !== "preview") return void store.scrollToBlock(id, align);
	const preview = getViewHandle(store, "preview");
	if (preview) return preview.scrollToBlock(id);
	const index = store.getOutline().findIndex((heading) => heading.id === id);
	const heading = root?.querySelectorAll<HTMLElement>(
		".fo-preview :is(h1,h2,h3,h4,h5,h6)",
	)[index];
	if (heading) heading.scrollIntoView({ behavior: "smooth", block: "start" });
	// Of anything else its HTML does not say which block it is from.
	else goToDocumentPlace(store, { block: id, part: 0 });
}

function toLine(store: EditorStore, root: HTMLElement | null, line = 0) {
	const source = getViewHandle(store, "source");
	if (source) return source.scrollToLine(line);
	const scroller = root?.querySelector<HTMLElement>(".fo-source-scroller");
	const element = scroller?.querySelectorAll<HTMLElement>(
		".fo-code-area-layer .fo-ln",
	)[line];
	if (scroller && element)
		scroller.scrollTo({ top: element.offsetTop - 24, behavior: "smooth" });
}
