/** The parts of the editor that are used here. */
import type { DocBlock, Run } from "./types";

export interface DocEditor {
	/** Of an editor that cannot say: undefined. */
	getSettings?(): { paragraphIndent?: "first" | "all" };
	readonly store: {
		focus(id: string, position: number | "start" | "end"): void;
		commit(
			blocks: DocBlock[],
			options?: { coalesce?: string; history?: false },
		): void;
	};
	readonly root: HTMLElement | null;
	readonly locale: string;
	t(key: string, vars?: Record<string, string | number>): string;
	getBlocks(): DocBlock[];
	getBlock(id: string): DocBlock | undefined;
	getTargets(): DocBlock[];
	isReadOnly(): boolean;
	updateBlocks(
		ids: readonly string[],
		change: { type?: string; props?: Record<string, unknown>; content?: Run[] },
		options?: { coalesce?: string; history?: false },
	): void;
	setBlockType(type: string): void;
	insertBlock(type: string, props?: Record<string, unknown>): void;
	scrollToBlock(id: string, align?: "center" | "start"): void;
	openPanel(name: string, options?: { anchor?: Element }): void;
	setHidden(owner: string, ids: Iterable<string>): void;
	refresh(): void;
	getFile(format: "html"): File;
	storeImage(file: File): Promise<string>;
	getSide(): string | null;
	openSide(panel: {
		name: string;
		title: string;
		render(element: HTMLElement): () => void;
		from?(): Element | null;
	}): { close(): void };
}

export interface SlotContext {
	block: DocBlock;
	editor: DocEditor;
}

export interface PanelContext {
	editor: DocEditor;
	blocks: DocBlock[];
	close(): void;
}

/** An element with a class name, text or children. */
export function make<K extends keyof HTMLElementTagNameMap>(
	tag: K,
	className: string,
	...children: (string | Node)[]
): HTMLElementTagNameMap[K] {
	const el = document.createElement(tag);
	el.className = className;
	el.append(...children);
	if (el instanceof HTMLButtonElement) el.type = "button";
	return el;
}

/** Icons are markup of this package, never of a document. */
export function makeIcon(svg: string): HTMLElement {
	const el = make("span", "yd-icon");
	el.innerHTML = svg;
	return el;
}

export function iconButton(svg: string, label: string, run: () => void) {
	const button = make("button", "yd-round", makeIcon(svg));
	button.title = label;
	button.setAttribute("aria-label", label);
	button.onclick = run;
	return button;
}

export interface Caret {
	block: string;
	offset: number;
}

/** Where the caret is in the text of a block; null when it is in none. */
export function caretIn(editor: DocEditor): Caret | null {
	const root = editor.root?.getRootNode() as
		| (Document & { getSelection?(): Selection | null })
		| undefined;
	const selection = root?.getSelection?.() ?? getSelection();
	const node = selection?.focusNode;
	const element = node instanceof Element ? node : node?.parentElement;
	const rich = element?.closest(".fo-rich");
	const block = rich?.closest<HTMLElement>("[data-block-id]")?.dataset.blockId;
	if (!selection || !node || !rich || !block || !editor.root?.contains(rich))
		return null;
	const range = document.createRange();
	range.setStart(rich, 0);
	range.setEnd(node, selection.focusOffset);
	return { block, offset: range.toString().length };
}
