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
	const response = await fetcherOf(options)(addressOf(options, path), {
		method,
		headers,
		body: body === undefined ? undefined : JSON.stringify(body),
	});
	return check(response, await response.text()) as T;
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
