import type { ManifestNode, ManifestRef } from "@yumg/yueditor/versions";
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
import {
	parseCreate,
	parsePatch,
	type VersionRecord,
	VersionService,
} from "./versions.js";

const DAY = 24 * 60 * 60 * 1000;

export const DEFAULT_POLICY: Policy = {
	maxPushBytes: 4 << 20,
	maxChangesPerPush: 5000,
	maxBlockBytes: 512 << 10,
	maxPullLimit: 2000,
	tombstoneMs: 30 * DAY,
	pushRecordMs: 7 * DAY,
	autoEvery: 30 * 60 * 1000,
	safePointBlocks: 200,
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
	/** Version history; methods throw `unsupported` when the `versions` option is off. */
	readonly versions: {
		list(
			ctx: C,
			docId: string,
			options?: { before?: string; limit?: number },
		): Promise<VersionRecord[]>;
		/**
		 * Save the server's current document. Body: `{ name?, note? }`, or
		 * `{ trigger }` for an automatic version (a client's idle save or safe point).
		 */
		create(ctx: C, docId: string, body: unknown): Promise<VersionRecord>;
		get(ctx: C, docId: string, versionId: string): Promise<VersionRecord>;
		/** Body: `{ name?, note?, pinned? }`; empty text clears a field. */
		update(
			ctx: C,
			docId: string,
			versionId: string,
			body: unknown,
		): Promise<VersionRecord>;
		remove(ctx: C, docId: string, versionId: string): Promise<void>;
		/** Body: `{ ids: string[] }` (at most 20). */
		manifests(
			ctx: C,
			docId: string,
			body: unknown,
		): Promise<{ roots: ManifestRef[]; nodes: Record<string, ManifestNode> }>;
		/**
		 * Make the document match a version, as one ordinary commit that other
		 * clients pull like any edit. The state before is saved first.
		 */
		restore(
			ctx: C,
			docId: string,
			versionId: string,
		): Promise<{ cursor: string }>;
		/** Body: `{ hashes: string[] }`. */
		blocks(
			ctx: C,
			docId: string,
			body: unknown,
		): Promise<{ blocks: Record<string, unknown> }>;
	};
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

	const versions = options.versions
		? new VersionService(options.versions, now)
		: null;

	function versionService(): VersionService {
		if (!versions)
			throw new ServerCoreError(
				"unsupported",
				"Versions are not enabled on this server",
			);
		return versions;
	}

	/** Save an automatic version of the current state; failures are reported, not thrown. */
	async function autoVersion(
		ctx: C,
		docId: string,
		trigger: "interval" | "before-bulk" | "before-restore",
	): Promise<void> {
		try {
			const doc = await getDocument(docId);
			if (!doc || !versions) return;
			const who = options.identify?.(ctx);
			await versions.create(docId, doc, {
				kind: "auto",
				trigger,
				contributors: who ? [who] : [],
			});
		} catch (error) {
			reportError(error);
		}
	}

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
		const [read, write, create, version, deleteVersion] = await Promise.all([
			can(ctx, docId, "read"),
			can(ctx, docId, "write"),
			can(ctx, docId, "create"),
			versions ? can(ctx, docId, "version") : false,
			versions ? can(ctx, docId, "version.delete") : false,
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
			features: {
				versions: versions !== null,
				restore: versions !== null,
				events: false,
			},
			can: { read, write, create, version, deleteVersion },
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
			if (versions && headRev > 0 && writes.length > limits.safePointBlocks) {
				await autoVersion(ctx, docId, "before-bulk");
			}
			const committed = await storage.commit(docId, {
				expectRev: headRev,
				rev,
				now: at,
				blocks: writes,
				push: { pushId: request.pushId, digest, at, response },
			});
			if (!committed) continue;
			if (versions) {
				const latest = await versions.latest(docId).catch(() => undefined);
				if (!latest || at - latest.createdAt >= limits.autoEvery) {
					await autoVersion(ctx, docId, "interval");
				}
			}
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
		if (versions) await versions.collectGarbage(docId);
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
			return storage
				.deleteDocument(docId)
				.then(() => options.versions?.remove?.(docId));
		},
		maintenance,
		versions: {
			async list(ctx, docId, query = {}) {
				checkDocId(docId);
				await require(ctx, docId, "read");
				const limit =
					query.limit === undefined
						? 50
						: Math.max(1, Math.min(200, Math.floor(query.limit)));
				return versionService().list(docId, { before: query.before, limit });
			},
			async create(ctx, docId, body) {
				checkDocId(docId);
				await require(ctx, docId, "version");
				const service = versionService();
				const info = parseCreate(body);
				const doc = await getDocument(docId);
				if (!doc)
					throw new ServerCoreError("not-found", "The document does not exist");
				const who = options.identify?.(ctx);
				return service.create(docId, doc, {
					kind: info.trigger ? "auto" : "manual",
					...info,
					contributors: who ? [who] : [],
				});
			},
			async get(ctx, docId, versionId) {
				checkDocId(docId);
				await require(ctx, docId, "read");
				const version = await versionService().get(docId, versionId);
				if (!version) throw new ServerCoreError("not-found", "No such version");
				return version;
			},
			async update(ctx, docId, versionId, body) {
				checkDocId(docId);
				await require(ctx, docId, "version");
				const updated = await versionService().update(
					docId,
					versionId,
					parsePatch(body),
				);
				if (!updated) throw new ServerCoreError("not-found", "No such version");
				return updated;
			},
			async remove(ctx, docId, versionId) {
				checkDocId(docId);
				await require(ctx, docId, "version.delete");
				await versionService().remove(docId, versionId);
			},
			async manifests(ctx, docId, body) {
				checkDocId(docId);
				await require(ctx, docId, "read");
				const service = versionService();
				const ids = (body as { ids?: unknown } | null)?.ids;
				if (
					!Array.isArray(ids) ||
					ids.length === 0 ||
					ids.length > 20 ||
					!ids.every((id) => typeof id === "string")
				) {
					badRequest("ids must be 1–20 version ids");
				}
				try {
					return await service.manifests(docId, ids as string[]);
				} catch {
					throw new ServerCoreError("not-found", "No such version");
				}
			},
			async restore(ctx, docId, versionId) {
				checkDocId(docId);
				await require(ctx, docId, "write");
				await require(ctx, docId, "version");
				const service = versionService();
				let target: Block[];
				try {
					target = await service.content(docId, versionId);
				} catch {
					throw new ServerCoreError("not-found", "No such version");
				}
				await autoVersion(ctx, docId, "before-restore");
				for (let attempt = 0; attempt < 4; attempt++) {
					const doc = await getDocument(docId);
					if (!doc)
						throw new ServerCoreError(
							"not-found",
							"The document does not exist",
						);
					const changes = await restoreChanges(doc.blocks, target);
					const response = await push(ctx, docId, {
						v: PROTOCOL_VERSION,
						model: BLOCKS_MODEL,
						pushId: `restore:${crypto.randomUUID()}`,
						base: doc.cursor,
						changes,
					});
					if (response.status === "ok") return { cursor: response.cursor };
				}
				throw new ServerCoreError(
					"conflict",
					"The document kept changing; try again",
				);
			},
			async blocks(ctx, docId, body) {
				checkDocId(docId);
				await require(ctx, docId, "read");
				const service = versionService();
				const hashes = (body as { hashes?: unknown } | null)?.hashes;
				const max = policy(docId).maxChangesPerPush;
				if (
					!Array.isArray(hashes) ||
					hashes.length > max ||
					!hashes.every(
						(h) => typeof h === "string" && /^[0-9a-f]{32}$/.test(h),
					)
				) {
					badRequest(`hashes must be at most ${max} block hashes`);
				}
				return { blocks: await service.blocks(docId, hashes as string[]) };
			},
		},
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

/** Changes that turn `current` into `target`, moving as few blocks as possible. */
async function restoreChanges(
	current: readonly Block[],
	target: readonly Block[],
): Promise<PushChange[]> {
	const position = new Map<string, number>();
	for (const [index, block] of current.entries()) position.set(block.id, index);
	const hashes = new Map<string, string>();
	await Promise.all(
		current.map(async (block) => hashes.set(block.id, await hashBlock(block))),
	);
	const wanted = new Set(target.map((block) => block.id));
	// Blocks on the longest run already in order stay where they are.
	const kept = longestIncreasing(
		target.flatMap((block) => (position.has(block.id) ? [block.id] : [])),
		(id) => position.get(id) as number,
	);
	const changes: PushChange[] = [];
	let previous: string | null = null;
	for (const block of target) {
		const baseHash = hashes.get(block.id);
		const changed =
			baseHash === undefined || baseHash !== (await hashBlock(block));
		const after = kept.has(block.id) ? undefined : previous;
		if (changed) {
			changes.push(
				after === undefined
					? { op: "put", id: block.id, block, baseHash: baseHash ?? null }
					: {
							op: "put",
							id: block.id,
							block,
							baseHash: baseHash ?? null,
							after,
						},
			);
		} else if (after !== undefined) {
			changes.push({ op: "move", id: block.id, after });
		}
		previous = block.id;
	}
	for (const block of current) {
		if (!wanted.has(block.id)) {
			changes.push({
				op: "delete",
				id: block.id,
				baseHash: hashes.get(block.id) as string,
			});
		}
	}
	return changes;
}

function longestIncreasing(
	ids: readonly string[],
	rank: (id: string) => number,
): Set<string> {
	const tails: number[] = [];
	const parent = new Array<number>(ids.length).fill(-1);
	for (let i = 0; i < ids.length; i++) {
		const value = rank(ids[i]);
		let lo = 0;
		let hi = tails.length;
		while (lo < hi) {
			const mid = (lo + hi) >> 1;
			if (rank(ids[tails[mid]]) < value) lo = mid + 1;
			else hi = mid;
		}
		if (lo > 0) parent[i] = tails[lo - 1];
		tails[lo] = i;
	}
	const kept = new Set<string>();
	for (
		let i = tails.length ? tails[tails.length - 1] : -1;
		i >= 0;
		i = parent[i]
	)
		kept.add(ids[i]);
	return kept;
}
