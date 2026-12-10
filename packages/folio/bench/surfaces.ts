import { relativeTop } from "../src/dom/blockGeometry";
import type { FolioAPI } from "../src/options";
import { getViewHandle } from "../src/ui/viewHandles";
import type { BenchMode, SourceSurface } from "./types";

const sourceSelector = ".fo-md-source textarea, .cm-content";
const editorScroller = ".fo-editor-scroller";

function sourceInput(editor: FolioAPI) {
	return editor.root?.querySelector<HTMLElement>(sourceSelector);
}

export function sourceSurface(editor: FolioAPI): SourceSurface | undefined {
	const input = sourceInput(editor);
	if (
		input instanceof HTMLTextAreaElement &&
		!input.disabled &&
		!input.readOnly
	)
		return "textarea";
	if (input?.isContentEditable) return "codemirror";
}

export function surfaceReady(editor: FolioAPI, mode: BenchMode): boolean {
	if (editor.root?.dataset.mode !== mode) return false;
	if (mode === "preview")
		return Boolean(editor.root.querySelector(".fo-preview > *"));
	const blockEditor = () =>
		Boolean(editor.root?.querySelector(`${editorScroller} [data-rich]`));
	if (mode === "wysiwyg") return blockEditor();
	return Boolean(sourceSurface(editor)) && (mode === "source" || blockEditor());
}

export function blockScroller(editor: FolioAPI): HTMLElement | undefined {
	return editor.root?.querySelector<HTMLElement>(editorScroller) ?? undefined;
}

export function modeScroller(editor: FolioAPI): HTMLElement | undefined {
	const mode = editor.getMode();
	if (mode === "wysiwyg" || mode === "preview") return blockScroller(editor);
	const cm = sourceInput(editor)?.closest<HTMLElement>(".cm-scroller");
	if (cm && cm.scrollHeight > cm.clientHeight) return cm;
	return (
		editor.root?.querySelector<HTMLElement>(".fo-source-scroller") ??
		cm ??
		undefined
	);
}

function revealSourceLine(editor: FolioAPI, line: number) {
	const scroller = modeScroller(editor);
	const row = editor.root?.querySelector(".fo-md-source .fo-code-area-layer")
		?.children[line];
	if (row && scroller) {
		// The textarea's navigation handle scrolls smoothly. Place the benchmark
		// at its start line before the measured wheel gesture can begin.
		scroller.scrollTo({
			top: relativeTop(row, scroller) - 24,
			behavior: "instant",
		});
	} else {
		getViewHandle(editor.store, "source")?.scrollToLine(line);
	}
}

export function revealScrollTarget(editor: FolioAPI, targetId: string | null) {
	const mode = editor.getMode();
	if (mode === "preview") {
		const scroller = modeScroller(editor);
		if (scroller)
			scroller.scrollTop = (scroller.scrollHeight - scroller.clientHeight) / 2;
		return;
	}
	if (!targetId) return;
	if (mode === "wysiwyg") editor.store.scrollToBlock(targetId, "start");
	if (mode !== "wysiwyg") {
		const line = editor.store.rangeOf(targetId)?.from;
		if (line !== undefined) revealSourceLine(editor, line);
	}
}

/** Work in UTF-16 offsets without splitting the full textarea into lines. */
function lineBounds(text: string, line: number) {
	let from = 0;
	for (let n = 0; n < line; n++) {
		const end = text.indexOf("\n", from);
		if (end < 0) return null;
		from = end + 1;
	}
	const end = text.indexOf("\n", from);
	return { from, to: end < 0 ? text.length : end };
}

export async function focusSourceTarget(
	editor: FolioAPI,
	targetId: string | null,
): Promise<boolean> {
	if (!targetId) return false;
	const line = editor.store.rangeOf(targetId)?.to;
	const input = sourceInput(editor);
	if (line === undefined || !input) return false;
	const text =
		input instanceof HTMLTextAreaElement
			? input.value
			: editor.store.getSourceMarkdown();
	const bounds = lineBounds(text, line);
	if (!bounds) return false;
	revealSourceLine(editor, line);
	if (input instanceof HTMLTextAreaElement) {
		input.focus({ preventScroll: true });
		input.setSelectionRange(bounds.to, bounds.to);
		return document.activeElement === input;
	}
	// CodeMirror only mounts the viewport. Find the matching rendered line after
	// the source view handle has scrolled it into view, then put the DOM caret there.
	const expected = text.slice(bounds.from, bounds.to);
	for (let frame = 0; frame < 30; frame++) {
		await new Promise(requestAnimationFrame);
		const row = Array.from(input.querySelectorAll(".cm-line")).find(
			(el) => el.textContent === expected,
		);
		if (!row) continue;
		const selection = window.getSelection();
		if (!selection) return false;
		input.focus({ preventScroll: true });
		const caret = document.createRange();
		caret.selectNodeContents(row);
		caret.collapse(false);
		selection.removeAllRanges();
		selection.addRange(caret);
		return document.activeElement === input;
	}
	return false;
}
