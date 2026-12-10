import { describe, expect, it } from "vitest";
import { createServerCore } from "./core";
import { createFetchHandler } from "./fetch";
import { honoHandler } from "./hono";
import { createMemoryStorage } from "./storage/memory";
import { paragraph } from "./testing";

function setup() {
	const core = createServerCore<{ user: string } | undefined>({
		storage: createMemoryStorage(),
		authorize: (ctx) => ctx !== undefined,
		policy: { maxPushBytes: 2048 },
	});
	const handle = createFetchHandler(core, {
		prefix: "/api/yueditor/",
		context: (request) => {
			const user = request.headers.get("x-user");
			return user ? { user } : undefined;
		},
		onError: () => {},
	});
	return { core, handle };
}

const url = (path: string) => `http://host/api/yueditor${path}`;
const headers = { "x-user": "me", "content-type": "application/json" };

describe("fetch handler", () => {
	it("serves info, push and changes", async () => {
		const { handle } = setup();
		const info = await handle(
			new Request(url("/docs/post%2F1/info"), { headers }),
		);
		expect(info.status).toBe(200);
		expect(await info.json()).toMatchObject({
			protocol: 1,
			model: "blocks/v1",
			exists: false,
			can: { write: true },
		});

		const push = await handle(
			new Request(url("/docs/post%2F1/push"), {
				method: "POST",
				headers,
				body: JSON.stringify({
					v: 1,
					model: "blocks/v1",
					pushId: "p1",
					base: "",
					changes: [
						{
							op: "put",
							id: "a",
							block: paragraph("a", "A"),
							baseHash: null,
							after: null,
						},
					],
				}),
			}),
		);
		expect(push.headers.get("cache-control")).toBe("no-store");
		const pushed = await push.json();
		expect(pushed).toMatchObject({ status: "ok", cursor: "1.1" });

		const changes = await handle(
			new Request(url("/docs/post%2F1/changes?since="), { headers }),
		);
		expect(await changes.json()).toMatchObject({
			exists: true,
			reset: true,
			cursor: "1.1",
			changes: [{ id: "a" }],
		});
	});

	it("maps errors to status codes", async () => {
		const { handle } = setup();
		const anonymous = await handle(new Request(url("/docs/d/info")));
		expect(anonymous.status).toBe(403);
		expect(await anonymous.json()).toEqual({
			error: {
				code: "forbidden",
				message: "Not allowed to read this document",
			},
		});
		expect((await handle(new Request(url("/nope"), { headers }))).status).toBe(
			404,
		);
		expect(
			(await handle(new Request("http://host/other/docs/d/info", { headers })))
				.status,
		).toBe(404);
		expect(
			(await handle(new Request(url("/docs/d/changes?since=bad"), { headers })))
				.status,
		).toBe(400);
		const notJson = await handle(
			new Request(url("/docs/d/push"), { method: "POST", headers, body: "{" }),
		);
		expect(notJson.status).toBe(400);
		const big = await handle(
			new Request(url("/docs/d/push"), {
				method: "POST",
				headers,
				body: JSON.stringify({ pad: "x".repeat(4096) }),
			}),
		);
		expect(big.status).toBe(413);
		const text = await handle(
			new Request(url("/docs/d/push"), {
				method: "POST",
				headers: { "x-user": "me" },
				body: "{}",
			}),
		);
		expect(text.status).toBe(415);
	});

	it("works through the Hono adapter with a context from the Hono context", async () => {
		const { core } = setup();
		const handler = honoHandler(core, {
			prefix: "/api/yueditor",
			context: (c: { req: { raw: Request }; user: string }) => ({
				user: c.user,
			}),
		});
		const res = await handler({
			req: { raw: new Request(url("/docs/d/info")) },
			user: "me",
		});
		expect(res.status).toBe(200);
	});
});
