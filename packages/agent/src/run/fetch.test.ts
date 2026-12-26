import { afterEach, describe, expect, it, vi } from "vitest";
import { explain, plainFetch } from "./fetch";

const endpoint = "https://api.example/v1";
const credential = "example-placeholder";

afterEach(() => vi.unstubAllGlobals());

describe("plainFetch", () => {
	it("keeps authentication and protocol headers and passes the other options through", async () => {
		const send = vi.fn<typeof fetch>().mockResolvedValue(new Response());
		vi.stubGlobal("fetch", send);
		const { signal } = new AbortController();
		const headers = {
			Authorization: `Bearer ${credential}`,
			"x-api-key": credential,
			"X-Goog-Api-Key": credential,
			"Anthropic-Version": "2023-06-01",
			"Anthropic-Beta": "example",
			"Anthropic-Dangerous-Direct-Browser-Access": "true",
			"Content-Type": "application/json",
			Accept: "application/json",
			"X-Stainless-Arch": "test",
			"User-Agent": "test",
		};
		await plainFetch()(endpoint, {
			method: "POST",
			body: "{}",
			signal,
			headers,
		});
		const [url, init] = send.mock.calls[0];
		expect(url).toBe(endpoint);
		expect(init).toMatchObject({ method: "POST", body: "{}", signal });
		expect(Object.fromEntries(new Headers(init?.headers))).toEqual({
			authorization: `Bearer ${credential}`,
			"x-api-key": credential,
			"x-goog-api-key": credential,
			"anthropic-version": "2023-06-01",
			"anthropic-beta": "example",
			"anthropic-dangerous-direct-browser-access": "true",
			"content-type": "application/json",
			accept: "application/json",
		});
	});

	it("inherits a Request's headers and replaces them when init supplies its own", async () => {
		const send = vi.fn<typeof fetch>().mockResolvedValue(new Response());
		vi.stubGlobal("fetch", send);
		const input = new Request(endpoint, {
			method: "POST",
			body: "{}",
			headers: { authorization: credential, "user-agent": "test" },
		});
		const request = plainFetch(["Authorization", "Accept", "User-Agent"]);
		await request(input);
		await request(input, { headers: [["accept", "application/json"]] });
		expect(
			send.mock.calls.map(([source, init]) => {
				expect(source).toBe(input);
				return Object.fromEntries(new Headers(init?.headers));
			}),
		).toEqual([{ authorization: credential }, { accept: "application/json" }]);
	});

	it("returns a fixed error without keeping the original rejection or abort reason", async () => {
		const failure = new TypeError(`Failed to fetch ${credential}`);
		vi.stubGlobal("fetch", vi.fn<typeof fetch>().mockRejectedValue(failure));
		const result = await plainFetch()(endpoint).catch(
			(error: unknown) => error,
		);
		expect(result).toMatchObject({ message: "cors", name: "FetchFailure" });
		expect((result as Error).stack).not.toContain(credential);
		expect(result).not.toHaveProperty("cause");
		const controller = new AbortController();
		controller.abort(new Error(credential));
		const aborted = new Request(endpoint, { signal: controller.signal });
		await expect(plainFetch()(aborted)).rejects.toMatchObject({
			name: "AbortError",
			message: "stopped",
		});
	});
});

describe("explain", () => {
	it("classifies responses and provider failures without returning their details", () => {
		for (const [status, kind] of [
			[401, "key"],
			[403, "key"],
			[402, "money"],
			[404, "url"],
			[405, "url"],
			[429, "busy"],
			[503, "busy"],
			[500, "other"],
		] as const)
			expect(explain(new Error(credential), { status })).toBe(kind);
		expect(explain({ code: "insufficient_quota", status: 429 })).toBe("money");
		expect(explain({ message: "账户余额不足，请充值", status: 429 })).toBe(
			"money",
		);
		expect(explain({ code: "model_not_found", status: 404 })).toBe("model");
		expect(explain(new Error("This model does not support tools"))).toBe(
			"model",
		);
		expect(explain(new Error("Invalid URL"))).toBe("url");
		expect(explain(new DOMException(credential, "AbortError"))).toBe("stopped");
	});

	it("finds the reason in what an SDK wrapped", async () => {
		vi.stubGlobal("fetch", async () => {
			throw new TypeError("Failed to fetch");
		});
		vi.stubGlobal("navigator", { onLine: true });
		const inner = await plainFetch()(endpoint).catch((error: unknown) => error);
		const wrapped = Object.assign(new Error("Connection error."), {
			cause: inner,
		});
		expect(explain(wrapped)).toBe("cors");
		expect(explain(Object.assign(new Error("again"), { cause: wrapped }))).toBe(
			"cors",
		);
	});

	it("recognizes offline before a browser's opaque connection failure", () => {
		vi.stubGlobal("navigator", { onLine: false });
		expect(explain(new TypeError("Load failed"))).toBe("offline");
		vi.stubGlobal("navigator", { onLine: true });
		expect(explain(new TypeError("Load failed"))).toBe("cors");
		expect(explain(undefined)).toBe("other");
	});
});
