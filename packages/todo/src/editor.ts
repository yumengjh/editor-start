/**
 * The parts of the editor that are used here. Only their shape matters, so
 * this package and the editor do not depend on each other.
 */
import type { TodoBlock } from "./tasks";

export interface TodoEditor {
	readonly store: { indexOf(id: string): number };
	readonly locale: string;
	t(key: string, vars?: Record<string, string | number>): string;
	getBlocks(): TodoBlock[];
	/** It lies over the text, and is not between two to-dos. Not in older editors. */
	floats?(block: TodoBlock): boolean;
	getTargets(): TodoBlock[];
	updateBlocks(
		ids: readonly string[],
		change: { props: Record<string, unknown> },
	): void;
	openPanel(
		name: string,
		options?: { anchor?: Element; blockIds?: string[] },
	): void;
	setHidden(owner: string, ids: Iterable<string>): void;
	refresh(): void;
}

export interface SlotContext {
	block: TodoBlock;
	readOnly: boolean;
	editor: TodoEditor;
	openPanel(name: string, anchor?: Element, data?: unknown): void;
}

export interface PanelContext {
	editor: TodoEditor;
	blocks: TodoBlock[];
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
	const el = make("span", "yt-icon");
	el.innerHTML = svg;
	return el;
}
