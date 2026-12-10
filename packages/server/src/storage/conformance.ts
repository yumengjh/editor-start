import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { DocStore, PushRecord, ScanQuery, StoredBlock } from "../types.js";

const now = 1_800_000_000_000;
const docId = "doc ' 文";
const allRows: ScanQuery = {
	sinceRev: -1,
	upToRev: null,
	after: null,
	includeDeleted: true,
	limit: 100,
};

function block(
	id: string,
	key: string,
	rev: number,
	updatedAt = now + rev,
): StoredBlock {
	return {
		id,
		key,
		block: {
			id,
			type: "text",
			props: {},
			content: [{ text: `Block ${id} at revision ${rev}` }],
		},
		hash: `hash-${id}-${rev}`,
		rev,
		updatedAt,
	};
}

function tombstone(row: StoredBlock): StoredBlock {
	return { ...row, block: null, hash: null };
}

function pushRecord(pushId: string, at: number): PushRecord {
	return {
		pushId,
		digest: `digest-${pushId}`,
		at,
		response: {
			status: "ok",
			cursor: "cursor",
			changes: [{ id: "gone", deleted: true }],
			keys: { kept: "a0" },
			pull: true,
		},
	};
}

export function describeDocStore(
	name: string,
	create: () => Promise<{ store: DocStore; close?(): Promise<void> | void }>,
): void {
	describe(name, () => {
		let store: DocStore;
		let close: (() => Promise<void> | void) | undefined;

		beforeEach(async () => {
			const fixture = await create();
			store = fixture.store;
			close = fixture.close?.bind(fixture);
		});

		afterEach(async () => {
			await close?.();
			close = undefined;
		});

		it("has no head, blocks or push records before the first commit", async () => {
			expect(await store.head(docId)).toBeNull();
			expect(await store.blocks(docId, ["a"])).toEqual([]);
			expect(await store.scan(docId, allRows)).toEqual([]);
			expect(await store.getPush(docId, "first")).toBeNull();
		});

		it("creates a head and its first block", async () => {
			const row = block("a", "a0", 1);
			expect(
				await store.commit(docId, {
					expectRev: 0,
					rev: 1,
					now: row.updatedAt,
					blocks: [row],
				}),
			).toBe(true);
			expect(await store.head(docId)).toEqual({
				rev: 1,
				horizon: 0,
				updatedAt: row.updatedAt,
			});
			expect(await store.blocks(docId, ["missing", "a"])).toEqual([row]);
			expect(await store.blocks(docId, [])).toEqual([]);
		});

		it("leaves a missing document untouched on a failed compare-and-swap", async () => {
			const row = block("a", "a0", 2);
			const push = pushRecord("rejected", row.updatedAt);
			expect(
				await store.commit(docId, {
					expectRev: 1,
					rev: 2,
					now: row.updatedAt,
					blocks: [row],
					push,
				}),
			).toBe(false);
			expect(await store.head(docId)).toBeNull();
			expect(await store.blocks(docId, [row.id])).toEqual([]);
			expect(await store.getPush(docId, push.pushId)).toBeNull();
		});

		it("leaves an existing document and its push records untouched on a stale commit", async () => {
			const row = block("a", "a0", 1);
			const push = pushRecord("first", row.updatedAt);
			await store.commit(docId, {
				expectRev: 0,
				rev: 1,
				now: row.updatedAt,
				blocks: [row],
				push,
			});
			const newer = block("a", "b00", 2);
			const rejected = pushRecord("rejected", newer.updatedAt);
			expect(
				await store.commit(docId, {
					expectRev: 0,
					rev: 2,
					now: newer.updatedAt,
					blocks: [newer],
					push: rejected,
				}),
			).toBe(false);
			expect(await store.head(docId)).toEqual({
				rev: 1,
				horizon: 0,
				updatedAt: row.updatedAt,
			});
			expect(await store.blocks(docId, [row.id])).toEqual([row]);
			expect(await store.getPush(docId, push.pushId)).toEqual(push);
			expect(await store.getPush(docId, rejected.pushId)).toBeNull();
		});

		it.each([
			0, 1,
		])("allows one concurrent commit from revision %i", async (expectRev) => {
			if (expectRev === 1) {
				await store.commit(docId, { expectRev: 0, rev: 1, now, blocks: [] });
			}
			const rev = expectRev + 1;
			const attempts = ["a", "b"].map((id) => {
				const row = block(id, "a0", rev);
				return { row, push: pushRecord(id, row.updatedAt) };
			});
			const outcomes = await Promise.all(
				attempts.map(({ row, push }) =>
					store.commit(docId, {
						expectRev,
						rev,
						now: row.updatedAt,
						blocks: [row],
						push,
					}),
				),
			);
			expect(outcomes.filter(Boolean)).toHaveLength(1);
			const winner = attempts[outcomes.indexOf(true)];
			const loser = attempts[outcomes.indexOf(false)];
			expect(await store.head(docId)).toEqual({
				rev,
				horizon: 0,
				updatedAt: winner.row.updatedAt,
			});
			expect(await store.scan(docId, allRows)).toEqual([winner.row]);
			expect(await store.getPush(docId, winner.push.pushId)).toEqual(
				winner.push,
			);
			expect(await store.getPush(docId, loser.push.pushId)).toBeNull();
		});

		it("upserts content, hash, revision, time and sort key", async () => {
			const first = block("a", "a0", 1);
			const next = block("a", "a0V", 2);
			await store.commit(docId, {
				expectRev: 0,
				rev: 1,
				now: first.updatedAt,
				blocks: [first],
			});
			expect(
				await store.commit(docId, {
					expectRev: 1,
					rev: 2,
					now: next.updatedAt,
					blocks: [next],
				}),
			).toBe(true);
			expect(await store.scan(docId, allRows)).toEqual([next]);
		});

		it("keeps the key and revision when a block becomes a tombstone", async () => {
			const first = block("a", "b00", 1);
			const deleted = tombstone(block(first.id, first.key, 2));
			await store.commit(docId, {
				expectRev: 0,
				rev: 1,
				now: first.updatedAt,
				blocks: [first],
			});
			await store.commit(docId, {
				expectRev: 1,
				rev: 2,
				now: deleted.updatedAt,
				blocks: [deleted],
			});
			expect(await store.blocks(docId, [first.id])).toEqual([deleted]);
			expect(
				await store.scan(docId, { ...allRows, includeDeleted: false }),
			).toEqual([]);
		});

		it("orders by binary key and id, and combines revision, cursor, deletion and limit filters", async () => {
			const upper = block("upper", "Zz", 1);
			const tieUpper = block("A", "a0", 1);
			const tieLower = block("a", "a0", 2);
			const middle = block("middle", "a0V", 2);
			const deleted = tombstone(block("deleted", "b00", 2));
			const last = block("last", "z9", 3);
			await store.commit(docId, {
				expectRev: 0,
				rev: 1,
				now: now + 1,
				blocks: [tieUpper, upper, block(deleted.id, deleted.key, 1)],
			});
			await store.commit(docId, {
				expectRev: 1,
				rev: 2,
				now: now + 2,
				blocks: [deleted, middle, tieLower],
			});
			await store.commit(docId, {
				expectRev: 2,
				rev: 3,
				now: now + 3,
				blocks: [last],
			});

			const after = { key: tieUpper.key, id: tieUpper.id };
			expect(await store.scan(docId, allRows)).toEqual([
				upper,
				tieUpper,
				tieLower,
				middle,
				deleted,
				last,
			]);
			expect(await store.scan(docId, { ...allRows, sinceRev: 1 })).toEqual([
				tieLower,
				middle,
				deleted,
				last,
			]);
			expect(await store.scan(docId, { ...allRows, upToRev: 2 })).toEqual([
				upper,
				tieUpper,
				tieLower,
				middle,
				deleted,
			]);
			expect(await store.scan(docId, { ...allRows, after })).toEqual([
				tieLower,
				middle,
				deleted,
				last,
			]);
			expect(
				await store.scan(docId, { ...allRows, includeDeleted: false }),
			).toEqual([upper, tieUpper, tieLower, middle, last]);
			expect(await store.scan(docId, { ...allRows, limit: 2 })).toEqual([
				upper,
				tieUpper,
			]);
			expect(await store.scan(docId, { ...allRows, limit: 0 })).toEqual([]);
			expect(
				await store.scan(docId, {
					...allRows,
					sinceRev: 1,
					upToRev: 2,
					after,
					includeDeleted: false,
					limit: 3,
				}),
			).toEqual([tieLower, middle]);
			expect(
				await store.scan(docId, {
					...allRows,
					sinceRev: 1,
					upToRev: 2,
					after,
					includeDeleted: false,
					limit: 1,
				}),
			).toEqual([tieLower]);
		});

		it("looks up more than 500 ids and omits missing ids", async () => {
			const rows = Array.from({ length: 1005 }, (_, index) =>
				block(`id-${index}`, "a0", 1),
			);
			await store.commit(docId, {
				expectRev: 0,
				rev: 1,
				now: now + 1,
				blocks: rows,
			});
			const actual = await store.blocks(docId, [
				"missing",
				...rows.map(({ id }) => id),
			]);
			expect(actual).toHaveLength(rows.length);
			expect(new Map(actual.map((row) => [row.id, row]))).toEqual(
				new Map(rows.map((row) => [row.id, row])),
			);
		});

		it("round trips a push response by value", async () => {
			const push = pushRecord("push ' 雪", now);
			await store.commit(docId, {
				expectRev: 0,
				rev: 1,
				now,
				blocks: [],
				push,
			});
			expect(await store.getPush(docId, push.pushId)).toEqual(push);
		});

		it("round trips nested runs, table cells and Unicode block content", async () => {
			const text = block("text", "a0", 1);
			const table = block("table", "a1", 1);
			text.block = {
				id: text.id,
				type: "text",
				content: [
					{
						text: "你好 🌏",
						marks: { bold: true, link: "https://example.com/雪" },
					},
				],
				props: { indent: 2 },
			};
			table.block = {
				id: table.id,
				type: "table",
				props: {
					rows: [[[{ text: "é", marks: { italic: true } }], [{ text: "雪" }]]],
				},
			};
			await store.commit(docId, {
				expectRev: 0,
				rev: 1,
				now: now + 1,
				blocks: [text, table],
			});
			expect(await store.scan(docId, allRows)).toEqual([text, table]);
		});

		it("purges by strict cutoffs and only raises the horizon", async () => {
			const live = block("live", "a0", 1, now + 100);
			const early = tombstone(block("early", "a1", 1, now + 100));
			const boundary = tombstone(block("boundary", "a2", 2, now + 400));
			const expired = tombstone(block("expired", "a3", 3, now + 200));
			const oldPush = pushRecord("old", now + 100);
			const boundaryPush = pushRecord("boundary", now + 400);
			await store.commit(docId, {
				expectRev: 0,
				rev: 1,
				now: now + 100,
				blocks: [live, early],
				push: oldPush,
			});
			await store.commit(docId, {
				expectRev: 1,
				rev: 2,
				now: now + 400,
				blocks: [boundary],
				push: boundaryPush,
			});
			await store.commit(docId, {
				expectRev: 2,
				rev: 3,
				now: now + 200,
				blocks: [expired],
			});

			expect(
				await store.purge(docId, {
					tombstonesBefore: now + 400,
					pushesBefore: now + 400,
				}),
			).toEqual({ horizon: 3 });
			expect(await store.scan(docId, allRows)).toEqual([live, boundary]);
			expect(await store.getPush(docId, oldPush.pushId)).toBeNull();
			expect(await store.getPush(docId, boundaryPush.pushId)).toEqual(
				boundaryPush,
			);
			expect(
				await store.purge(docId, {
					tombstonesBefore: now + 401,
					pushesBefore: now + 401,
				}),
			).toEqual({ horizon: 3 });
			expect(await store.scan(docId, allRows)).toEqual([live]);
			expect(await store.getPush(docId, boundaryPush.pushId)).toBeNull();
			expect(await store.head(docId)).toEqual({
				rev: 3,
				horizon: 3,
				updatedAt: now + 200,
			});
			await store.commit(docId, {
				expectRev: 3,
				rev: 4,
				now: now + 500,
				blocks: [],
			});
			expect(await store.head(docId)).toEqual({
				rev: 4,
				horizon: 3,
				updatedAt: now + 500,
			});
		});

		it("isolates documents sharing block ids and push ids when purging or deleting", async () => {
			const other = "other";
			const deleted = tombstone(block("shared", "a0", 1));
			const kept = block("kept", "a1", 1);
			const push = pushRecord("shared", now + 1);
			for (const id of [docId, other]) {
				await store.commit(id, {
					expectRev: 0,
					rev: 1,
					now: now + 1,
					blocks: [deleted, kept],
					push,
				});
			}
			await store.purge(docId, {
				tombstonesBefore: now + 2,
				pushesBefore: now + 1,
			});
			expect(await store.scan(docId, allRows)).toEqual([kept]);
			expect(await store.head(other)).toEqual({
				rev: 1,
				horizon: 0,
				updatedAt: now + 1,
			});
			expect(await store.blocks(other, [deleted.id])).toEqual([deleted]);

			await store.deleteDocument(docId);
			expect(await store.head(docId)).toBeNull();
			expect(await store.scan(docId, allRows)).toEqual([]);
			expect(await store.getPush(docId, push.pushId)).toBeNull();
			expect(await store.scan(other, allRows)).toEqual([deleted, kept]);
			expect(await store.getPush(other, push.pushId)).toEqual(push);
		});
	});
}
