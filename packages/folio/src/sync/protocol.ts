/**
 * Wire types of the document server core's HTTP API (blocks/v1), as the
 * client sees them. The server package (`@yumg/yueditor-server`) owns the
 * protocol; keep this file in step with its `types.ts`.
 */
import type { Block } from "../model/types";

export type PushChange =
	| {
			op: "put";
			id: string;
			block: Block;
			baseHash: string | null;
			after?: string | null;
	  }
	| { op: "move"; id: string; after: string | null }
	| { op: "delete"; id: string; baseHash: string };

export type RemoteChange =
	| { id: string; key: string; block: Block; hash: string }
	| { id: string; deleted: true };

export type ConflictKind = "edit-edit" | "edit-delete" | "delete-edit";

export interface Conflict {
	id: string;
	kind: ConflictKind;
	/** The block as the server has it now. */
	server: RemoteChange;
}

export type PushResponse =
	| {
			status: "ok";
			cursor: string;
			changes: RemoteChange[];
			keys: Record<string, string>;
			pull?: true;
	  }
	| {
			status: "conflict";
			cursor: string;
			changes: RemoteChange[];
			conflicts: Conflict[];
			pull?: true;
	  };

export interface PullResponse {
	cursor?: string;
	next?: string;
	reset?: true;
	exists: boolean;
	changes: RemoteChange[];
}

export interface InfoResponse {
	protocol: 1;
	model: "blocks/v1";
	exists: boolean;
	limits: {
		maxPushBytes: number;
		maxChangesPerPush: number;
		maxBlockBytes: number;
		maxPullLimit: number;
	};
	features: { versions: boolean; restore: boolean; events: boolean };
	can: { read: boolean; write: boolean; create: boolean };
}
