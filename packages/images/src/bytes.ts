import { HostingError } from "./types";

export type Bytes = Uint8Array<ArrayBuffer>;

export function toBase64(bytes: Uint8Array): string {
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

export const hex = (bytes: ArrayBuffer | Uint8Array) =>
	Array.from(new Uint8Array(bytes), (b) =>
		b.toString(16).padStart(2, "0"),
	).join("");

export async function sha256(data: Bytes): Promise<string> {
	if (!globalThis.crypto?.subtle) throw new HostingError("insecure");
	return hex(await crypto.subtle.digest("SHA-256", data));
}

/** A picture that is in the document itself. */
export const isEmbedded = (src: unknown): src is string =>
	typeof src === "string" && /^\s*data:image\//i.test(src);
export const isHosted = (src: unknown): src is string =>
	typeof src === "string" && /^\s*https?:/i.test(src);

export function readDataUrl(src: string): { type: string; bytes: Bytes } {
	const at = src.indexOf(",");
	const head = src.slice(0, at).trim();
	const type = /^data:([^;,]+)/i.exec(head)?.[1].toLowerCase() ?? "";
	const body = src.slice(at + 1);
	const bytes = /;base64$/i.test(head)
		? fromBase64(body.replace(/\s/g, ""))
		: (new TextEncoder().encode(decodeURIComponent(body)) as Bytes);
	return { type, bytes };
}

export const toDataUrl = (type: string, bytes: Uint8Array) =>
	`data:${type};base64,${toBase64(bytes)}`;

/** How large it is, without reading it. */
export const sizeOf = (src: string) =>
	Math.round(((src.length - src.indexOf(",") - 1) * 3) / 4);

const ENDINGS: Record<string, string> = {
	"image/jpeg": "jpg",
	"image/jpg": "jpg",
	"image/svg+xml": "svg",
	"image/x-icon": "ico",
	"image/vnd.microsoft.icon": "ico",
};
const endingOf = (type: string) =>
	ENDINGS[type] ?? (type.split("/")[1]?.replace(/[^a-z0-9]/g, "") || "img");

/** Without its first name: that may have a person's in it. */
export async function nameOf(type: string, bytes: Bytes): Promise<string> {
	const hash = await sha256(bytes);
	return `${hash.slice(0, 2)}/${hash.slice(2, 34)}.${endingOf(type)}`;
}

/* ------------------------- what a camera wrote down ------------------------ */

const ascii = (bytes: Uint8Array, at: number, length: number) =>
	String.fromCharCode(...bytes.subarray(at, at + length));

function join(parts: Uint8Array[]): Bytes {
	const all = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
	let at = 0;
	for (const part of parts) {
		all.set(part, at);
		at += part.length;
	}
	return all;
}

/** Which way up, from the first list of an Exif part; 1 is as it is. */
function orientationOf(exif: Uint8Array): number {
	const view = new DataView(exif.buffer, exif.byteOffset, exif.byteLength);
	try {
		const little = view.getUint16(6) === 0x4949;
		const list = 6 + view.getUint32(10, little);
		for (let i = 0; i < view.getUint16(list, little); i++) {
			const entry = list + 2 + i * 12;
			if (view.getUint16(entry, little) !== 0x0112) continue;
			const turned = view.getUint16(entry + 8, little);
			return turned >= 1 && turned <= 8 ? turned : 1;
		}
	} catch {
		// Cut off.
	}
	return 1;
}

/** An Exif part that says which way up, and nothing else. */
const upright = (orientation: number) =>
	Uint8Array.of(
		...[0xff, 0xe1, 0, 34],
		...[0x45, 0x78, 0x69, 0x66, 0, 0],
		...[0x4d, 0x4d, 0, 42, 0, 0, 0, 8],
		...[0, 1, 0x01, 0x12, 0, 3, 0, 0, 0, 1, 0, orientation, 0, 0],
		...[0, 0, 0, 0],
	);

function bareJpeg(bytes: Bytes): Bytes {
	const parts: Uint8Array[] = [bytes.subarray(0, 2)];
	let at = 2;
	while (at + 4 <= bytes.length && bytes[at] === 0xff) {
		const kind = bytes[at + 1];
		// From here on it is the picture.
		if (kind === 0xda) break;
		const end = at + 2 + (bytes[at + 2] << 8) + bytes[at + 3];
		const part = bytes.subarray(at, end);
		const isExif = kind === 0xe1 && ascii(bytes, at + 4, 4) === "Exif";
		// 0xe1: Exif and XMP, 0xed: captions and names, 0xfe: a comment.
		if (![0xe1, 0xed, 0xfe].includes(kind)) parts.push(part);
		else if (isExif) {
			const turned = orientationOf(part.subarray(4));
			if (turned !== 1) parts.push(upright(turned));
		}
		at = end;
	}
	parts.push(bytes.subarray(at));
	return join(parts);
}

function barePng(bytes: Bytes): Bytes {
	const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
	const parts: Uint8Array[] = [bytes.subarray(0, 8)];
	let at = 8;
	while (at + 12 <= bytes.length) {
		const end = at + 12 + view.getUint32(at);
		if (!/^(eXIf|tEXt|zTXt|iTXt|tIME)$/.test(ascii(bytes, at + 4, 4)))
			parts.push(bytes.subarray(at, end));
		at = end;
	}
	parts.push(bytes.subarray(at));
	return join(parts);
}

function bareWebp(bytes: Bytes): Bytes {
	const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
	const parts: Uint8Array[] = [bytes.slice(0, 12)];
	let at = 12;
	while (at + 8 <= bytes.length) {
		const size = view.getUint32(at + 4, true);
		const end = at + 8 + size + (size % 2);
		const kind = ascii(bytes, at, 4);
		if (kind === "VP8X") {
			const head = bytes.slice(at, end);
			// It says that there are Exif and XMP.
			head[8] &= ~0x0c;
			parts.push(head);
		} else if (kind !== "EXIF" && kind !== "XMP ")
			parts.push(bytes.subarray(at, end));
		at = end;
	}
	const all = join(parts);
	new DataView(all.buffer).setUint32(4, all.length - 8, true);
	return all;
}

/**
 * Without where and with what it was taken, which others can read out of a
 * public picture. Large ones are drawn anew by the editor and have none; this
 * is for those that were small enough. What it cannot read stays as it is.
 */
export function withoutPlace(bytes: Bytes): Bytes {
	try {
		if (bytes[0] === 0xff && bytes[1] === 0xd8) return bareJpeg(bytes);
		if (ascii(bytes, 1, 3) === "PNG") return barePng(bytes);
		if (ascii(bytes, 0, 4) === "RIFF" && ascii(bytes, 8, 4) === "WEBP")
			return bareWebp(bytes);
	} catch {
		// Broken: a browser may show it still.
	}
	return bytes;
}
