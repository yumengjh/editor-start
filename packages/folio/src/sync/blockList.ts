import type { Block } from "../model/types";
import { applyBlockChanges, type RemoteBlockChange } from "../store/remote";
import type { ChangeOrigin, EditorChange } from "../store/store";
import type { SyncTarget } from "./http";

/** A document without an editor, for a sync session. */
export class BlockList implements SyncTarget {
	state: { readonly blocks: Block[] };
	private revision = 0;
	private readonly listeners = new Set<(change: EditorChange) => void>();

	constructor(blocks: Block[]) {
		this.state = { blocks };
	}

	subscribeChanges(listener: (change: EditorChange) => void): () => void {
		this.listeners.add(listener);
		return () => this.listeners.delete(listener);
	}

	applyRemote(changes: readonly RemoteBlockChange[]) {
		if (changes.length)
			this.change(applyBlockChanges(this.state.blocks, changes), "remote");
	}

	load(blocks: Block[]) {
		this.change(blocks, "load");
	}

	edit(blocks: Block[]) {
		this.change(blocks, "edit");
	}

	private change(blocks: Block[], origin: ChangeOrigin) {
		this.state = { blocks };
		this.revision++;
		for (const listener of this.listeners)
			listener({ revision: this.revision, origin });
	}
}
