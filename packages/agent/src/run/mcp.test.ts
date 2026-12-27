import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import { callTool, listTools } from "./mcp";
import { fakeServer, wordsOnly } from "./mcp.fixture";

// Connections are kept by address: each test has its own.
let count = 0;
const address = (key?: string) => ({
	url: `https://tools-${++count}.example.test/mcp`,
	...(key !== undefined && { key }),
});
const signal = () => new AbortController().signal;

function serve(...options: Parameters<typeof fakeServer>) {
	const server = fakeServer(...options);
	vi.stubGlobal("fetch", vi.fn(server.fetch));
	return server;
}

afterEach(() => {
	vi.useRealTimers();
	vi.unstubAllGlobals();
});

describe("listTools", () => {
	it("tells what a server offers, with something said of each", async () => {
		const inputSchema = {
			type: "object",
			properties: { query: { type: "string" } },
		};
		serve({
			info: { name: "docs", title: "Our docs", version: "1" },
			tools: [
				{ name: "search", description: "Search them", inputSchema },
				{ name: "list", title: "List all", inputSchema: { type: "object" } },
				{
					name: "long",
					description: "x".repeat(5000),
					inputSchema: { type: "object" },
				},
			],
		});
		const found = await listTools(address());
		if (typeof found === "string") throw new Error(found);
		expect(found.name).toBe("Our docs");
		expect(found.tools.slice(0, 2)).toEqual([
			{ name: "search", description: "Search them", schema: inputSchema },
			{ name: "list", description: "List all", schema: { type: "object" } },
		]);
		expect(found.tools[2].description).toHaveLength(1500);
	});

	it("understands answers that come as events", async () => {
		serve({
			streams: true,
			tools: [{ name: "search", inputSchema: { type: "object" } }],
		});
		expect(await listTools(address())).toMatchObject({
			tools: [{ name: "search" }],
		});
	});

	// `Buffer` is there in Node, where these run: a search has to be tried in a
	// browser as well (e2e/agent-tools.spec.ts). See patches/ for what it did.
	it.each([
		"client",
		"protocol/content",
		"protocol/http-headers",
		"protocol/jsonrpc",
		"protocol/stateless",
		"transports/streamable-http",
		"transports/transport",
	])("uses nothing that is only in Node: %s", (name) => {
		const dist = "../../../../node_modules/@earendil-works/pi-mcp/dist/";
		const code = readFileSync(
			new URL(`${dist}${name}.js`, import.meta.url),
			"utf8",
		).replace(/^\s*(?:\/\/|\/?\*).*$/gm, "");
		expect(code).not.toMatch(/\bBuffer\.|\bprocess\.|from "node:/);
	});

	it.each([
		["", {}],
		["  ", {}],
		["abc", { authorization: "Bearer abc" }],
		[" abc\n", { authorization: "Bearer abc" }],
		["Bearer abc", { authorization: "Bearer abc" }],
		["Basic eDp5", { authorization: "Basic eDp5" }],
		["X-Api-Key: abc", { "x-api-key": "abc" }],
		["Authorization: Token abc", { authorization: "Token abc" }],
	])("sends %j as %j, and nothing of this page", async (key, sent) => {
		const server = serve();
		expect(typeof (await listTools(address(key)))).toBe("object");
		expect(server.heard.length).toBeGreaterThan(1);
		for (const { headers, init } of server.heard) {
			const { authorization, "x-api-key": own } = Object.fromEntries(headers);
			expect({
				...(authorization !== undefined && { authorization }),
				...(own !== undefined && { "x-api-key": own }),
			}).toEqual(sent);
			expect(init).toMatchObject({
				credentials: "omit",
				referrerPolicy: "no-referrer",
			});
		}
	});

	it.each([
		[401, "key"],
		[403, "key"],
		[404, "url"],
		[429, "busy"],
	])("says for the status %i: %s", async (status, failure) => {
		const server = serve();
		server.refuses = status;
		expect(await listTools(address())).toBe(failure);
	});

	it("says what is wrong with an address, and tries again when asked again", async () => {
		expect(await listTools({ url: "not an address" })).toBe("url");
		const server = fakeServer();
		const fetch = vi
			.fn<typeof globalThis.fetch>()
			.mockRejectedValue(new TypeError("Failed to fetch"));
		vi.stubGlobal("fetch", fetch);
		const there = address();
		expect(await listTools(there)).toBe("cors");
		fetch.mockImplementation(server.fetch);
		expect(await listTools(there)).toMatchObject({ tools: [] });
	});

	it("gives up on a server that never answers", async () => {
		vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
		vi.stubGlobal(
			"fetch",
			vi.fn(() => new Promise<Response>(() => {})),
		);
		const found = listTools(address());
		await vi.advanceTimersByTimeAsync(20_000);
		expect(await found).toBe("cors");
	});
});

describe("callTool", () => {
	it("gives words and pictures apart, and whether it went wrong", async () => {
		const server = serve({
			call: (name) => ({
				isError: name === "fails",
				content: [
					{ type: "text", text: "One" },
					{ type: "image", data: "AAAA", mimeType: "image/png" },
					{ type: "text", text: "Two" },
				],
			}),
		});
		const there = address();
		expect(await callTool(there, "looks", { a: 1 }, signal())).toEqual({
			text: "One\nTwo",
			pictures: [{ mime: "image/png", base64: "AAAA" }],
			wrong: false,
		});
		expect(await callTool(there, "fails", {}, signal())).toMatchObject({
			wrong: true,
		});
		expect(server.of("tools/call")[0].params).toMatchObject({
			name: "looks",
			arguments: { a: 1 },
		});
		// One connection is enough for both.
		expect(server.of("initialize")).toHaveLength(1);
	});

	it("cuts what is too long, by default and as it is told", async () => {
		serve({ call: () => wordsOnly("x".repeat(60_000)) });
		const there = address();
		const { text } = await callTool(there, "long", {}, signal());
		expect(text).toHaveLength(40_000);
		const more = await callTool(there, "long", {}, signal(), 50_000);
		expect(more.text).toHaveLength(50_000);
	});

	it("does not share a connection between two keys", async () => {
		const server = serve();
		const { url } = address();
		await callTool({ url, key: "one" }, "do", {}, signal());
		await callTool({ url, key: "two" }, "do", {}, signal());
		expect(
			server
				.of("tools/call")
				.map(({ headers }) => headers.get("authorization")),
		).toEqual(["Bearer one", "Bearer two"]);
	});

	it("connects once more when its session is over, and does it only once", async () => {
		const call = vi.fn(() => wordsOnly("Done"));
		const server = serve({ call });
		const there = address();
		await listTools(there);
		server.forget();
		expect(await callTool(there, "do", {}, signal())).toMatchObject({
			text: "Done",
		});
		expect(call).toHaveBeenCalledTimes(1);
		expect(server.of("initialize")).toHaveLength(2);
	});

	it("does not go on connecting to a server that is gone", async () => {
		const server = serve();
		const there = address();
		await listTools(there);
		server.refuses = 404;
		await expect(callTool(there, "do", {}, signal())).rejects.toThrow();
		expect(server.of("initialize")).toHaveLength(2);
	});

	it("does not send again what was refused for another reason", async () => {
		const server = serve();
		const there = address();
		await listTools(there);
		server.refuses = 500;
		await expect(callTool(there, "do", {}, signal())).rejects.toThrow();
		expect(server.of("tools/call")).toHaveLength(1);
		expect(server.of("initialize")).toHaveLength(1);
	});

	it("connects anew after it was stopped while a connection failed", async () => {
		const server = fakeServer();
		const first = Promise.withResolvers<Response>();
		const fetch = vi
			.fn<typeof globalThis.fetch>()
			.mockReturnValueOnce(first.promise)
			.mockImplementation(server.fetch);
		vi.stubGlobal("fetch", fetch);
		const there = address();
		const stop = new AbortController();
		const called = callTool(there, "do", {}, stop.signal);
		await vi.waitFor(() => expect(fetch).toHaveBeenCalled());
		stop.abort();
		first.reject(new TypeError("Failed to fetch"));
		await expect(called).rejects.toMatchObject({ name: "AbortError" });
		expect(await callTool(there, "do", {}, signal())).toMatchObject({
			text: "Done",
		});
	});
});
