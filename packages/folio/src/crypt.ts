/**
 * What sealing needs, for the sync and for files: a password makes a key, and
 * AES-GCM seals. Only where the page has `crypto.subtle`: https or localhost.
 */

/** OWASP's advice for PBKDF2 with SHA-256. Less is not accepted from elsewhere. */
export const ITERATIONS = 600_000;
const NONCE = 12;

export type Bytes = Uint8Array<ArrayBuffer>;
export const utf8 = (text: string) => new TextEncoder().encode(text) as Bytes;
export const textOf = (bytes: Uint8Array) => new TextDecoder().decode(bytes);
export const random = (size: number): Bytes =>
	crypto.getRandomValues(new Uint8Array(size));

export function toBase64(bytes: Uint8Array): string {
	const parts: string[] = [];
	// In parts: more arguments than that are too many for some browsers.
	for (let at = 0; at < bytes.length; at += 0x6000)
		parts.push(btoa(String.fromCharCode(...bytes.subarray(at, at + 0x6000))));
	return parts.join("");
}

export function fromBase64(text: string): Bytes {
	const binary = atob(text);
	const bytes = new Uint8Array(binary.length);
	for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
	return bytes;
}

/** What the password makes, only good for the main key. */
export async function wrapper(
	password: string,
	salt: Bytes,
	iterations: number,
) {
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

export async function encrypt(key: CryptoKey, data: Bytes, about: string) {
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

export async function decrypt(key: CryptoKey, data: Bytes, about: string) {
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

export async function through(
	bytes: Bytes,
	stream: CompressionStream | DecompressionStream,
): Promise<Bytes> {
	const out = new Blob([bytes]).stream().pipeThrough(stream);
	return new Uint8Array(await new Response(out).arrayBuffer());
}
