/**
 * The parts of the editor that are used here. Only their shape matters, so
 * this package and the editor do not depend on each other.
 */

export interface Block {
	id: string;
	type: string;
	props: Record<string, unknown>;
	content?: readonly { text: string }[];
}

/** The block at the top of what is in view, and how much of it is above. */
export interface Place {
	block: string;
	part: number;
}

export interface Entry {
	key: string;
	value: unknown;
	at: number;
}

export interface Collection {
	all(): Promise<Entry[]>;
	put(
		...entries: { key: string; value: unknown; at?: number }[]
	): Promise<void>;
	remove(...keys: string[]): Promise<void>;
	subscribe(listener: (changes: Entry[]) => void): () => void;
}

export interface Storage {
	readonly device: {
		get(key: string): unknown;
		set(key: string, value: unknown): void;
	};
	collection(name: string, options?: { doc?: string }): Collection;
	records(query: {
		name: string;
	}): Promise<{ doc: string; key: string; value: unknown }[]>;
}

export interface Editor {
	readonly store: object;
	readonly root: HTMLElement | null;
	readonly storage: Storage;
	readonly storageKey?: string;
	t(key: string, vars?: Record<string, string>): string;
	getBlocks(): readonly Block[];
	getPlace(): Place | null;
	goToPlace(place: Place): boolean;
	refresh(): void;
}
