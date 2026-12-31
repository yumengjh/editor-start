/**
 * The parts of the editor that are used here. Only their shape matters, so
 * this package and the editor do not depend on each other.
 */

export interface Run {
	text: string;
	marks?: object;
}
export interface Block {
	id: string;
	type: string;
	props: Record<string, unknown>;
	content?: Run[];
}

export interface Editor {
	t(key: string, vars?: Record<string, string | number>): string;
	getBlock(id: string): Block | undefined;
	getTargets(): Block[];
	getSelection(): {
		kind: string;
		anchor: unknown;
		focus: unknown;
	} | null;
	setSelection(
		selection:
			| { kind: "blocks"; anchor: string; focus: string }
			| {
					kind: "text";
					anchor: { blockId: string; offset: number };
					focus: { blockId: string; offset: number };
			  }
			| null,
	): void;
	insertBlock(type: string, props?: Record<string, unknown>): string;
	updateBlocks(
		ids: readonly string[],
		change: {
			type?: string;
			props?: Record<string, unknown>;
			content?: Run[];
		},
	): void;
	openPanel(
		name: string,
		options?: {
			anchor?: Element | (() => Element | null | undefined);
			blockIds?: string[];
			data?: unknown;
		},
	): void;
	openPiece(key: string): boolean;
	copy(options: { format: "text"; ids: string[] }): Promise<boolean>;
	refresh(): void;
	isReadOnly(): boolean;
}

export interface BlockContext {
	block: Block;
	was?: Block;
	readOnly: boolean;
	editor: Editor;
}

export interface PieceHandle {
	readonly text: string;
	readonly blockId: string;
	readonly element: HTMLElement;
	draft(text: string | null): void;
	write(text: string): void;
	leave(): void;
}

export interface PanelContext {
	editor: Editor;
	data: unknown;
	close(): void;
}

/** What the panel changes: a formula in a text, or one that is a block. */
export interface Target {
	readonly text: string;
	readonly display: boolean;
	draft(text: string | null): void;
	write(text: string): void;
	/** Done with it, and not for something else. */
	leave(): void;
	/** Where it can be the other kind, as it is written now. */
	turn?(text: string): void;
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
