import { canonicalJson, hash128, hashBlock } from "@yumg/yueditor/versions";
import {
	decodeCursor,
	decodePage,
	encodeCursor,
	encodePage,
} from "./cursor.js";
import { badRequest, ServerCoreError } from "./errors.js";
import { keyBetween, keysBetween } from "./order.js";
import {
	type Action,
	BLOCKS_MODEL,
	type Block,
	type Conflict,
	type InfoResponse,
	type Policy,
	PROTOCOL_VERSION,
	type PullResponse,
	type PushChange,
	type PushResponse,
	type RemoteChange,
	type ServerCoreOptions,
	type StoredBlock,
} from "./types.js";
import { validateBlocks, validatePush } from "./validate.js";

const DAY = 24 * 60 * 60 * 1000;

export const DEFAULT_POLICY: Policy = {
	maxPushBytes: 4 << 20,
	maxChangesPerPush: 5000,
	maxBlockBytes: 512 << 10,
	maxPullLimit: 2000,
	tombstoneMs: 30 * DAY,
	pushRecordMs: 7 * DAY,
};

/** Commit attempts before a push gives up under concurrent writers. */
const MAX_ATTEMPTS = 8;
/** Rows fetched per step while looking for the next live key. */
const NEIGHBOUR_BATCH = 16;

export interface PullOptions {
	/** Cursor from the last pull or push; empty or omitted for a first load. */
	since?: string;
	/** `next` from the previous page. */
	page?: string;
	limit?: number;
}

export interface ServerCore<C> {
	readonly policy: (docId: string) => Policy;
	info(ctx: C, docId: string): Promise<InfoResponse>;
	pull(ctx: C, docId: string, options?: PullOptions): Promise<PullResponse>;
	/** `body` is the parsed JSON request; it is validated here. */
	push(ctx: C, docId: string, body: unknown): Promise<PushResponse>;
	/** Create a document from existing blocks (host use, no authorization). */
	importDocument(
		docId: string,
		blocks: readonly Block[],
	): Promise<{ cursor: string }>;
	/** The current blocks in document order (host use, no authorization). */
	getDocument(
		docId: string,
	): Promise<{ cursor: string; blocks: Block[] } | null>;
	deleteDocument(docId: string): Promise<void>;
	/** Purge expired tombstones and push records. Call from a scheduled job if you have one. */
	maintenance(docId: string): Promise<void>;
}

function toRemote(row: StoredBlock): RemoteChange {
	return row.block === null || row.hash === null
		? { id: row.id, deleted: true }
		: { id: row.id, key: row.key, block: row.block, hash: row.hash };
}

function isLive(
	row: StoredBlock | undefined,
): row is StoredBlock & { block: Block; hash: string } {
	return row !== undefined && row.block !== null;
}

export function createServerCore<C>(
	options: ServerCoreOptions<C>,
): ServerCore<C> {
	const { storage } = options;
	const now = options.now ?? Date.now;
	const reportError =
		options.onError ?? ((error) => console.error("yueditor-server:", error));

	const policy = (docId: string): Policy => ({
		...DEFAULT_POLICY,
		...options.policy,
		...options.policyFor?.(docId),
	});

	async function can(ctx: C, docId: string, action: Action): Promise<boolean> {
		return (await options.authorize(ctx, docId, action)) === true;
	}

	async function require(ctx: C, docId: string, action: Action): Promise<void> {
		if (!(await can(ctx, docId, action))) {
			throw new ServerCoreError(
				"forbidden",
				`Not allowed to ${action} this document`,
			);
		}
	}

	function checkDocId(docId: string): void {
		if (typeof docId !== "string" || docId.length === 0 || docId.length > 256) {
			badRequest("docId must be a string of 1–256 characters");
		}
	}

	/** Changes in `(since, upTo]`, or `null` when there are more than `limit`. */
	async function changesBetween(
		docId: string,
		since: number,
		upTo: number,
		limit: number,
		skip: ReadonlySet<string>,
	): Promise<RemoteChange[] | null> {
		if (upTo <= since) return [];
		const rows = await storage.scan(docId, {
			sinceRev: since,
			upToRev: upTo,
			after: null,
			includeDeleted: true,
			limit: limit + 1,
		});
		if (rows.length > limit) return null;
		return rows.filter((row) => !skip.has(row.id)).map(toRemote);
	}

	/**
	 * The smallest live key greater than `prev`, ignoring blocks this push
	 * repositions (their stored keys are stale) and including keys it assigned.
	 */
	async function nextKey(
		docId: string,
		prev: string | null,
		placed: ReadonlyMap<string, string>,
	): Promise<string | null> {
		let best: string | null = null;
		for (const key of placed.values()) {
			if ((prev === null || key > prev) && (best === null || key < best))
				best = key;
		}
		let after = prev === null ? null : { key: prev, id: "" };
		for (;;) {
			const rows = await storage.scan(docId, {
				sinceRev: -1,
				upToRev: null,
				after,
				includeDeleted: false,
				limit: NEIGHBOUR_BATCH,
			});
			for (const row of rows) {
				if (prev !== null && row.key <= prev) continue;
				if (placed.has(row.id)) continue;
				if (best !== null && row.key >= best) return best;
				return row.key;
			}
			if (rows.length < NEIGHBOUR_BATCH) return best;
			const last = rows[rows.length - 1];
			if (best !== null && last.key >= best) return best;
			after = { key: last.key, id: last.id };
		}
	}

	async function info(ctx: C, docId: string): Promise<InfoResponse> {
		checkDocId(docId);
		const [read, write, create] = await Promise.all([
			can(ctx, docId, "read"),
			can(ctx, docId, "write"),
			can(ctx, docId, "create"),
		]);
		if (!read)
			throw new ServerCoreError(
				"forbidden",
				"Not allowed to read this document",
			);
		const head = await storage.head(docId);
		const { maxPushBytes, maxChangesPerPush, maxBlockBytes, maxPullLimit } =
			policy(docId);
		return {
			protocol: PROTOCOL_VERSION,
			model: BLOCKS_MODEL,
			exists: head !== null,
			limits: { maxPushBytes, maxChangesPerPush, maxBlockBytes, maxPullLimit },
			features: { versions: false, restore: false, events: false },
			can: { read, write, create },
		};
	}

	async function pull(
		ctx: C,
		docId: string,
		request: PullOptions = {},
	): Promise<PullResponse> {
		checkDocId(docId);
		await require(ctx, docId, "read");
		const max = policy(docId).maxPullLimit;
		const limit = Math.max(1, Math.min(max, Math.floor(request.limit ?? max)));
		const token = request.page ? decodePage(request.page) : null;
		const since = token ? token.since : decodeCursor(request.since ?? "");
		const head = await storage.head(docId);
		if (head === null)
			return { exists: false, cursor: encodeCursor(0), changes: [] };

		let state: {
			reset: boolean;
			since: number;
			upTo: number;
			after: { key: string; id: string } | null;
		};
		if (token) {
			state = token;
		} else {
			// A first load, a cursor older than the purged tombstones, or a cursor
			// from before the document was deleted and recreated: send everything.
			const reset = since === 0 || since < head.horizon || since > head.rev;
			state = { reset, since, upTo: head.rev, after: null };
		}
		const rows = await storage.scan(docId, {
			sinceRev: state.reset ? -1 : state.since,
			upToRev: state.upTo,
			after: state.after,
			includeDeleted: !state.reset,
			limit: limit + 1,
		});
		const more = rows.length > limit;
		const page = more ? rows.slice(0, limit) : rows;
		const response: PullResponse = {
			exists: true,
			changes: page.map(toRemote),
		};
		if (state.reset) response.reset = true;
		if (more) {
			const last = page[page.length - 1];
			response.next = encodePage({
				...state,
				after: { key: last.key, id: last.id },
			});
		} else {
			response.cursor = encodeCursor(state.upTo);
		}
		return response;
	}

	async function push(
		ctx: C,
		docId: string,
		body: unknown,
	): Promise<PushResponse> {
		checkDocId(docId);
		await require(ctx, docId, "write");
		const limits = policy(docId);
		const request = validatePush(body, limits);
		const base = decodeCursor(request.base);
		const digest = await hash128(canonicalJson(request));

		const recorded = await storage.getPush(docId, request.pushId);
		if (recorded) {
			if (recorded.digest === digest) return recorded.response;
			throw new ServerCoreError(
				"conflict",
				"pushId was already used for a different push",
			);
		}

		const incoming = new Map<string, string>();
		await Promise.all(
			request.changes.map(async (change) => {
				if (change.op === "put")
					incoming.set(change.id, await hashBlock(change.block));
			}),
		);
		const anchors = request.changes.flatMap((change) =>
			"after" in change && typeof change.after === "string"
				? [change.after]
				: [],
		);
		const ids = [...new Set([...request.changes.map((c) => c.id), ...anchors])];

		for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
			const head = await storage.head(docId);
			if (head === null) await require(ctx, docId, "create");
			const headRev = head?.rev ?? 0;
			const horizon = head?.horizon ?? 0;

			// The client must pull before pushing when it has never synced a
			// document that exists (its blocks would be merged in as duplicates),
			// when its base is older than purged tombstones, or when the base is
			// from a document that was deleted and recreated.
			if (
				(base === 0 && headRev > 0) ||
				base > headRev ||
				(base > 0 && base < horizon)
			) {
				return {
					status: "conflict",
					cursor: encodeCursor(headRev),
					changes: [],
					conflicts: [],
					pull: true,
				};
			}

			const rows = new Map(
				(await storage.blocks(docId, ids)).map((row) => [row.id, row]),
			);
			const conflicts: Conflict[] = [];
			for (const change of request.changes) {
				const kind = conflictOf(
					change,
					rows.get(change.id),
					incoming.get(change.id),
				);
				if (kind) {
					const row = rows.get(change.id);
					const server: RemoteChange =
						row === undefined
							? { id: change.id, deleted: true }
							: toRemote(row);
					conflicts.push({ id: change.id, kind, server });
				}
			}
			if (conflicts.length > 0) {
				const changes = await changesBetween(
					docId,
					base,
					headRev,
					limits.maxPullLimit,
					new Set(),
				);
				return changes === null
					? {
							status: "conflict",
							cursor: encodeCursor(headRev),
							changes: [],
							conflicts,
							pull: true,
						}
					: {
							status: "conflict",
							cursor: encodeCursor(headRev),
							changes,
							conflicts,
						};
			}

			const rev = headRev + 1;
			const at = now();
			const placed = new Map<string, string>();
			const writes: StoredBlock[] = [];
			for (const change of request.changes) {
				const row = rows.get(change.id);
				const reposition =
					change.op === "move"
						? isLive(row)
						: change.op === "put" &&
							(change.after !== undefined || !isLive(row));
				let key = row?.key;
				if (reposition) {
					const after = (change as { after?: string | null }).after ?? null;
					const prev =
						after === null
							? null
							: (placed.get(after) ?? rows.get(after)?.key ?? null);
					key = keyBetween(prev, await nextKey(docId, prev, placed));
					placed.set(change.id, key);
				}
				if (change.op === "delete") {
					if (!isLive(row)) continue;
					writes.push({
						id: change.id,
						key: row.key,
						block: null,
						hash: null,
						rev,
						updatedAt: at,
					});
				} else if (change.op === "move") {
					if (!isLive(row) || key === undefined) continue;
					writes.push({ ...row, key, rev, updatedAt: at });
				} else {
					const hash = incoming.get(change.id) as string;
					if (isLive(row) && row.hash === hash && key === row.key) continue;
					if (key === undefined)
						throw new Error("unreachable: put without a key");
					writes.push({
						id: change.id,
						key,
						block: change.block,
						hash,
						rev,
						updatedAt: at,
					});
				}
			}

			const written = new Set(writes.map((row) => row.id));
			// Blocks whose content this push supplied need not be sent back; a
			// moved block keeps the server's content, which the client may lack.
			const supplied = new Set(
				request.changes
					.filter((c) => c.op !== "move" && written.has(c.id))
					.map((c) => c.id),
			);
			const others = await changesBetween(
				docId,
				base,
				headRev,
				limits.maxPullLimit,
				supplied,
			);
			const keys = Object.fromEntries(
				writes
					.filter((row) => row.block !== null)
					.map((row) => [row.id, row.key]),
			);

			if (writes.length === 0) {
				return others === null
					? {
							status: "ok",
							cursor: encodeCursor(headRev),
							changes: [],
							keys,
							pull: true,
						}
					: {
							status: "ok",
							cursor: encodeCursor(headRev),
							changes: others,
							keys,
						};
			}

			const response: PushResponse =
				others === null
					? {
							status: "ok",
							cursor: encodeCursor(rev),
							changes: [],
							keys,
							pull: true,
						}
					: { status: "ok", cursor: encodeCursor(rev), changes: others, keys };
			const committed = await storage.commit(docId, {
				expectRev: headRev,
				rev,
				now: at,
				blocks: writes,
				push: { pushId: request.pushId, digest, at, response },
			});
			if (!committed) continue;
			if (options.onCommit) {
				try {
					await options.onCommit({
						docId,
						cursor: response.cursor,
						blockIds: [...written],
						ctx,
					});
				} catch (error) {
					reportError(error);
				}
			}
			return response;
		}
		throw new ServerCoreError(
			"conflict",
			"The document is busy; retry the push",
		);
	}

	async function importDocument(
		docId: string,
		blocks: readonly Block[],
	): Promise<{ cursor: string }> {
		checkDocId(docId);
		const valid = validateBlocks(blocks, policy(docId));
		if (await storage.head(docId)) {
			throw new ServerCoreError("conflict", "The document already exists");
		}
		const keys = keysBetween(null, null, valid.length);
		const at = now();
		const rows = await Promise.all(
			valid.map(async (block, index) => ({
				id: block.id,
				key: keys[index],
				block,
				hash: await hashBlock(block),
				rev: 1,
				updatedAt: at,
			})),
		);
		const ok = await storage.commit(docId, {
			expectRev: 0,
			rev: 1,
			now: at,
			blocks: rows,
		});
		if (!ok)
			throw new ServerCoreError("conflict", "The document already exists");
		return { cursor: encodeCursor(1) };
	}

	async function getDocument(
		docId: string,
	): Promise<{ cursor: string; blocks: Block[] } | null> {
		checkDocId(docId);
		const head = await storage.head(docId);
		if (head === null) return null;
		const blocks: Block[] = [];
		let after: { key: string; id: string } | null = null;
		for (;;) {
			const rows = await storage.scan(docId, {
				sinceRev: -1,
				upToRev: head.rev,
				after,
				includeDeleted: false,
				limit: 1000,
			});
			for (const row of rows) if (row.block) blocks.push(row.block);
			if (rows.length < 1000) break;
			const last = rows[rows.length - 1];
			after = { key: last.key, id: last.id };
		}
		return { cursor: encodeCursor(head.rev), blocks };
	}

	async function maintenance(docId: string): Promise<void> {
		checkDocId(docId);
		const { tombstoneMs, pushRecordMs } = policy(docId);
		const at = now();
		await storage.purge(docId, {
			tombstonesBefore: at - tombstoneMs,
			pushesBefore: at - pushRecordMs,
		});
	}

	return {
		policy,
		info,
		pull,
		push,
		importDocument,
		getDocument,
		deleteDocument: (docId) => {
			checkDocId(docId);
			return storage.deleteDocument(docId);
		},
		maintenance,
	};
}

/** The conflict table of the design: what one change meets on the server. */
function conflictOf(
	change: PushChange,
	row: StoredBlock | undefined,
	incomingHash: string | undefined,
): Conflict["kind"] | null {
	const live = isLive(row);
	switch (change.op) {
		case "put":
			if (change.baseHash === null) {
				// New on the client. Fine unless the server has a different live block
				// under the same id.
				return live && row.hash !== incomingHash ? "edit-edit" : null;
			}
			if (!live) return "edit-delete";
			return row.hash === change.baseHash || row.hash === incomingHash
				? null
				: "edit-edit";
		case "delete":
			return live && row.hash !== change.baseHash ? "delete-edit" : null;
		case "move":
			return null;
	}
}
