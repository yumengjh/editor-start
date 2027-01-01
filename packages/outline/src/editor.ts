/**
 * The parts of the editor that are used here. Only their shape matters, so
 * this package and the editor do not depend on each other.
 */

export interface Heading {
	id: string;
	level: number;
	text: string;
}

export interface Headings {
	/** The same array as before while none of them changed. */
	headings: readonly Heading[];
	/** The one that the text in view belongs to. */
	current: string | null;
}

export interface Block {
	id: string;
	type: string;
	content?: readonly { text: string }[];
}

export interface Editor {
	readonly store: object;
	readonly root: HTMLElement | null;
	/** Outside of the editor, over the whole page, in the same look. */
	readonly layer: HTMLElement;
	readonly storage: {
		readonly device: {
			get(key: string): unknown;
			set(key: string, value: unknown): void;
		};
	};
	t(key: string, vars?: Record<string, string>): string;
	getBlocks(): readonly Block[];
	getMode(): string;
	refresh(): void;
	scrollToBlock(id: string, align?: "center" | "start"): void;
	subscribeOutline(listener: (outline: Headings) => void): () => void;
	setRoom(owner: string, room: { left?: number; right?: number } | null): void;
	subscribeRoom(
		listener: (state: { width: number; cards: boolean }) => void,
	): () => void;
}
