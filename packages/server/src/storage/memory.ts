import type {
	Commit,
	DocHead,
	DocStore,
	PurgeOptions,
	PushRecord,
	ScanQuery,
	StoredBlock,
} from "../types.js";

interface MemoryDoc {
	head: DocHead;
	rows: Map<string, StoredBlock>;
	pushes: Map<string, PushRecord>;
	/** Rows sorted by (key, id), rebuilt lazily after writes. */
	sorted: StoredBlock[] | null;
}

function compare(
	a: { key: string; id: string },
	b: { key: string; id: string },
): number {
	if (a.key !== b.key) return a.key < b.key ? -1 : 1;
	if (a.id !== b.id) return a.id < b.id ? -1 : 1;
	return 0;
}

/**
 * A `DocStore` in memory, for tests, demos and single-process prototypes.
 * Values are copied in and out, so callers cannot change stored state.
 */
export function createMemoryStorage(): DocStore {
	const docs = new Map<string, MemoryDoc>();

	function sorted(doc: MemoryDoc): StoredBlock[] {
		doc.sorted ??= [...doc.rows.values()].sort(compare);
		return doc.sorted;
	}

	return {
		async head(docId) {
			const doc = docs.get(docId);
			return doc ? { ...doc.head } : null;
		},

		async blocks(docId, ids) {
			const doc = docs.get(docId);
			if (!doc) return [];
			const rows: StoredBlock[] = [];
			for (const id of new Set(ids)) {
				const row = doc.rows.get(id);
				if (row) rows.push(structuredClone(row));
			}
			return rows;
		},

		async scan(docId, query: ScanQuery) {
			const doc = docs.get(docId);
			if (!doc) return [];
			const rows = sorted(doc);
			let start = 0;
			if (query.after) {
				// First row strictly after the (key, id) position.
				let lo = 0;
				let hi = rows.length;
				while (lo < hi) {
					const mid = (lo + hi) >>> 1;
					if (compare(rows[mid], query.after) <= 0) lo = mid + 1;
					else hi = mid;
				}
				start = lo;
			}
			const out: StoredBlock[] = [];
			for (let i = start; i < rows.length && out.length < query.limit; i++) {
				const row = rows[i];
				if (row.rev <= query.sinceRev) continue;
				if (query.upToRev !== null && row.rev > query.upToRev) continue;
				if (!query.includeDeleted && row.block === null) continue;
				out.push(structuredClone(row));
			}
			return out;
		},

		async getPush(docId, pushId) {
			const record = docs.get(docId)?.pushes.get(pushId);
			return record ? structuredClone(record) : null;
		},

		async commit(docId, commit: Commit) {
			const doc = docs.get(docId);
			if ((doc?.head.rev ?? 0) !== commit.expectRev) return false;
			const target: MemoryDoc = doc ?? {
				head: { rev: 0, horizon: 0, updatedAt: commit.now },
				rows: new Map(),
				pushes: new Map(),
				sorted: null,
			};
			for (const row of commit.blocks)
				target.rows.set(row.id, structuredClone(row));
			if (commit.push)
				target.pushes.set(commit.push.pushId, structuredClone(commit.push));
			target.head = { ...target.head, rev: commit.rev, updatedAt: commit.now };
			target.sorted = null;
			docs.set(docId, target);
			return true;
		},

		async purge(docId, options: PurgeOptions) {
			const doc = docs.get(docId);
			if (!doc) return { horizon: 0 };
			let horizon = doc.head.horizon;
			for (const [id, row] of doc.rows) {
				if (row.block === null && row.updatedAt < options.tombstonesBefore) {
					horizon = Math.max(horizon, row.rev);
					doc.rows.delete(id);
					doc.sorted = null;
				}
			}
			for (const [id, record] of doc.pushes) {
				if (record.at < options.pushesBefore) doc.pushes.delete(id);
			}
			doc.head = { ...doc.head, horizon };
			return { horizon };
		},

		async deleteDocument(docId) {
			docs.delete(docId);
		},
	};
}
