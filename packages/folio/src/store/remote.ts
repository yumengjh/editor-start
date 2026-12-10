import type { Block } from "../model/types";

/**
 * A block changed elsewhere, as a sync provider hands it to the store.
 *
 * - `{ id, block, after }` replaces the block, or inserts it when it is new,
 *   and places it directly after `after` (`null` = first). Omit `after` to
 *   keep its place (a new block without `after` goes last).
 * - `{ id, deleted: true }` removes it.
 *
 * Changes apply in order, so a chain (`b` after `a`, `c` after `b`) keeps
 * its order, and two blocks placed after the same anchor end up with the
 * later one first, as if inserted one after another.
 */
export type RemoteBlockChange =
	| { id: string; block: Block; after?: string | null; deleted?: never }
	| { id: string; deleted: true; block?: never; after?: never };

/**
 * Apply remote changes to a block list in O(blocks + changes).
 *
 * With `reference` (the document after the same changes), placement follows
 * the reference instead of `after`: each placed block goes after its nearest
 * predecessor in `reference` that `blocks` also holds. This rebases undo and
 * redo snapshots, which may lack the anchors.
 */
export function applyBlockChanges(
	blocks: readonly Block[],
	changes: readonly RemoteBlockChange[],
	reference: readonly Block[] | null = null,
): Block[] {
	const latest = new Map<string, RemoteBlockChange>();
	for (const change of changes) latest.set(change.id, change);
	if (latest.size === 0) return blocks as Block[];

	const present = new Set(blocks.map((b) => b.id));
	// Blocks to take out and put back at a new place.
	const placing = new Map<string, Block>();
	for (const change of latest.values()) {
		if (change.deleted) continue;
		if (!present.has(change.id) || change.after !== undefined) {
			placing.set(change.id, change.block);
		}
	}

	const kept: Block[] = [];
	for (const block of blocks) {
		const change = latest.get(block.id);
		if (!change) kept.push(block);
		else if (!change.deleted && !placing.has(block.id)) kept.push(change.block);
	}
	if (placing.size === 0) return kept;

	const keptIds = new Set(kept.map((b) => b.id));
	// Anchor per placed block; a block missing here goes last.
	const anchorOf = new Map<string, string | null>();
	if (reference) {
		const refIndex = new Map(reference.map((b, i) => [b.id, i]));
		for (const id of placing.keys()) {
			let anchor: string | null = null;
			for (let i = (refIndex.get(id) ?? 0) - 1; i >= 0; i--) {
				const candidate = reference[i].id;
				if (keptIds.has(candidate) || placing.has(candidate)) {
					anchor = candidate;
					break;
				}
			}
			anchorOf.set(id, anchor);
		}
	} else {
		for (const change of latest.values()) {
			if (change.deleted || !placing.has(change.id)) continue;
			const after = change.after;
			if (after === undefined) continue;
			const known =
				after !== null && (keptIds.has(after) || placing.has(after));
			anchorOf.set(change.id, known ? after : null);
		}
	}

	// Group placed blocks by anchor; later changes go first within a group.
	const groups = new Map<string | null, Block[]>();
	const last: Block[] = [];
	const order = [...placing.keys()];
	for (let i = order.length - 1; i >= 0; i--) {
		const id = order[i];
		const block = placing.get(id) as Block;
		const anchor = anchorOf.get(id);
		if (anchor === undefined) {
			last.unshift(block);
			continue;
		}
		const group = groups.get(anchor);
		if (group) group.push(block);
		else groups.set(anchor, [block]);
	}

	const out: Block[] = [];
	const emitted = new Set<string>();
	const emitGroup = (anchor: string | null) => {
		const group = groups.get(anchor);
		if (!group) return;
		groups.delete(anchor);
		for (const block of group) {
			if (emitted.has(block.id)) continue;
			emitted.add(block.id);
			out.push(block);
			emitGroup(block.id);
		}
	};
	emitGroup(null);
	for (const block of kept) {
		out.push(block);
		emitGroup(block.id);
	}
	for (const block of last) {
		if (emitted.has(block.id)) continue;
		emitted.add(block.id);
		out.push(block);
		emitGroup(block.id);
	}
	// Anchors that form a cycle never get emitted: append them in change order.
	for (const [id, block] of placing) if (!emitted.has(id)) out.push(block);
	return out;
}
