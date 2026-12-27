import { normalize } from "../model/inline";
import type { Block, Run } from "../model/types";
import { sha256 } from "./sha256";

export type CanonicalBlock = Omit<Block, "id">;

type Json = null | boolean | number | string | Json[] | { [key: string]: Json };

function stringifySorted(value: Json): string {
	if (value === null || typeof value !== "object") return JSON.stringify(value);
	if (Array.isArray(value)) return `[${value.map(stringifySorted).join(",")}]`;
	const fields = Object.keys(value)
		.sort()
		.map((key) => `${JSON.stringify(key)}:${stringifySorted(value[key])}`);
	return `{${fields.join(",")}}`;
}

/** Serialize a JSON value with object keys in UTF-16 lexicographic order. */
export function canonicalJson(value: unknown): string {
	// Let native serialization apply JSON's coercion and omission rules before
	// sorting, including toJSON, sparse arrays, and non-finite numbers.
	const json = JSON.stringify(value);
	if (json === undefined)
		throw new TypeError("Value is not serializable as JSON");
	if (json[0] !== "{" && json[0] !== "[") return json;
	return stringifySorted(JSON.parse(json));
}

function isRun(value: unknown): value is Run {
	return (
		typeof value === "object" &&
		value !== null &&
		"text" in value &&
		typeof value.text === "string"
	);
}

function isCell(value: unknown): value is Run[] {
	if (!Array.isArray(value)) return false;
	for (const run of value) if (!isRun(run)) return false;
	return true;
}

/** Read built-in table cells, leaving other props available as ordinary JSON. */
export function tableRows(block: CanonicalBlock): Run[][][] | undefined {
	if (block.type !== "table") return undefined;
	const rows = block.props.rows;
	if (
		Array.isArray(rows) &&
		rows.every((row) => Array.isArray(row) && row.every(isCell))
	) {
		return rows;
	}
	return undefined;
}

/** Normalize model runs and copy the block fields that contribute to its hash. */
export function canonicalizeBlock(block: CanonicalBlock): CanonicalBlock {
	const rows = tableRows(block);
	const props = rows
		? { ...block.props, rows: rows.map((row) => row.map(normalize)) }
		: block.props;
	const { type, content } = block;
	return content === undefined
		? { type, props }
		: { type, props, content: normalize(content) };
}

const encoder = new TextEncoder();
const HEX = "0123456789abcdef";

/** Return the first 128 bits of the UTF-8 SHA-256 digest as lowercase hex. */
export async function hash128(text: string): Promise<string> {
	const data = encoder.encode(text);
	const digest = globalThis.crypto?.subtle
		? new Uint8Array(await crypto.subtle.digest("SHA-256", data))
		: sha256(data);
	let hex = "";
	for (const byte of digest.subarray(0, 16))
		hex += HEX[byte >>> 4] + HEX[byte & 15];
	return hex;
}

/** Hash a block's normalized content independently of its identity. */
export async function hashBlock(block: CanonicalBlock): Promise<string> {
	return hash128(canonicalJson(canonicalizeBlock(block)));
}

const HASH_CONCURRENCY = 8;

/** Hash a batch in input order with a bounded number of in-flight digests. */
export async function hashBlocks(
	blocks: readonly CanonicalBlock[],
): Promise<string[]> {
	const hashes = new Array<string>(blocks.length);
	let next = 0;
	async function hashNext(): Promise<void> {
		while (next < blocks.length) {
			const index = next++;
			hashes[index] = await hashBlock(blocks[index]);
		}
	}
	await Promise.all(
		Array.from({ length: Math.min(blocks.length, HASH_CONCURRENCY) }, hashNext),
	);
	return hashes;
}
