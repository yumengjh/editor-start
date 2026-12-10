import type { ServerCore } from "./core.js";
import { createFetchHandler, type FetchHandlerOptions } from "./fetch.js";

/** The part of a Hono `Context` the adapter uses; Hono itself is not imported. */
export interface HonoContextLike {
	req: { raw: Request };
}

export interface HonoHandlerOptions<C, H extends HonoContextLike>
	extends Omit<FetchHandlerOptions<C>, "context"> {
	/** Build the authorization context, e.g. `(c) => c.get("user")`. */
	context?: (c: H) => C | Promise<C>;
}

/**
 * A Hono handler for the core's routes:
 *
 * ```ts
 * app.all("/api/yueditor/*", honoHandler(core, { prefix: "/api/yueditor", context: (c) => c.get("user") }));
 * ```
 */
export function honoHandler<C, H extends HonoContextLike = HonoContextLike>(
	core: ServerCore<C>,
	options: HonoHandlerOptions<C, H> = {},
): (c: H) => Promise<Response> {
	const { context, ...rest } = options;
	const handle = createFetchHandler(core, rest);
	return async (c) =>
		handle(c.req.raw, context ? await context(c) : (undefined as C));
}
