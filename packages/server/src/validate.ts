import { badRequest, ServerCoreError } from "./errors.js";
import {
	BLOCKS_MODEL,
	type Block,
	type Limits,
	PROTOCOL_VERSION,
	type PushChange,
	type PushRequest,
} from "./types.js";

const MAX_ID = 128;
const MAX_TYPE = 64;

function isPlainObject(value: unknown): value is Record<string, unknown> {
	if (typeof value !== "object" || value === null || Array.isArray(value)) {
		return false;
	}
	const proto = Object.getPrototypeOf(value);
	return proto === Object.prototype || proto === null;
}

function checkId(value: unknown, what: string): string {
	if (
		typeof value !== "string" ||
		value.length === 0 ||
		value.length > MAX_ID
	) {
		badRequest(`${what} must be a string of 1–${MAX_ID} characters`);
	}
	return value;
}

function checkHash(value: unknown, what: string): string {
	if (typeof value !== "string" || !/^[0-9a-f]{32}$/.test(value)) {
		badRequest(`${what} must be a block hash`);
	}
	return value;
}

const encoder = new TextEncoder();

/** Check a block's shape and size. Block types are the host's business, not checked. */
export function validateBlock(value: unknown, limits: Limits): Block {
	if (!isPlainObject(value)) badRequest("A block must be an object");
	for (const field of Object.keys(value)) {
		if (
			field !== "id" &&
			field !== "type" &&
			field !== "props" &&
			field !== "content"
		) {
			badRequest(`Unknown block field "${field}"`);
		}
	}
	checkId(value.id, "Block id");
	if (
		typeof value.type !== "string" ||
		value.type.length === 0 ||
		value.type.length > MAX_TYPE
	) {
		badRequest(`Block type must be a string of 1–${MAX_TYPE} characters`);
	}
	if (!isPlainObject(value.props)) badRequest("Block props must be an object");
	if (value.content !== undefined) {
		if (!Array.isArray(value.content))
			badRequest("Block content must be an array");
		for (const run of value.content) {
			if (!isPlainObject(run) || typeof run.text !== "string") {
				badRequest("Block content must be text runs");
			}
			if (run.marks !== undefined && !isPlainObject(run.marks)) {
				badRequest("Run marks must be an object");
			}
		}
	}
	const bytes = encoder.encode(JSON.stringify(value)).byteLength;
	if (bytes > limits.maxBlockBytes) {
		throw new ServerCoreError(
			"too-large",
			`Block ${value.id} is ${bytes} bytes; the limit is ${limits.maxBlockBytes}`,
		);
	}
	return value as unknown as Block;
}

function validateAfter(value: unknown): string | null {
	if (value === null) return null;
	return checkId(value, "after");
}

function validateChange(value: unknown, limits: Limits): PushChange {
	if (!isPlainObject(value)) badRequest("A change must be an object");
	const id = checkId(value.id, "Change id");
	switch (value.op) {
		case "put": {
			const block = validateBlock(value.block, limits);
			if (block.id !== id)
				badRequest(`Block id ${block.id} does not match change id ${id}`);
			const baseHash =
				value.baseHash === null ? null : checkHash(value.baseHash, "baseHash");
			if (baseHash === null && value.after === undefined) {
				badRequest(`New block ${id} needs "after"`);
			}
			const change: PushChange = { op: "put", id, block, baseHash };
			if (value.after !== undefined) change.after = validateAfter(value.after);
			return change;
		}
		case "move":
			if (value.after === undefined) badRequest(`Move of ${id} needs "after"`);
			return { op: "move", id, after: validateAfter(value.after) };
		case "delete":
			return {
				op: "delete",
				id,
				baseHash: checkHash(value.baseHash, "baseHash"),
			};
		default:
			badRequest(`Unknown op ${String(value.op)}`);
	}
}

export function validatePush(value: unknown, limits: Limits): PushRequest {
	if (!isPlainObject(value)) badRequest("The body must be an object");
	if (value.v !== PROTOCOL_VERSION) {
		throw new ServerCoreError(
			"unsupported",
			`Protocol version ${String(value.v)} is not supported`,
		);
	}
	if (value.model !== BLOCKS_MODEL) {
		throw new ServerCoreError(
			"unsupported",
			`Model ${String(value.model)} is not supported`,
		);
	}
	const pushId = checkId(value.pushId, "pushId");
	if (typeof value.base !== "string")
		badRequest("base must be a cursor string");
	if (!Array.isArray(value.changes)) badRequest("changes must be an array");
	if (value.changes.length > limits.maxChangesPerPush) {
		throw new ServerCoreError(
			"too-large",
			`${value.changes.length} changes; the limit is ${limits.maxChangesPerPush}`,
		);
	}
	const seen = new Set<string>();
	const changes = value.changes.map((raw) => {
		const change = validateChange(raw, limits);
		if (seen.has(change.id)) badRequest(`Block ${change.id} appears twice`);
		seen.add(change.id);
		return change;
	});
	return {
		v: PROTOCOL_VERSION,
		model: BLOCKS_MODEL,
		pushId,
		base: value.base,
		changes,
	};
}

export function validateBlocks(
	values: readonly unknown[],
	limits: Limits,
): Block[] {
	const seen = new Set<string>();
	return values.map((value) => {
		const block = validateBlock(value, limits);
		if (seen.has(block.id)) badRequest(`Block ${block.id} appears twice`);
		seen.add(block.id);
		return block;
	});
}
