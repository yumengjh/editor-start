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

/** Call the server core for the configured document; throws `HttpError` on an error status. */
export async function requestJson<T>(
	options: Pick<HttpSyncOptions, "url" | "docId" | "headers">,
	fetcher: typeof fetch,
	method: "GET" | "POST" | "PATCH" | "DELETE",
	path: string,
	body?: unknown,
): Promise<T> {
	const { url, docId } = options;
	const extra =
		typeof options.headers === "function"
			? await options.headers()
			: (options.headers ?? {});
	const headers: Record<string, string> = { ...extra };
	if (body !== undefined) headers["content-type"] = "application/json";
	const response = await fetcher(
		`${url.replace(/\/+$/, "")}/docs/${encodeURIComponent(docId)}${path ? `/${path}` : ""}`,
		{
			method,
			headers,
			body: body === undefined ? undefined : JSON.stringify(body),
		},
	);
	const text = await response.text();
	let json: unknown = null;
	try {
		json = text ? JSON.parse(text) : null;
	} catch {
		// Not JSON: reported below by status.
	}
	if (!response.ok) {
		const error = (
			json as { error?: { code?: string; message?: string } } | null
		)?.error;
		throw new HttpError(
			response.status,
			error?.code ?? "internal",
			error?.message ?? `HTTP ${response.status}`,
		);
	}
	return json as T;
}
