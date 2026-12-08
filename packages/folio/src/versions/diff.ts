import { textOf } from "../model/inline";
import { type CanonicalBlock, tableRows } from "./canonical";
import {
	getManifestNode,
	type ManifestEntry,
	type ManifestRef,
	manifestEntries,
	type NodeStore,
} from "./manifest";

export interface BlockLocation extends ManifestEntry {
	readonly index: number;
}

export type BlockChange =
	| { kind: "added"; after: BlockLocation }
	| { kind: "removed"; before: BlockLocation }
	| {
			kind: "modified";
			before: BlockLocation;
			after: BlockLocation;
			moved: boolean;
	  }
	| { kind: "moved"; before: BlockLocation; after: BlockLocation };

export interface DiffOptions {
	/** Enables text-based pairing for nearby blocks whose IDs both changed. */
	loadBlock?: (hash: string) => CanonicalBlock | undefined;
	/** Minimum bigram Dice similarity for text-based pairing. Defaults to .75. */
	similarityThreshold?: number;
	/** Maximum distance in block positions for fallback pairing. Defaults to 16. */
	maxPairDistance?: number;
}

interface PositionedRef {
	ref: ManifestRef;
	index: number;
}

interface PositionedPage {
	entries: readonly ManifestEntry[];
	index: number;
}

interface PageRange extends PositionedPage {
	from: number;
	to: number;
}

type Alignment = {
	oldIndex: number;
	newIndex: number;
	count: number;
	rank: number;
} & (
	| { ref: ManifestRef }
	| { oldPage: PositionedPage; newPage: PositionedPage }
	| { oldEntry: ManifestEntry; newEntry: ManifestEntry }
);

function expand(
	store: NodeStore,
	refs: readonly PositionedRef[],
	children: PositionedRef[],
	leaves: PositionedPage[],
): void {
	for (const { ref, index } of refs) {
		const node = getManifestNode(store, ref);
		if ("entries" in node) {
			if (node.entries.length) leaves.push({ entries: node.entries, index });
			continue;
		}
		let start = index;
		for (const ref of node.children) {
			children.push({ ref, index: start });
			start += ref.count;
		}
	}
}

/** Match equal nodes across parent boundaries before descending the next level. */
function compareTrees(
	store: NodeStore,
	before: ManifestRef,
	after: ManifestRef,
) {
	let oldLevel = getManifestNode(store, before).level;
	let newLevel = getManifestNode(store, after).level;
	let oldRefs = [{ ref: before, index: 0 }];
	let newRefs = [{ ref: after, index: 0 }];
	const oldLeaves: PositionedPage[] = [];
	const newLeaves: PositionedPage[] = [];
	const alignments: Alignment[] = [];

	while (oldRefs.length || newRefs.length) {
		if (oldLevel === newLevel && oldRefs.length && newRefs.length) {
			const oldByHash = new Map<string, PositionedRef>();
			for (const positioned of oldRefs)
				oldByHash.set(positioned.ref.hash, positioned);
			newRefs = newRefs.filter(({ ref, index }) => {
				const old = oldByHash.get(ref.hash);
				if (!old) return true;
				alignments.push({
					ref,
					oldIndex: old.index,
					newIndex: index,
					count: ref.count,
					rank: 0,
				});
				oldByHash.delete(ref.hash);
				return false;
			});
			oldRefs = Array.from(oldByHash.values());
		}
		const level = Math.max(oldLevel, newLevel);
		if (oldLevel === level) {
			const children: PositionedRef[] = [];
			expand(store, oldRefs, children, oldLeaves);
			oldRefs = children;
			oldLevel--;
		}
		if (newLevel === level) {
			const children: PositionedRef[] = [];
			expand(store, newRefs, children, newLeaves);
			newRefs = children;
			newLevel--;
		}
	}
	return { oldLeaves, newLeaves, alignments };
}

function alignChangedLeaves(
	oldLeaves: readonly PositionedPage[],
	newLeaves: readonly PositionedPage[],
	alignments: Alignment[],
) {
	const remainingNew: PageRange[] = [];
	const newByFirstId = new Map<string, PageRange>();
	const newByLastId = new Map<string, PageRange>();
	for (const page of newLeaves) {
		const range = { ...page, from: 0, to: page.entries.length };
		remainingNew.push(range);
		newByFirstId.set(page.entries[0].id, range);
		newByLastId.set(page.entries[range.to - 1].id, range);
	}
	const remainingOld: PageRange[] = [];
	// Local splices tend to leave a common prefix or suffix in the changed
	// leaves. Match those contiguously before indexing individual blocks.
	for (const oldPage of oldLeaves) {
		const { entries, index } = oldPage;
		let from = 0;
		let to = entries.length;
		const first = newByFirstId.get(entries[0].id);
		if (first) {
			while (
				from < to &&
				first.from + from < first.to &&
				entries[from].id === first.entries[first.from + from].id
			)
				from++;
			if (from) {
				alignments.push({
					oldPage,
					newPage: first,
					oldIndex: index,
					newIndex: first.index + first.from,
					count: from,
					rank: 0,
				});
				first.from += from;
			}
		}
		const last = newByLastId.get(entries[to - 1].id);
		if (last) {
			let end = last.to;
			while (
				to > from &&
				end > last.from &&
				entries[to - 1].id === last.entries[end - 1].id
			) {
				to--;
				end--;
			}
			if (end < last.to) {
				alignments.push({
					oldPage,
					newPage: last,
					oldIndex: index + to,
					newIndex: last.index + end,
					count: last.to - end,
					rank: 0,
				});
				last.to = end;
			}
		}
		if (from < to) remainingOld.push({ ...oldPage, from, to });
	}

	const newById = new Map<string, BlockLocation>();
	for (const page of remainingNew) {
		for (let offset = page.from; offset < page.to; offset++) {
			const { id, hash } = page.entries[offset];
			newById.set(id, { id, hash, index: page.index + offset });
		}
	}
	const removed: BlockLocation[] = [];
	for (const page of remainingOld) {
		for (let offset = page.from; offset < page.to; offset++) {
			const oldEntry = page.entries[offset];
			const oldIndex = page.index + offset;
			const newEntry = newById.get(oldEntry.id);
			if (newEntry) {
				alignments.push({
					oldEntry,
					newEntry,
					oldIndex,
					newIndex: newEntry.index,
					count: 1,
					rank: 0,
				});
				newById.delete(oldEntry.id);
			} else {
				removed.push({ ...oldEntry, index: oldIndex });
			}
		}
	}
	return { removed, added: Array.from(newById.values()) };
}

/** Weighted LIS. A contiguous matched span is either kept or moved as a unit. */
function movingAlignments(alignments: Alignment[]): Set<Alignment> | undefined {
	alignments.sort((a, b) => a.oldIndex - b.oldIndex);
	if (
		!alignments.some(
			(item, i) => i > 0 && item.newIndex < alignments[i - 1].newIndex,
		)
	)
		return undefined;

	const byNew = alignments.slice().sort((a, b) => a.newIndex - b.newIndex);
	for (let i = 0; i < byNew.length; i++) byNew[i].rank = i + 1;
	const scores = new Float64Array(alignments.length + 1);
	const previous = new Int32Array(scores.length);
	const tree = new Int32Array(scores.length);
	let best = 0;
	for (let i = 1; i <= alignments.length; i++) {
		const { rank, count } = alignments[i - 1];
		let predecessor = 0;
		for (let at = rank - 1; at > 0; at -= at & -at) {
			if (scores[tree[at]] > scores[predecessor]) predecessor = tree[at];
		}
		previous[i] = predecessor;
		scores[i] = scores[predecessor] + count;
		for (let at = rank; at < tree.length; at += at & -at) {
			if (scores[i] > scores[tree[at]]) tree[at] = i;
		}
		if (scores[i] > scores[best]) best = i;
	}
	const moved = new Set(alignments);
	for (let at = best; at; at = previous[at]) moved.delete(alignments[at - 1]);
	return moved;
}

function appendChanges(
	changes: BlockChange[],
	alignment: Alignment,
	moved: boolean,
	store: NodeStore,
): void {
	const { oldIndex, newIndex } = alignment;
	if ("ref" in alignment) {
		if (!moved) return;
		let offset = 0;
		for (const entry of manifestEntries(store, alignment.ref)) {
			changes.push({
				kind: "moved",
				before: { ...entry, index: oldIndex + offset },
				after: { ...entry, index: newIndex + offset },
			});
			offset++;
		}
		return;
	}
	for (let offset = 0; offset < alignment.count; offset++) {
		const oldEntry =
			"oldPage" in alignment
				? alignment.oldPage.entries[oldIndex - alignment.oldPage.index + offset]
				: alignment.oldEntry;
		const newEntry =
			"newPage" in alignment
				? alignment.newPage.entries[newIndex - alignment.newPage.index + offset]
				: alignment.newEntry;
		if (!moved && oldEntry.hash === newEntry.hash) continue;
		const before = {
			id: oldEntry.id,
			hash: oldEntry.hash,
			index: oldIndex + offset,
		};
		const after = {
			id: newEntry.id,
			hash: newEntry.hash,
			index: newIndex + offset,
		};
		changes.push(
			oldEntry.hash !== newEntry.hash
				? { kind: "modified", before, after, moved }
				: { kind: "moved", before, after },
		);
	}
}

interface TextProfile {
	type: string;
	text: string;
	grams: Map<string, number>;
	count: number;
}

function textProfile(block: CanonicalBlock): TextProfile {
	let text = textOf(block.content);
	if (block.type === "code" && typeof block.props.code === "string")
		text = block.props.code;
	const rows = tableRows(block);
	if (rows) {
		text = rows
			.map((row) => row.map((cell) => textOf(cell)).join("\t"))
			.join("\n");
	}
	const grams = new Map<string, number>();
	let previous = "";
	let count = 0;
	for (const character of text) {
		if (previous) {
			const gram = previous + character;
			grams.set(gram, (grams.get(gram) ?? 0) + 1);
			count++;
		}
		previous = character;
	}
	return { type: block.type, text, grams, count };
}

function similarity(before: TextProfile, after: TextProfile): number {
	if (before.type !== after.type || !before.text || !after.text) return 0;
	if (before.text === after.text) return 1;
	if (!before.count || !after.count) return 0;
	let shared = 0;
	for (const [gram, count] of before.grams)
		shared += Math.min(count, after.grams.get(gram) ?? 0);
	return (2 * shared) / (before.count + after.count);
}

function pairUnmatched(
	changes: BlockChange[],
	removed: BlockLocation[],
	added: BlockLocation[],
	options: DiffOptions,
): void {
	const maxDistance = options.maxPairDistance ?? 16;
	const threshold = options.similarityThreshold ?? 0.75;
	const paired = new Set<BlockLocation>();
	const matchedOld = new Set<BlockLocation>();
	const profiles = new Map<string, TextProfile | undefined>();
	const loadProfile = (hash: string) => {
		if (!profiles.has(hash)) {
			const block = options.loadBlock?.(hash);
			profiles.set(hash, block && textProfile(block));
		}
		return profiles.get(hash);
	};
	// First reserve exact hashes so approximate matches cannot consume them.
	for (const exact of options.loadBlock ? [true, false] : [true]) {
		let first = 0;
		for (const before of removed) {
			if (matchedOld.has(before)) continue;
			while (
				first < added.length &&
				added[first].index < before.index - maxDistance
			)
				first++;
			let match: BlockLocation | undefined;
			let bestScore = 0;
			for (
				let i = first;
				i < added.length && added[i].index <= before.index + maxDistance;
				i++
			) {
				const candidate = added[i];
				if (paired.has(candidate)) continue;
				let score = 0;
				if (exact) score = before.hash === candidate.hash ? 1 : 0;
				else {
					const left = loadProfile(before.hash);
					const right = loadProfile(candidate.hash);
					if (left && right) score = similarity(left, right);
				}
				if ((!exact && score < threshold) || score <= 0 || score < bestScore)
					continue;
				if (
					match &&
					score === bestScore &&
					Math.abs(candidate.index - before.index) >=
						Math.abs(match.index - before.index)
				)
					continue;
				match = candidate;
				bestScore = score;
			}
			if (!match) continue;
			paired.add(match);
			matchedOld.add(before);
			changes.push(
				exact
					? { kind: "moved", before, after: match }
					: { kind: "modified", before, after: match, moved: false },
			);
		}
	}
	for (const before of removed)
		if (!matchedOld.has(before)) changes.push({ kind: "removed", before });
	for (const after of added)
		if (!paired.has(after)) changes.push({ kind: "added", after });
}

/** Compare roots from the same node store, loading only changed or moved pages. */
export function diffManifests(
	store: NodeStore,
	before: ManifestRef,
	after: ManifestRef,
	options: DiffOptions = {},
): BlockChange[] {
	if (before.hash === after.hash) return [];
	const { oldLeaves, newLeaves, alignments } = compareTrees(
		store,
		before,
		after,
	);
	const { removed, added } = alignChangedLeaves(
		oldLeaves,
		newLeaves,
		alignments,
	);
	const moved = movingAlignments(alignments);
	const changes: BlockChange[] = [];
	for (const alignment of alignments)
		appendChanges(changes, alignment, moved?.has(alignment) ?? false, store);
	pairUnmatched(changes, removed, added, options);
	changes.sort(
		(a, b) =>
			("after" in a ? a.after.index : a.before.index) -
			("after" in b ? b.after.index : b.before.index),
	);
	return changes;
}
