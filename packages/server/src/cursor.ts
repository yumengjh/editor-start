import { badRequest } from "./errors.js";

/**
 * Cursors and page tokens are opaque to clients. blocks/v1 encodes a commit
 * sequence; a CRDT model would encode a version vector behind the same API.
 */
const CURSOR_PREFIX = "1.";

export function encodeCursor(rev: number): string {
	return CURSOR_PREFIX + rev.toString(36);
}

/** The commit sequence of a cursor; the empty cursor (never synced) is 0. */
export function decodeCursor(cursor: string): number {
	if (cursor === "") return 0;
	if (!cursor.startsWith(CURSOR_PREFIX)) badRequest("Bad cursor");
	const body = cursor.slice(CURSOR_PREFIX.length);
	if (!/^[0-9a-z]{1,11}$/.test(body)) badRequest("Bad cursor");
	const rev = Number.parseInt(body, 36);
	if (!Number.isSafeInteger(rev)) badRequest("Bad cursor");
	return rev;
}

export interface PageState {
	reset: boolean;
	since: number;
	upTo: number;
	after: { key: string; id: string };
}

function toBase64Url(text: string): string {
	const bytes = new TextEncoder().encode(text);
	let binary = "";
	for (const byte of bytes) binary += String.fromCharCode(byte);
	return btoa(binary)
		.replace(/\+/g, "-")
		.replace(/\//g, "_")
		.replace(/=+$/, "");
}

function fromBase64Url(token: string): string {
	const binary = atob(token.replace(/-/g, "+").replace(/_/g, "/"));
	return new TextDecoder().decode(
		Uint8Array.from(binary, (c) => c.charCodeAt(0)),
	);
}

export function encodePage(state: PageState): string {
	return toBase64Url(
		JSON.stringify([
			state.reset ? 1 : 0,
			state.since,
			state.upTo,
			state.after.key,
			state.after.id,
		]),
	);
}

export function decodePage(token: string): PageState {
	let parsed: unknown;
	try {
		parsed = JSON.parse(fromBase64Url(token));
	} catch {
		badRequest("Bad page token");
	}
	if (
		!Array.isArray(parsed) ||
		parsed.length !== 5 ||
		(parsed[0] !== 0 && parsed[0] !== 1) ||
		!Number.isSafeInteger(parsed[1]) ||
		!Number.isSafeInteger(parsed[2]) ||
		typeof parsed[3] !== "string" ||
		typeof parsed[4] !== "string"
	) {
		badRequest("Bad page token");
	}
	return {
		reset: parsed[0] === 1,
		since: parsed[1],
		upTo: parsed[2],
		after: { key: parsed[3], id: parsed[4] },
	};
}
