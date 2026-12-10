import type { Block } from "@yumg/yueditor/versions";

export type { Block };

/** Protocol version of the HTTP API. */
export const PROTOCOL_VERSION = 1;
/** The document model this core implements. A CRDT model would add another id. */
export const BLOCKS_MODEL = "blocks/v1";

// ---------------------------------------------------------------------------
// Wire format (JSON over HTTP)
// ---------------------------------------------------------------------------

/** A change the client made relative to its base. */
export type PushChange =
	| {
			op: "put";
			id: string;
			block: Block;
			/** Hash of this block in the client's base; `null` for a new block. */
			baseHash: string | null;
			/** Previous block in the client's document; required for new blocks. `null` = first. */
			after?: string | null;
	  }
	| { op: "move"; id: string; after: string | null }
	| { op: "delete"; id: string; baseHash: string };

export interface PushRequest {
	v: typeof PROTOCOL_VERSION;
	model: typeof BLOCKS_MODEL;
	/** Client-generated id; a retry with the same id and body returns the first result. */
	pushId: string;
	/** Opaque cursor of the client's base. Empty for a document the client has never synced. */
	base: string;
	changes: PushChange[];
}

/** One block's state as the server sends it. */
export type RemoteChange =
	| { id: string; key: string; block: Block; hash: string }
	| { id: string; deleted: true };

export type ConflictKind = "edit-edit" | "edit-delete" | "delete-edit";

export interface Conflict {
	id: string;
	kind: ConflictKind;
	/** The block as the server has it now (it may predate the client's cursor). */
	server: RemoteChange;
}

export type PushResponse =
	| {
			status: "ok";
			cursor: string;
			/**
			 * Changes by others between the client's base and this commit, except
			 * blocks whose content this push supplied. Apply them before `keys`.
			 */
			changes: RemoteChange[];
			/** Final sort keys of every block this push wrote (inserted, moved or edited); apply after `changes`. */
			keys: Record<string, string>;
			/** The changes since the base did not fit: pull from the old base before trusting `cursor`. */
			pull?: true;
	  }
	| {
			/**
			 * Nothing was written. With an empty `conflicts` and `pull: true` the
			 * base is unusable (never synced an existing document, too old, or from
			 * a recreated document): pull from scratch, then push again.
			 */
			status: "conflict";
			/** Server head. */
			cursor: string;
			changes: RemoteChange[];
			conflicts: Conflict[];
			pull?: true;
	  };

export interface PullResponse {
	/** Present on the last page: the cursor to keep. */
	cursor?: string;
	/** Present when more pages follow: pass it back as `page`. */
	next?: string;
	/** The client's cursor was too old: replace the whole document with these blocks (all pages). */
	reset?: true;
	/** `false` when the document has never been written. */
	exists: boolean;
	changes: RemoteChange[];
}

export interface Limits {
	maxPushBytes: number;
	maxChangesPerPush: number;
	maxBlockBytes: number;
	maxPullLimit: number;
}

export interface InfoResponse {
	protocol: typeof PROTOCOL_VERSION;
	model: typeof BLOCKS_MODEL;
	exists: boolean;
	limits: Limits;
	features: { versions: boolean; restore: boolean; events: boolean };
	can: {
		read: boolean;
		write: boolean;
		create: boolean;
		version: boolean;
		deleteVersion: boolean;
	};
}

export type ErrorCode =
	| "bad-request"
	| "unauthenticated"
	| "forbidden"
	| "not-found"
	| "too-large"
	| "conflict"
	| "unsupported"
	| "internal";

export interface ErrorResponse {
	error: { code: ErrorCode; message: string };
}

// ---------------------------------------------------------------------------
// Storage (implemented by memory, SQL, or the host)
// ---------------------------------------------------------------------------

/** One block row. A tombstone has `block` and `hash` set to `null` and keeps its key. */
export interface StoredBlock {
	id: string;
	/** Fractional-index sort key. Compare with plain code-unit order (SQL: binary / "C" collation). */
	key: string;
	block: Block | null;
	hash: string | null;
	/** Commit sequence that last wrote this row. */
	rev: number;
	/** Milliseconds since epoch of that commit. */
	updatedAt: number;
}

export interface DocHead {
	/** Latest commit sequence; 0 before the first commit. */
	rev: number;
	/** Tombstones with `rev <= horizon` may have been purged. */
	horizon: number;
	updatedAt: number;
}

export interface PushRecord {
	pushId: string;
	/** Hash of the request body, to tell a retry from a reused id. */
	digest: string;
	at: number;
	response: PushResponse;
}

export interface ScanQuery {
	/** Only rows with `rev > sinceRev`. Use -1 for all rows. */
	sinceRev: number;
	/** Only rows with `rev <= upToRev`; `null` = no upper bound. */
	upToRev: number | null;
	/** Rows strictly after this `(key, id)` position; `null` = from the start. */
	after: { key: string; id: string } | null;
	includeDeleted: boolean;
	limit: number;
}

export interface Commit {
	/** Apply only if the head's rev still equals this (0 for a new document). */
	expectRev: number;
	rev: number;
	now: number;
	/** Rows to upsert, all with `rev` equal to `Commit.rev`. */
	blocks: StoredBlock[];
	push?: PushRecord;
}

export interface PurgeOptions {
	/** Delete tombstones last written before this time (ms). */
	tombstonesBefore: number;
	/** Delete push records created before this time (ms). */
	pushesBefore: number;
}

/**
 * The storage a document server needs. All methods are per document; a
 * document exists once its first commit succeeded.
 */
export interface DocStore {
	head(docId: string): Promise<DocHead | null>;
	/** Rows (tombstones included) for the given ids, in any order; missing ids are left out. */
	blocks(docId: string, ids: readonly string[]): Promise<StoredBlock[]>;
	/** Rows ordered by `(key, id)` ascending. */
	scan(docId: string, query: ScanQuery): Promise<StoredBlock[]>;
	getPush(docId: string, pushId: string): Promise<PushRecord | null>;
	/**
	 * Atomically: check the head's rev equals `expectRev` (no head counts as 0),
	 * upsert the rows, set the head's rev and updatedAt, and store the push
	 * record. Return `false` without writing anything when the check fails.
	 */
	commit(docId: string, commit: Commit): Promise<boolean>;
	/** Purge old tombstones and push records; raise and return the horizon. */
	purge(docId: string, options: PurgeOptions): Promise<{ horizon: number }>;
	deleteDocument(docId: string): Promise<void>;
}

// ---------------------------------------------------------------------------
// Configuration and hooks
// ---------------------------------------------------------------------------

/**
 * What the caller wants to do: read or write the document, create it with
 * its first push, save or edit versions (`version`), or delete versions.
 */
export type Action = "read" | "write" | "create" | "version" | "version.delete";

export interface Policy extends Limits {
	/** Keep tombstones (and so incremental pulls) for this many ms. */
	tombstoneMs: number;
	/** Keep push records (retry window) for this many ms. */
	pushRecordMs: number;
	/** With versions on: save an automatic version when a push lands this long after the last one. */
	autoEvery: number;
	/** With versions on: save the state before a push that changes more blocks than this. */
	safePointBlocks: number;
}

export interface CommitEvent<C> {
	docId: string;
	cursor: string;
	blockIds: string[];
	ctx: C;
}

export interface ServerCoreOptions<C> {
	storage: DocStore;
	/** Decide whether the caller may act on the document. Default: deny everything. */
	authorize: (
		ctx: C,
		docId: string,
		action: Action,
	) => boolean | Promise<boolean>;
	policy?: Partial<Policy>;
	/** Per-document overrides, merged over `policy`. */
	policyFor?: (docId: string) => Partial<Policy> | undefined;
	/** Version history on the server; leave out to turn versions off. */
	versions?: import("./versions.js").VersionsOptions;
	/** Who the caller is, recorded as a version contributor. */
	identify?: (ctx: C) => string | undefined;
	/** Called after each successful commit (not for no-op pushes). Errors are reported, not thrown. */
	onCommit?: (event: CommitEvent<C>) => void | Promise<void>;
	/** Where hook errors go. Default: `console.error`. */
	onError?: (error: unknown) => void;
	now?: () => number;
}
