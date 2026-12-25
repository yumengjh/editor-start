import { newId } from "../model/schema";
import type { Block } from "../model/types";
import { BlobClient } from "./blobs";
import type { PullResponse, PushResponse } from "./protocol";
import { requestJson, type ServerOptions } from "./request";

/**
 * End-to-end encryption for what is synced: the server gets sealed blocks and
 * files, and never the password or the keys.
 * See docs/design/2026-12-24-encrypted-sync.md.
 */

/**
 * Stands between the blocks here and those the server gets. When it throws an
 * error with `permanent`, that is not taken for a lost connection.
 */
export interface BlockCodec {
	seal(block: Block, docId: string): Promise<Block>;
	/** `near`: the block as it is here, whose large parts need not be fetched again. */
	open(block: Block, docId: string, near?: Block): Promise<Block>;
}

/** Can be stored in IndexedDB, but not be read or sent anywhere. */
export interface VaultKeys {
	readonly seal: CryptoKey;
	readonly name: CryptoKey;
}

/**
 * - `missing`: there is no vault yet; `exists`: another device was first
 * - `password`: it is wrong
 * - `damaged`: something is not what a device with these keys has sealed
 */
export class VaultError extends Error {
	readonly permanent = true;
	constructor(
		readonly code: "missing" | "exists" | "password" | "damaged",
		message: string,
	) {
		super(message);
	}
}

const DOC = "vault";
const BLOCK = "key";
const SEALED = "sealed";
/** OWASP's advice for PBKDF2 with SHA-256. Less is not accepted from a server. */
const ITERATIONS = 600_000;
const NONCE = 12;
/** Strings longer than this are files of their own, and so is the rest of a block. */
const LARGE = 32 * 1024;

type Bytes = Uint8Array<ArrayBuffer>;
const utf8 = (text: string) => new TextEncoder().encode(text) as Bytes;
const textOf = (bytes: Uint8Array) => new TextDecoder().decode(bytes);
const random = (size: number): Bytes =>
	crypto.getRandomValues(new Uint8Array(size));

function toBase64(bytes: Uint8Array): string {
	const parts: string[] = [];
	// In parts: more arguments than that are too many for some browsers.
	for (let at = 0; at < bytes.length; at += 0x6000)
		parts.push(btoa(String.fromCharCode(...bytes.subarray(at, at + 0x6000))));
	return parts.join("");
}

function fromBase64(text: string): Bytes {
	const binary = atob(text);
	const bytes = new Uint8Array(binary.length);
	for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
	return bytes;
}

/* ---------------------------------- keys --------------------------------- */

interface Wrapped {
	v: 1;
	kdf: "PBKDF2-SHA256";
	iterations: number;
	salt: string;
	key: string;
}
interface Found {
	wrapped: Wrapped;
	hash: string;
	cursor: string;
}

async function find(options: ServerOptions): Promise<Found | null> {
	const answer = await requestJson<PullResponse>(
		{ ...options, docId: DOC },
		"GET",
		"changes?since=",
	);
	const found = answer.changes.find(({ id }) => id === BLOCK);
	if (!found || "deleted" in found) return null;
	const wrapped = found.block.props as unknown as Wrapped;
	if (
		wrapped.v !== 1 ||
		wrapped.kdf !== "PBKDF2-SHA256" ||
		!(wrapped.iterations >= ITERATIONS)
	)
		throw new VaultError("damaged", "Not a vault this version knows");
	return { wrapped, hash: found.hash, cursor: answer.cursor ?? "" };
}

async function store(
	options: ServerOptions,
	wrapped: Wrapped,
	before: Found | null,
) {
	const block = { id: BLOCK, type: DOC, props: wrapped };
	const baseHash = before?.hash ?? null;
	const answer = await requestJson<PushResponse>(
		{ ...options, docId: DOC },
		"POST",
		"push",
		{
			v: 1,
			model: "blocks/v1",
			pushId: `${newId()}${newId()}`,
			base: before?.cursor ?? "",
			changes: [{ op: "put", id: BLOCK, block, baseHash, after: null }],
		},
	);
	if (answer.status === "conflict")
		throw new VaultError("exists", "Another device changed the password");
}

/** What the password makes, only good for the main key. */
async function wrapper(password: string, salt: Bytes, iterations: number) {
	// The same password from two keyboards may be other characters.
	const secret = utf8(password.normalize("NFKC"));
	const key = await crypto.subtle.importKey("raw", secret, "PBKDF2", false, [
		"deriveKey",
	]);
	return crypto.subtle.deriveKey(
		{ name: "PBKDF2", hash: "SHA-256", salt, iterations },
		key,
		{ name: "AES-GCM", length: 256 },
		false,
		["encrypt", "decrypt"],
	);
}

const WRAPPED = "yueditor vault 1";

async function wrap(main: Bytes, password: string): Promise<Wrapped> {
	const salt = random(16);
	const key = await encrypt(
		await wrapper(password, salt, ITERATIONS),
		main,
		WRAPPED,
	);
	return {
		v: 1,
		kdf: "PBKDF2-SHA256",
		iterations: ITERATIONS,
		salt: toBase64(salt),
		key: toBase64(key),
	};
}

async function unwrap(wrapped: Wrapped, password: string): Promise<Bytes> {
	const salt = fromBase64(wrapped.salt);
	const key = await wrapper(password, salt, wrapped.iterations);
	try {
		return await decrypt(key, fromBase64(wrapped.key), WRAPPED);
	} catch {
		throw new VaultError("password", "Wrong password");
	}
}

async function keysOf(main: Bytes): Promise<VaultKeys> {
	const from = await crypto.subtle.importKey("raw", main, "HKDF", false, [
		"deriveKey",
	]);
	const derive = (
		info: string,
		type: AesKeyGenParams | HmacKeyGenParams,
		usages: KeyUsage[],
	) =>
		crypto.subtle.deriveKey(
			{
				name: "HKDF",
				hash: "SHA-256",
				salt: new Uint8Array(),
				info: utf8(info),
			},
			from,
			type,
			false,
			usages,
		);
	const [seal, name] = await Promise.all([
		derive("yueditor seal 1", { name: "AES-GCM", length: 256 }, [
			"encrypt",
			"decrypt",
		]),
		derive("yueditor name 1", { name: "HMAC", hash: "SHA-256", length: 256 }, [
			"sign",
		]),
	]);
	return { seal, name };
}

/** Whether the server has a vault for this user: then its password is needed. */
export const hasVault = async (options: ServerOptions): Promise<boolean> =>
	(await find(options)) !== null;

/** Begin with a password. Throws `exists` when another device was first. */
export async function createVault(
	options: ServerOptions,
	password: string,
): Promise<VaultKeys> {
	const main = random(32);
	await store(options, await wrap(main, password), null);
	return keysOf(main);
}

export async function openVault(
	options: ServerOptions,
	password: string,
): Promise<VaultKeys> {
	const found = await find(options);
	if (!found) throw new VaultError("missing", "There is no vault");
	return keysOf(await unwrap(found.wrapped, password));
}

/** The content stays as it is; devices that have the keys go on with them. */
export async function changeVaultPassword(
	options: ServerOptions,
	password: string,
	next: string,
): Promise<void> {
	const found = await find(options);
	if (!found) throw new VaultError("missing", "There is no vault");
	const main = await unwrap(found.wrapped, password);
	await store(options, await wrap(main, next), found);
}

const FOR_AGENT = "yueditor agent 1";

/**
 * For an AI agent that reads through the server: the keys of the content, only
 * to be opened with the agent's own key. The server keeps the result and the
 * SHA-256 of that key, and can open neither. Needs the password, because the
 * keys of this device cannot be read. Never the main key: with it one could
 * change the password. See docs/design/2026-12-25-mcp.md.
 */
export async function wrapKeysForAgent(
	options: ServerOptions,
	password: string,
	agentKey: string,
): Promise<string> {
	// 200 bits are 40 characters of 32: a short one could be guessed.
	if (agentKey.length < 40)
		throw new RangeError("The agent's key is too short");
	const found = await find(options);
	if (!found) throw new VaultError("missing", "There is no vault");
	const main = await unwrap(found.wrapped, password);
	const from = await crypto.subtle.importKey("raw", main, "HKDF", false, [
		"deriveBits",
	]);
	const bits = async (key: CryptoKey, info: string) =>
		new Uint8Array(
			await crypto.subtle.deriveBits(
				{
					name: "HKDF",
					hash: "SHA-256",
					salt: new Uint8Array(),
					info: utf8(info),
				},
				key,
				256,
			),
		);
	const both = new Uint8Array(64);
	both.set(await bits(from, "yueditor seal 1"));
	both.set(await bits(from, "yueditor name 1"), 32);
	const agent = await crypto.subtle.importKey(
		"raw",
		utf8(agentKey),
		"HKDF",
		false,
		["deriveBits"],
	);
	const wrapping = await crypto.subtle.importKey(
		"raw",
		await bits(agent, FOR_AGENT),
		"AES-GCM",
		false,
		["encrypt"],
	);
	return toBase64(await encrypt(wrapping, both, FOR_AGENT));
}

/* --------------------------------- sealing ------------------------------- */

async function encrypt(key: CryptoKey, data: Bytes, about: string) {
	const iv = random(NONCE);
	const sealed = await crypto.subtle.encrypt(
		{ name: "AES-GCM", iv, additionalData: utf8(about) },
		key,
		data,
	);
	const out = new Uint8Array(NONCE + sealed.byteLength);
	out.set(iv);
	out.set(new Uint8Array(sealed), NONCE);
	return out;
}

async function decrypt(key: CryptoKey, data: Bytes, about: string) {
	const opened = await crypto.subtle.decrypt(
		{
			name: "AES-GCM",
			iv: data.subarray(0, NONCE),
			additionalData: utf8(about),
		},
		key,
		data.subarray(NONCE),
	);
	return new Uint8Array(opened);
}

async function through(
	bytes: Bytes,
	stream: CompressionStream | DecompressionStream,
): Promise<Bytes> {
	const out = new Blob([bytes]).stream().pipeThrough(stream);
	return new Uint8Array(await new Response(out).arrayBuffer());
}

/** What the first byte of something sealed says about the rest. */
const JSON_TEXT = 0;
/** Not `deflate-raw`: that needs Chrome 103, and phones have older WebViews. */
const DEFLATED = 1;
/** A data URL as its bytes, a quarter less: the length of its head, the head, the file. */
const DATA_URL = 2;

function withKind(kind: number, ...parts: Uint8Array[]): Bytes {
	const size = parts.reduce((sum, part) => sum + part.length, 1);
	const out = new Uint8Array(size);
	out[0] = kind;
	let at = 1;
	for (const part of parts) {
		out.set(part, at);
		at += part.length;
	}
	return out;
}

function dataUrl(value: unknown): Bytes | null {
	if (typeof value !== "string") return null;
	const head = /^data:[^,]{0,200};base64,/.exec(value)?.[0];
	if (!head || utf8(head).length > 255) return null;
	const body = value.slice(head.length);
	const last = body.slice(-4);
	try {
		// Only if exactly the same comes out again.
		const bytes = fromBase64(body);
		const padding = body.endsWith("==") ? 2 : body.endsWith("=") ? 1 : 0;
		if (body.length % 4 || bytes.length !== (body.length / 4) * 3 - padding)
			return null;
		if (btoa(atob(last)) !== last) return null;
		const name = utf8(head);
		return withKind(DATA_URL, new Uint8Array([name.length]), name, bytes);
	} catch {
		return null;
	}
}

async function pack(value: unknown): Promise<Bytes> {
	const file = dataUrl(value);
	if (file) return file;
	const text = utf8(JSON.stringify(value));
	if (text.length > 256 && typeof CompressionStream !== "undefined") {
		const small = await through(text, new CompressionStream("deflate"));
		if (small.length < text.length) return withKind(DEFLATED, small);
	}
	return withKind(JSON_TEXT, text);
}

async function unpack(bytes: Bytes): Promise<unknown> {
	const rest = bytes.subarray(1);
	if (bytes[0] === DATA_URL) {
		const head = 1 + rest[0];
		return textOf(rest.subarray(1, head)) + toBase64(rest.subarray(head));
	}
	const text =
		bytes[0] === DEFLATED
			? await through(rest, new DecompressionStream("deflate"))
			: rest;
	return JSON.parse(textOf(text));
}

type Path = (string | number)[];
/** What `c` holds: a block without its id and its long strings, or where that is. */
type Inner = { block: unknown; files?: [Path, string][] } | { in: string };

/** Every long string in a value, with the way to it. */
function* longStrings(
	value: unknown,
	path: Path = [],
): Generator<[Path, string]> {
	if (typeof value === "string") {
		if (value.length > LARGE) yield [path, value];
	} else if (Array.isArray(value)) {
		for (let i = 0; i < value.length; i++)
			yield* longStrings(value[i], [...path, i]);
	} else if (value && typeof value === "object")
		for (const [name, each] of Object.entries(value))
			yield* longStrings(each, [...path, name]);
}

/** A copy with something else at the end of the path; only what is on the way is new. */
function replaced(value: unknown, path: Path, by: unknown, at = 0): unknown {
	if (at === path.length) return by;
	const copy = (
		Array.isArray(value) ? [...value] : { ...(value as object) }
	) as Record<string | number, unknown>;
	copy[path[at]] = replaced(copy[path[at]], path, by, at + 1);
	return copy;
}

/** Seals blocks for the server, and opens what comes from it. */
export function createVaultCodec(
	options: ServerOptions & {
		keys: VaultKeys;
		/**
		 * Remembers the long strings it met, by name, for as long as the map is
		 * kept: for many blocks that share their pictures.
		 */
		files?: Map<string, Promise<unknown>>;
	},
): BlockCodec {
	const { keys, files: met } = options;
	const looked = new WeakMap<Block, Promise<unknown>>();
	const blobs = new BlobClient(options);
	const damaged = () =>
		new VaultError("damaged", "Something from the server cannot be opened");
	const about = (docId: string, id: string) => `block\n${docId}\n${id}`;

	const nameOf = async (value: unknown) => {
		const text = utf8(JSON.stringify(value));
		const mac = await crypto.subtle.sign("HMAC", keys.name, text);
		return Array.from(new Uint8Array(mac), (byte) =>
			byte.toString(16).padStart(2, "0"),
		).join("");
	};
	const putFile = async (value: unknown) => {
		const name = await nameOf(value);
		met?.set(name, Promise.resolve(value));
		await blobs.put(name, async () =>
			encrypt(keys.seal, await pack(value), `file\n${name}`),
		);
		return name;
	};
	const getFile = (name: string) => {
		const known = met?.get(name);
		if (known) return known;
		const fetched = fetchFile(name);
		met?.set(name, fetched);
		return fetched;
	};
	const fetchFile = async (name: string) => {
		const sealed = await blobs.get(name);
		try {
			return await unpack(await decrypt(keys.seal, sealed, `file\n${name}`));
		} catch {
			throw damaged();
		}
	};

	return {
		async seal({ id, ...block }, docId) {
			const long = [...longStrings(block)];
			const names = await Promise.all(long.map(([, value]) => putFile(value)));
			let rest: unknown = block;
			for (const [path] of long) rest = replaced(rest, path, null);
			let inner: Inner = { block: rest };
			if (long.length) inner.files = long.map(([path], i) => [path, names[i]]);
			if (JSON.stringify(inner).length > LARGE) {
				const name = await putFile(inner);
				names.push(name);
				inner = { in: name };
			}
			const sealed = await encrypt(
				keys.seal,
				await pack(inner),
				about(docId, id),
			);
			const props: Record<string, unknown> = { v: 1, c: toBase64(sealed) };
			// In the open: the server keeps the files that some block names.
			if (names.length) props.blobs = [...new Set(names)];
			return { id, type: SEALED, props } as Block;
		},

		async open(block, docId, near) {
			const { v, c } = block.props as { v?: number; c?: string };
			// A server must not be able to put anything of its own in between.
			if (block.type !== SEALED || v !== 1 || typeof c !== "string")
				throw damaged();
			let inner: Inner;
			try {
				inner = (await unpack(
					await decrypt(keys.seal, fromBase64(c), about(docId, block.id)),
				)) as Inner;
			} catch {
				throw damaged();
			}
			if ("in" in inner) inner = (await getFile(inner.in)) as Inner;
			if ("in" in inner) throw damaged();
			const { files = [] } = inner;
			const here = met ?? new Map<string, Promise<unknown>>();
			if (files.length && near) {
				let look = met && looked.get(near);
				if (!look) {
					look = Promise.all(
						Array.from(longStrings(near), async ([, value]) => {
							here.set(await nameOf(value), Promise.resolve(value));
						}),
					);
					looked.set(near, look);
				}
				await look;
			}
			const values = await Promise.all(
				files.map(([, name]) => here.get(name) ?? getFile(name)),
			);
			let opened = inner.block;
			files.forEach(([path], i) => {
				opened = replaced(opened, path, values[i]);
			});
			return { ...(opened as Omit<Block, "id">), id: block.id } as Block;
		},
	};
}
