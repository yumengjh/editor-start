import type { HttpSyncOptions } from "./http";

export class HttpError extends Error {
	constructor(
		readonly status: number,
		readonly code: string,
		message: string,
	) {
		super(message);
	}
}

/**
 * A request that was given up, to be asked again. A phone that puts an app away
 * may leave its requests hanging, above all when it is on another network by
 * the time it comes back: without this, all that follows waits for them.
 */
export class DroppedRequest extends Error {}

interface Underway {
	since: number;
	drop(): void;
}
const underway = new Set<Underway>();

/** Longer than this is a body that may well still be on its way. */
const LARGE = 100_000;

/** Runs a request that can be given up, until its answer was read. */
export async function droppable<T>(
	size: number,
	run: (signal: AbortSignal | undefined) => Promise<T>,
): Promise<T> {
	if (size > LARGE) return run(undefined);
	const controller = new AbortController();
	const mine = { since: Date.now(), drop: () => controller.abort() };
	underway.add(mine);
	try {
		return await run(controller.signal);
	} catch (error) {
		if (controller.signal.aborted) throw new DroppedRequest("Dropped");
		throw error;
	} finally {
		underway.delete(mine);
	}
}

/** Give up those that have been on their way for so long. */
export function dropRequests(ms: number) {
	const before = Date.now() - ms;
	for (const each of [...underway]) if (each.since <= before) each.drop();
}

/** The answers that did arrive meanwhile are read first. */
const GRACE_MS = 2000;

let dropping = false;

/**
 * The page is back, or the network: those from before get a moment to end.
 * Every session says so, and the first one has already begun to ask anew.
 */
export function dropFromBefore() {
	if (dropping) return;
	dropping = true;
	const before = [...underway];
	setTimeout(() => {
		dropping = false;
		for (const each of before) if (underway.has(each)) each.drop();
	}, GRACE_MS);
}

/** Where the server is mounted, and what it wants to see. */
export type ServerOptions = Pick<HttpSyncOptions, "url" | "headers" | "fetch">;

export const fetcherOf = (options: ServerOptions): typeof fetch =>
	options.fetch ?? ((...args) => globalThis.fetch(...args));

export async function headersOf(
	options: ServerOptions,
): Promise<Record<string, string>> {
	const { headers } = options;
	return typeof headers === "function" ? headers() : (headers ?? {});
}

export const addressOf = (options: ServerOptions, path: string) =>
	`${options.url.replace(/\/+$/, "")}/${path}`;

/** Throws `HttpError` on an error status; `text` is the body of the answer. */
export function check(response: Response, text: string): unknown {
	let json: unknown = null;
	try {
		json = text ? JSON.parse(text) : null;
	} catch {
		// Not JSON: reported below by status.
	}
	if (response.ok) return json;
	const error = (json as { error?: { code?: string; message?: string } } | null)
		?.error;
	throw new HttpError(
		response.status,
		error?.code ?? "internal",
		error?.message ?? `HTTP ${response.status}`,
	);
}

/** Call the server, at a path from where it is mounted. */
export async function requestAt<T>(
	options: ServerOptions,
	method: "GET" | "POST" | "PATCH" | "DELETE",
	path: string,
	body?: unknown,
): Promise<T> {
	const headers = { ...(await headersOf(options)) };
	if (body !== undefined) headers["content-type"] = "application/json";
	const sent = body === undefined ? undefined : JSON.stringify(body);
	return droppable(sent?.length ?? 0, async (signal) => {
		const response = await fetcherOf(options)(addressOf(options, path), {
			method,
			headers,
			body: sent,
			signal,
		});
		return check(response, await response.text()) as T;
	});
}

/** Call the server core for the configured document. */
export function requestJson<T>(
	options: ServerOptions & { docId: string },
	method: "GET" | "POST" | "PATCH" | "DELETE",
	path: string,
	body?: unknown,
): Promise<T> {
	const doc = `docs/${encodeURIComponent(options.docId)}`;
	return requestAt(options, method, path ? `${doc}/${path}` : doc, body);
}
