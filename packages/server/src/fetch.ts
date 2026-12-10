import type { ServerCore } from "./core.js";
import { ServerCoreError } from "./errors.js";
import type { ErrorResponse } from "./types.js";

export interface FetchHandlerOptions<C> {
	/** Path the routes are mounted under, e.g. `/api/yueditor`. Default: none. */
	prefix?: string;
	/** Build the authorization context from the request when the caller passes none. */
	context?: (request: Request) => C | Promise<C>;
	/** Where unexpected errors go. Default: `console.error`. */
	onError?: (error: unknown) => void;
}

export type FetchHandler<C> = (request: Request, ctx?: C) => Promise<Response>;

const JSON_HEADERS = {
	"content-type": "application/json; charset=utf-8",
	"cache-control": "no-store",
};

function json(body: unknown, status = 200): Response {
	return new Response(JSON.stringify(body), { status, headers: JSON_HEADERS });
}

function errorResponse(error: ServerCoreError): Response {
	const body: ErrorResponse = {
		error: { code: error.code, message: error.message },
	};
	return json(body, error.status);
}

async function readJson(request: Request, maxBytes: number): Promise<unknown> {
	const type = request.headers.get("content-type") ?? "";
	if (!type.toLowerCase().startsWith("application/json")) {
		throw new ServerCoreError(
			"unsupported",
			"Send the push as application/json",
		);
	}
	const declared = Number(request.headers.get("content-length"));
	if (Number.isFinite(declared) && declared > maxBytes) {
		throw new ServerCoreError(
			"too-large",
			`The body is over ${maxBytes} bytes`,
		);
	}
	if (!request.body) throw new ServerCoreError("bad-request", "Missing body");
	const reader = request.body.getReader();
	const chunks: Uint8Array[] = [];
	let size = 0;
	for (;;) {
		const { done, value } = await reader.read();
		if (done) break;
		size += value.byteLength;
		if (size > maxBytes) {
			await reader.cancel();
			throw new ServerCoreError(
				"too-large",
				`The body is over ${maxBytes} bytes`,
			);
		}
		chunks.push(value);
	}
	const bytes = new Uint8Array(size);
	let offset = 0;
	for (const chunk of chunks) {
		bytes.set(chunk, offset);
		offset += chunk.byteLength;
	}
	try {
		return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
	} catch {
		throw new ServerCoreError("bad-request", "The body is not valid JSON");
	}
}

const JSON_LIMIT = 1 << 20;

async function versionRoute<C>(
	core: ServerCore<C>,
	request: Request,
	url: URL,
	ctx: C,
	docId: string,
	segment: string | undefined,
	action: string | undefined,
): Promise<Response> {
	const { versions } = core;
	if (segment === undefined) {
		if (request.method === "GET") {
			const limit = url.searchParams.get("limit");
			return json({
				versions: await versions.list(ctx, docId, {
					before: url.searchParams.get("before") ?? undefined,
					limit: limit === null ? undefined : Number(limit) || undefined,
				}),
			});
		}
		if (request.method === "POST") {
			const body =
				request.headers.get("content-length") === "0"
					? {}
					: await readJson(request, JSON_LIMIT);
			return json(await versions.create(ctx, docId, body), 201);
		}
		throw new ServerCoreError("bad-request", "No such route");
	}
	if (request.method === "POST" && segment === "manifests") {
		return json(
			await versions.manifests(ctx, docId, await readJson(request, JSON_LIMIT)),
		);
	}
	if (request.method === "POST" && segment === "blocks") {
		return json(
			await versions.blocks(
				ctx,
				docId,
				await readJson(request, core.policy(docId).maxPushBytes),
			),
		);
	}
	let versionId: string;
	try {
		versionId = decodeURIComponent(segment);
	} catch {
		throw new ServerCoreError("bad-request", "Bad version id");
	}
	if (action !== undefined) {
		if (request.method === "POST" && action === "restore") {
			return json(await versions.restore(ctx, docId, versionId));
		}
		throw new ServerCoreError("not-found", "No such route");
	}
	if (request.method === "GET") {
		return json(await versions.get(ctx, docId, versionId));
	}
	if (request.method === "PATCH") {
		return json(
			await versions.update(
				ctx,
				docId,
				versionId,
				await readJson(request, JSON_LIMIT),
			),
		);
	}
	if (request.method === "DELETE") {
		await versions.remove(ctx, docId, versionId);
		return new Response(null, {
			status: 204,
			headers: { "cache-control": "no-store" },
		});
	}
	throw new ServerCoreError("bad-request", "No such route");
}

/**
 * A Web-standard `Request → Response` handler for the core's HTTP API:
 *
 * - `GET  {prefix}/docs/{docId}/info`
 * - `GET  {prefix}/docs/{docId}/changes?since=…|page=…&limit=…`
 * - `POST {prefix}/docs/{docId}/push`
 * - `GET|POST {prefix}/docs/{docId}/versions`, `GET|PATCH|DELETE …/versions/{versionId}`,
 *   `POST …/versions/{versionId}/restore`, `POST …/versions/manifests`,
 *   `POST …/versions/blocks` (with the `versions` option)
 *
 * Mount it in anything that speaks `Request` (Hono, Next.js route handlers,
 * Workers, Bun, Deno). The host authenticates first and passes the result as
 * `ctx`, or supplies `context` to derive it from the request.
 */
export function createFetchHandler<C>(
	core: ServerCore<C>,
	options: FetchHandlerOptions<C> = {},
): FetchHandler<C> {
	const prefix = (options.prefix ?? "").replace(/\/+$/, "");
	const reportError =
		options.onError ?? ((error) => console.error("yueditor-server:", error));

	return async (request, ctx) => {
		try {
			const url = new URL(request.url);
			if (
				prefix &&
				url.pathname !== prefix &&
				!url.pathname.startsWith(`${prefix}/`)
			) {
				throw new ServerCoreError("not-found", "No such route");
			}
			const parts = url.pathname
				.slice(prefix.length)
				.split("/")
				.filter(Boolean);
			if (parts.length < 3 || parts.length > 5 || parts[0] !== "docs") {
				throw new ServerCoreError("not-found", "No such route");
			}
			let docId: string;
			try {
				docId = decodeURIComponent(parts[1]);
			} catch {
				throw new ServerCoreError("bad-request", "Bad document id");
			}
			const context =
				ctx !== undefined ? ctx : ((await options.context?.(request)) as C);
			if (parts[2] === "versions") {
				return await versionRoute(
					core,
					request,
					url,
					context,
					docId,
					parts[3],
					parts[4],
				);
			}
			if (parts.length !== 3)
				throw new ServerCoreError("not-found", "No such route");
			const route = `${request.method} ${parts[2]}`;
			switch (route) {
				case "GET info":
					return json(await core.info(context, docId));
				case "GET changes": {
					const limit = url.searchParams.get("limit");
					return json(
						await core.pull(context, docId, {
							since: url.searchParams.get("since") ?? undefined,
							page: url.searchParams.get("page") ?? undefined,
							limit: limit === null ? undefined : Number(limit) || undefined,
						}),
					);
				}
				case "POST push": {
					const body = await readJson(request, core.policy(docId).maxPushBytes);
					return json(await core.push(context, docId, body));
				}
				default:
					throw new ServerCoreError(
						["info", "changes", "push"].includes(parts[2])
							? "bad-request"
							: "not-found",
						"No such route",
					);
			}
		} catch (error) {
			if (error instanceof ServerCoreError) return errorResponse(error);
			reportError(error);
			return errorResponse(new ServerCoreError("internal", "Internal error"));
		}
	};
}
