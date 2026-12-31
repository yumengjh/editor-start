/**
 * The parts of the editor that are used here. Only their shape matters, so
 * this package and the editor do not depend on each other.
 */

export interface Block {
	id: string;
	type: string;
	props: Record<string, unknown>;
}

export interface Editor {
	readonly store: {
		commit(blocks: Block[], options?: { history?: false }): void;
	};
	t(key: string, vars?: Record<string, string>): string;
	getBlocks(): Block[];
	getBlock(id: string): Block | undefined;
	isReadOnly(): boolean;
	setHidden(owner: string, ids: Iterable<string>): void;
}

export interface Change {
	origin: string;
	blockIds?: readonly string[];
}

export interface BlockContext {
	block: Block;
	was?: Block;
	side?: "before" | "after";
	editor: Editor;
}
