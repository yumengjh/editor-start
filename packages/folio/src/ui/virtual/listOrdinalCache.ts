import { indentOf, isListBlock, listOrdinals } from "../../model/schema";
import { floats } from "../../model/sticker";
import type { Block } from "../../model/types";
import type { EditorStore } from "../../store/store";

/** What a list runs through: its items, and stickers over them. */
const inList = (block: Block) => isListBlock(block) || floats(block);

interface Entry {
	ordinal: number;
	run: { valid: boolean };
}

/** Cache a whole uninterrupted list, so entering the middle restores nested counters. */
export class ListOrdinalCache {
	private readonly entries = new WeakMap<Block, Entry>();
	private blocks: readonly Block[] = [];

	update(store: EditorStore, changed?: readonly string[]) {
		const next = store.state.blocks;
		const prev = this.blocks;
		if (next === prev) return;
		this.blocks = next;

		if (changed && next.length === prev.length) {
			const indexes = changed.map((id) => store.indexOf(id));
			if (
				indexes.every(
					(index) => index >= 0 && prev[index].id === next[index].id,
				)
			) {
				for (const index of indexes) {
					const before = prev[index];
					const after = next[index];
					if (
						before.type === after.type &&
						floats(before) === floats(after) &&
						indentOf(before) === indentOf(after) &&
						Object.is(before.props.start, after.props.start)
					) {
						const entry = this.entries.get(before);
						if (entry) this.entries.set(after, entry);
					} else {
						this.invalidate(prev, index - 1, index + 2);
					}
				}
				return;
			}
		}

		// A splice or reorder can join or split the lists at either boundary.
		let from = 0;
		let oldEnd = prev.length;
		let newEnd = next.length;
		while (from < oldEnd && from < newEnd && prev[from] === next[from]) from++;
		while (
			oldEnd > from &&
			newEnd > from &&
			prev[oldEnd - 1] === next[newEnd - 1]
		) {
			oldEnd--;
			newEnd--;
		}
		if (from !== oldEnd || from !== newEnd) {
			this.invalidate(prev, from - 1, oldEnd + 1);
			this.invalidate(next, from - 1, newEnd + 1);
		}
	}

	get(blocks: Block[], index: number) {
		const block = blocks[index];
		if (!isListBlock(block)) return 0;
		const cached = this.entries.get(block);
		if (cached?.run.valid) return cached.ordinal;

		let from = index;
		let to = index + 1;
		while (from > 0 && inList(blocks[from - 1])) from--;
		while (to < blocks.length && inList(blocks[to])) to++;
		const items = blocks.slice(from, to);
		const ordinals = listOrdinals(items, true);
		const run = { valid: true };
		for (let i = 0; i < items.length; i++) {
			this.entries.set(items[i], { ordinal: ordinals[i], run });
		}
		return ordinals[index - from];
	}

	private invalidate(blocks: readonly Block[], from: number, to: number) {
		const end = Math.min(to, blocks.length);
		for (let index = Math.max(0, from); index < end; index++) {
			const entry = this.entries.get(blocks[index]);
			if (entry) entry.run.valid = false;
		}
	}
}
