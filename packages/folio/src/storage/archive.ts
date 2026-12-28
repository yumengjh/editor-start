/**
 * The file that data is exported to: what is in it, and sealing it with a
 * password. What is read comes from anywhere, so all of it is checked.
 */
import {
	type Bytes,
	decrypt,
	encrypt,
	fromBase64,
	ITERATIONS,
	random,
	textOf,
	through,
	toBase64,
	utf8,
	wrapper,
} from "../crypt";
import type { Block } from "../model/types";
import type { CanonicalBlock } from "../versions/canonical";
import type { VersionInfo } from "../versions/store/versionStore";
import { NAME, type StoredRecord } from "./storage";

export interface ArchivedVersion {
	info: Omit<VersionInfo, "docId" | "root" | "frontier">;
	/** Id and hash of each block. */
	blocks: [id: string, hash: string][];
}

export interface ArchivedDocument {
	id: string;
	title: string;
	/** Its text, if that was chosen. */
	blocks?: Block[];
	versions?: ArchivedVersion[];
}

export interface Archive {
	/** When it was made. */
	at: number;
	documents: ArchivedDocument[];
	/** Blocks of versions by their hash: the same one is there once. */
	blocks: Record<string, CanonicalBlock>;
	records: StoredRecord[];
	/** What the application added, by the id of its part. */
	own: Record<string, unknown>;
	/** Names of the parts, for one whose plugin is not here. */
	titles: Record<string, string>;
	/** So much of it was broken, and is left out. */
	skipped: number;
}

/**
 * - `format`: it is no such file; `newer`: made by a later version
 * - `locked`: it needs a password; `password`: it is the wrong one, or the
 *   file was changed
 * - `unsealed`: keys do not go into a file without a password
 * - `insecure`: this page is not https, and cannot seal or open
 */
export class ArchiveError extends Error {
	constructor(
		readonly code:
			| "format"
			| "newer"
			| "locked"
			| "password"
			| "unsealed"
			| "insecure",
		message: string,
	) {
		super(message);
	}
}

const FORMAT = "yueditor-data";
const VERSION = 1;
const ABOUT = "yueditor data 1";
/** One from elsewhere must not keep this device busy for minutes. */
const MOST_ITERATIONS = 10_000_000;

const PLAIN = 0;
const DEFLATED = 1;

export async function writeArchive(
	archive: Omit<Archive, "skipped">,
	password?: string,
): Promise<Blob> {
	const head = { format: FORMAT, v: VERSION };
	const type = "application/json";
	if (!password)
		return new Blob([JSON.stringify({ ...head, ...archive })], { type });
	needSubtle();
	const text = utf8(JSON.stringify(archive));
	const small =
		typeof CompressionStream === "undefined"
			? null
			: await through(text, new CompressionStream("deflate"));
	const body = small ?? text;
	const bytes = new Uint8Array(body.length + 1);
	bytes[0] = small ? DEFLATED : PLAIN;
	bytes.set(body, 1);
	const salt = random(16);
	const key = await wrapper(password, salt, ITERATIONS);
	const sealed = {
		kdf: "PBKDF2-SHA256",
		iterations: ITERATIONS,
		salt: toBase64(salt),
		data: toBase64(await encrypt(key, bytes, ABOUT)),
	};
	return new Blob([JSON.stringify({ ...head, sealed })], { type });
}

export async function readArchive(
	file: Blob | string,
	password?: string,
): Promise<Archive> {
	const found = parse(typeof file === "string" ? file : await file.text());
	if (!object(found) || found.format !== FORMAT)
		throw new ArchiveError("format", "Not a file with data of the editor");
	if (typeof found.v !== "number" || found.v > VERSION)
		throw new ArchiveError("newer", "Made by a later version");
	if (found.sealed === undefined) return check(found);
	if (!password) throw new ArchiveError("locked", "It needs a password");
	return check(await unseal(found.sealed, password));
}

async function unseal(sealed: unknown, password: string): Promise<unknown> {
	if (
		!object(sealed) ||
		sealed.kdf !== "PBKDF2-SHA256" ||
		typeof sealed.iterations !== "number" ||
		sealed.iterations < ITERATIONS ||
		sealed.iterations > MOST_ITERATIONS ||
		typeof sealed.salt !== "string" ||
		typeof sealed.data !== "string"
	)
		throw new ArchiveError("format", "Sealed in a way that is not known");
	needSubtle();
	let bytes: Bytes;
	try {
		const salt = fromBase64(sealed.salt);
		const key = await wrapper(password, salt, sealed.iterations);
		bytes = await decrypt(key, fromBase64(sealed.data), ABOUT);
	} catch {
		throw new ArchiveError("password", "Wrong password, or a changed file");
	}
	const body = bytes.subarray(1);
	return parse(
		textOf(
			bytes[0] === DEFLATED
				? await through(body, new DecompressionStream("deflate"))
				: body,
		),
	);
}

function needSubtle() {
	if (!globalThis.crypto?.subtle)
		throw new ArchiveError("insecure", "Passwords need a page with https");
}

/* --------------------------------- checks -------------------------------- */

const object = (value: unknown): value is Record<string, unknown> =>
	Boolean(value) && typeof value === "object" && !Array.isArray(value);
const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);
const text = (value: unknown): value is string => typeof value === "string";
const time = (value: unknown): value is number =>
	typeof value === "number" && Number.isFinite(value) && value >= 0;

function parse(json: string): unknown {
	try {
		return JSON.parse(json);
	} catch {
		return null;
	}
}

const isContent = (value: unknown): value is CanonicalBlock =>
	object(value) &&
	text(value.type) &&
	object(value.props) &&
	(value.content === undefined ||
		(Array.isArray(value.content) &&
			value.content.every((run) => object(run) && text(run.text))));
function isText(value: unknown): value is Block[] {
	if (!Array.isArray(value) || !value.length) return false;
	const ids = new Set<string>();
	return value.every((block) => {
		if (!isContent(block)) return false;
		const { id } = block as Block;
		if (!text(id) || !id || ids.has(id)) return false;
		ids.add(id);
		return true;
	});
}

function check(found: unknown): Archive {
	if (!object(found))
		throw new ArchiveError("format", "Not a file with data of the editor");
	const now = Date.now();
	let skipped = 0;
	const keep = <T>(value: T | null): T[] => {
		if (value !== null) return [value];
		skipped++;
		return [];
	};
	const blocks: Archive["blocks"] = Object.create(null);
	for (const [hash, block] of Object.entries(
		object(found.blocks) ? found.blocks : {},
	))
		if (isContent(block)) blocks[hash] = block;
		else skipped++;

	const versionOf = (value: unknown): ArchivedVersion | null => {
		if (!object(value) || !object(value.info) || !Array.isArray(value.blocks))
			return null;
		const { id, createdAt, kind, stats } = value.info;
		return text(id) &&
			time(createdAt) &&
			(kind === "auto" || kind === "manual") &&
			object(stats) &&
			value.blocks.every(
				(each) => Array.isArray(each) && text(each[0]) && blocks[each[1]],
			)
			? (value as unknown as ArchivedVersion)
			: null;
	};
	const seen = new Set<string>();
	const documentOf = (value: unknown): ArchivedDocument | null => {
		if (!object(value) || !text(value.id) || seen.has(value.id)) return null;
		seen.add(value.id);
		const document: ArchivedDocument = {
			id: value.id,
			title: text(value.title) ? value.title : "",
		};
		if (isText(value.blocks)) document.blocks = value.blocks;
		else if (value.blocks !== undefined) skipped++;
		if (value.versions !== undefined)
			document.versions = list(value.versions).flatMap((each) =>
				keep(versionOf(each)),
			);
		return document;
	};
	const recordOf = (value: unknown): StoredRecord | null => {
		if (!object(value)) return null;
		const { name, doc, key, at, secret } = value;
		if (!text(name) || !NAME.test(name) || !text(doc) || !text(key))
			return null;
		if (!time(at) || value.value === null || value.value === undefined)
			return null;
		return {
			name,
			doc,
			key,
			// One from the future would win over all that is changed until then.
			at: Math.min(at, now),
			value: value.value,
			...(secret ? { secret: true as const } : null),
		};
	};
	return {
		at: time(found.at) ? found.at : 0,
		blocks,
		documents: list(found.documents).flatMap((each) => keep(documentOf(each))),
		records: list(found.records).flatMap((each) => keep(recordOf(each))),
		own: object(found.own) ? found.own : {},
		titles: Object.fromEntries(
			Object.entries(object(found.titles) ? found.titles : {}).filter(
				(each): each is [string, string] => text(each[1]),
			),
		),
		// Last: the others count it.
		skipped,
	};
}
