import type { ManifestEntry, ManifestSplice } from "../manifest";

const MAX_CHANGED_ENTRIES = 256;
const LOOKAHEAD = 16;

export interface SnapshotSplice extends ManifestSplice {
	/** Start of the inserted entries in the new snapshot. */
	readonly newIndex: number;
}

/**
 * Align nearby ID boundaries in a mostly unchanged snapshot. Return undefined
 * when rebuilding costs less than searching for a sparse alignment.
 */
export function sparseManifestSplices(
	before: readonly ManifestEntry[],
	after: readonly ManifestEntry[],
): SnapshotSplice[] | undefined {
	const splices: SnapshotSplice[] = [];
	let changed = 0;
	let oldIndex = 0;
	let newIndex = 0;
	while (oldIndex < before.length || newIndex < after.length) {
		const oldEntry = before[oldIndex];
		const newEntry = after[newIndex];
		if (oldEntry && newEntry && oldEntry.id === newEntry.id) {
			if (oldEntry.hash !== newEntry.hash) {
				changed++;
				splices.push({
					index: oldIndex,
					deleteCount: 1,
					insert: [newEntry],
					newIndex,
				});
			}
			oldIndex++;
			newIndex++;
		} else {
			let remove = before.length - oldIndex;
			let insert = after.length - newIndex;
			if (oldEntry && newEntry) {
				const oldLimit = Math.min(LOOKAHEAD, remove - 1);
				const newLimit = Math.min(LOOKAHEAD, insert - 1);
				outer: for (let gap = 1; gap <= oldLimit + newLimit; gap++) {
					for (
						let left = Math.max(0, gap - newLimit);
						left <= Math.min(gap, oldLimit);
						left++
					) {
						const right = gap - left;
						if (before[oldIndex + left].id !== after[newIndex + right].id)
							continue;
						remove = left;
						insert = right;
						break outer;
					}
				}
			}
			changed += Math.max(remove, insert);
			if (changed > MAX_CHANGED_ENTRIES) return undefined;
			splices.push({
				index: oldIndex,
				deleteCount: remove,
				insert: after.slice(newIndex, newIndex + insert),
				newIndex,
			});
			oldIndex += remove;
			newIndex += insert;
		}
		if (changed > MAX_CHANGED_ENTRIES) return undefined;
	}
	return splices;
}
