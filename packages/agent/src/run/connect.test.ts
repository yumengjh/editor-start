import { afterEach, describe, expect, it, vi } from "vitest";
import {
	browserKeys,
	connectionBase,
	listModels,
	newConnection,
	shortModel,
} from "./connect";
import type { Service } from "./services";
import type { Connection } from "./types";

const connection: Connection = {
	id: "connection",
	service: "custom",
	name: "Example",
	format: "openai",
	url: "https://example.test/gateway///",
	key: "test-key",
	model: "example-chat",
};

const json = (body: unknown, status = 200) =>
	new Response(JSON.stringify(body), { status });

afterEach(() => vi.unstubAllGlobals());

describe("connectionBase", () => {
	it.each([
		["openai", "http://localhost:11434/", "http://localhost:11434/v1"],
		["responses", "https://example.test/v1/", "https://example.test/v1"],
		["openai", "https://example.test/api/v3//", "https://example.test/api/v3"],
		[
			"anthropic",
			"https://example.test/gateway//",
			"https://example.test/gateway/v1",
		],
		[
			"gemini",
			"https://example.test/gateway",
			"https://example.test/gateway/v1beta",
		],
		[
			"gemini",
			"https://example.test/gateway/v1beta1/",
			"https://example.test/gateway/v1beta1",
		],
		["gemini", "https://example.test/v1", "https://example.test/v1"],
	] satisfies [
		Connection["format"],
		string,
		string,
	][])("normalizes %s at %s", (format, url, base) => {
		expect(connectionBase({ ...connection, format, url })).toBe(base);
	});

	it.each([
		"https://user:password@example.test",
		"https://user@example.test",
		"file:///models",
		"relative/path",
		"https://example.test?query=value",
		"https://example.test#fragment",
	])("rejects an unsupported base %s", (url) => {
		expect(() => connectionBase({ ...connection, url })).toThrow("Invalid URL");
	});
});

it("leaves out whose a model is where there is little room", () => {
	expect(shortModel("Pro/deepseek-ai/DeepSeek-V4")).toBe("DeepSeek-V4");
	expect(shortModel("qwen3:8b")).toBe("qwen3:8b");
	expect(shortModel("odd/")).toBe("odd/");
});

describe("listModels", () => {
	it("asks SiliconFlow only for those one can talk to", async () => {
		const fetch = vi
			.fn<typeof globalThis.fetch>()
			.mockResolvedValue(json({ data: [{ id: "a/chat" }] }));
		await listModels({ ...connection, service: "siliconflow" }, { fetch });
		expect(String(fetch.mock.calls[0][0])).toMatch(/\/models\?sub_type=chat$/);
	});

	it.each([
		["siliconflow", "?sub_type=text-to-image"],
		["openrouter", "?output_modalities=image"],
		["openai", ""],
	])("asks %s for those that make pictures", async (service, query) => {
		const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValue(
			json({
				data: [
					{ id: "gpt-5" },
					{ id: "gpt-image-1" },
					{ id: "black-forest-labs/FLUX.1-schnell" },
					{ id: "doubao-seedream-4-0" },
					{ id: "text-embedding-3-small" },
				],
			}),
		);
		const found = await listModels(
			{ ...connection, service, use: "pictures" },
			{ fetch },
		);
		expect(fetch.mock.calls[0][0]).toBe(
			`https://example.test/gateway/v1/models${query}`,
		);
		expect([...found].sort()).toEqual([
			"black-forest-labs/FLUX.1-schnell",
			"doubao-seedream-4-0",
			"gpt-image-1",
		]);
	});

	it("offers all models for pictures where no name says that it makes some", async () => {
		const fetch = vi
			.fn<typeof globalThis.fetch>()
			.mockImplementation(async () =>
				json({ data: [{ id: "house-model" }, { id: "tts-1" }] }),
			);
		const found = await listModels(
			{ ...connection, use: "pictures" },
			{ fetch },
		);
		expect([...found].sort()).toEqual(["house-model", "tts-1"]);
		// To talk to, one that only speaks is still left out.
		expect(await listModels(connection, { fetch })).toEqual(["house-model"]);
	});

	it.each([
		"openai",
		"responses",
	] as const)("lists %s models with bearer auth", async (format) => {
		const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValue(
			json({
				data: [
					{ id: "gpt-4o-2024-08-06" },
					{ id: "gpt-4o" },
					{ id: "gpt-5" },
					{ id: "gpt-5" },
					{ id: "text-embedding-3-small" },
					{ id: "tts-1" },
					{ id: "whisper-1" },
					{ id: "gpt-image-1" },
					{ id: "omni-moderation-latest" },
					{ id: "BAAI/bge-reranker-v2-m3" },
					{ id: "BAAI/bge-m3" },
					{ id: "nomic-embed-text" },
					{ id: "gpt-4o-mini-transcribe" },
					{ id: "Qwen/Qwen2.5-VL-72B-Instruct" },
					{ id: 12 },
					null,
				],
			}),
		);
		const found = await listModels({ ...connection, format }, { fetch });
		expect(found).toEqual([
			"Qwen/Qwen2.5-VL-72B-Instruct",
			"gpt-5",
			"gpt-4o",
			"gpt-4o-2024-08-06",
		]);
		expect(fetch).toHaveBeenCalledTimes(1);
		expect(fetch.mock.calls[0]?.[0]).toBe(
			"https://example.test/gateway/v1/models",
		);
		expect([...new Headers(fetch.mock.calls[0]?.[1]?.headers)]).toEqual([
			["authorization", "Bearer test-key"],
		]);
	});

	it("follows Anthropic cursors using the version and API key headers", async () => {
		const fetch = vi
			.fn<typeof globalThis.fetch>()
			.mockResolvedValueOnce(
				json({
					data: [{ id: "claude-sonnet-4-5" }],
					has_more: true,
					last_id: "opaque & cursor",
				}),
			)
			.mockResolvedValueOnce(
				json({ data: [{ id: "claude-sonnet-4-6" }], has_more: false }),
			);
		expect(
			await listModels({ ...connection, format: "anthropic" }, { fetch }),
		).toEqual(["claude-sonnet-4-6", "claude-sonnet-4-5"]);
		expect(fetch.mock.calls.map(([url]) => url)).toEqual([
			"https://example.test/gateway/v1/models",
			"https://example.test/gateway/v1/models?after_id=opaque+%26+cursor",
		]);
		expect([...new Headers(fetch.mock.calls[1]?.[1]?.headers)]).toEqual([
			["anthropic-version", "2023-06-01"],
			["x-api-key", "test-key"],
		]);
		expect(fetch.mock.calls.map(([, init]) => init?.redirect)).toEqual([
			"error",
			"error",
		]);
	});

	it("follows Gemini pages and requires generateContent", async () => {
		const model = (name: string, ...supportedGenerationMethods: string[]) => ({
			name,
			supportedGenerationMethods,
		});
		const fetch = vi
			.fn<typeof globalThis.fetch>()
			.mockResolvedValueOnce(
				json({
					nextPageToken: "next/1",
					models: [
						model("models/gemini-2.5-flash", "generateContent"),
						model("models/embedding-001", "embedContent"),
						model("models/some-other-service-model", "countTokens"),
						model("models/gemini-2.5-flash-tts", "generateContent"),
					],
				}),
			)
			.mockResolvedValueOnce(
				json({
					models: [
						model("models/gemini-3-flash", "generateContent"),
						model("models/gemini-2.5-flash", "generateContent"),
					],
				}),
			);
		expect(
			await listModels({ ...connection, format: "gemini" }, { fetch }),
		).toEqual(["gemini-3-flash", "gemini-2.5-flash"]);
		expect(fetch.mock.calls.map(([url]) => url)).toEqual([
			"https://example.test/gateway/v1beta/models",
			"https://example.test/gateway/v1beta/models?pageToken=next%2F1",
		]);
		expect([...new Headers(fetch.mock.calls[1]?.[1]?.headers)]).toEqual([
			["x-goog-api-key", "test-key"],
		]);
	});

	it("rejects invalid URLs before fetching and classifies fetch and HTTP failures", async () => {
		const fetch = vi
			.fn<typeof globalThis.fetch>()
			.mockResolvedValueOnce(json({}, 401))
			.mockResolvedValueOnce(
				json({ error: { code: "insufficient_quota" } }, 429),
			)
			.mockResolvedValueOnce(json({}, 404))
			.mockRejectedValueOnce(new TypeError("Failed to fetch"));
		await expect(
			listModels(
				{ ...connection, url: "https://user:secret@example.test" },
				{ fetch },
			),
		).resolves.toBe("url");
		expect(fetch).not.toHaveBeenCalled();
		for (const failure of ["key", "money", "url", "cors"]) {
			await expect(listModels(connection, { fetch })).resolves.toBe(failure);
		}
	});

	it("stops on a repeated cursor", async () => {
		const fetch = vi
			.fn<typeof globalThis.fetch>()
			.mockImplementation(async () => json({ nextPageToken: "again" }));
		await expect(
			listModels({ ...connection, format: "gemini" }, { fetch }),
		).resolves.toBe("other");
		expect(fetch).toHaveBeenCalledTimes(2);
	});
});

describe("browserKeys", () => {
	it("keeps a forgetful connection in memory and removes its previously saved copy", async () => {
		const data = new Map<string, string>();
		vi.stubGlobal("localStorage", {
			getItem: (name: string) => data.get(name) ?? null,
			setItem: (name: string, value: string) => data.set(name, value),
		});
		const store = browserKeys("connections");
		const other = { ...connection, id: "other", key: "other-test-key" };
		const privateConnection = { ...connection, forget: true };
		await store.write([connection, other]);
		expect(await browserKeys("connections").read()).toEqual([
			connection,
			other,
		]);
		await store.write([privateConnection, other]);
		expect(await store.read()).toEqual([privateConnection, other]);
		expect(await browserKeys("connections").read()).toEqual([other]);
		expect(await browserKeys().read()).toEqual([]);
	});

	it("skips damaged and forgetful stored entries and ignores corrupt JSON", async () => {
		const getItem = vi
			.fn()
			.mockReturnValueOnce(
				JSON.stringify([
					null,
					{ ...connection, model: 1 },
					{ ...connection, forget: true },
					connection,
				]),
			)
			.mockReturnValueOnce("{broken");
		vi.stubGlobal("localStorage", { getItem });
		const store = browserKeys();
		expect(await store.read()).toEqual([connection]);
		expect(await store.read()).toEqual([]);
	});

	it("keeps a usable snapshot if storage access or writes throw", async () => {
		const fail = () => {
			throw new Error("Storage unavailable");
		};
		vi.stubGlobal("localStorage", { getItem: fail, setItem: fail });
		const store = browserKeys();
		expect(await store.read()).toEqual([]);
		const draft = { ...connection };
		await store.write([draft]);
		draft.key = "changed";
		const [loaded] = await store.read();
		expect(loaded).toEqual(connection);
		if (loaded) loaded.key = "changed again";
		expect(await store.read()).toEqual([connection]);
	});
});

it("fills presets and makes an RFC 4122 v4 ID without randomUUID", () => {
	const getRandomValues = vi.fn((bytes: Uint8Array) => bytes.fill(255));
	vi.stubGlobal("crypto", { getRandomValues });
	const service: Service = {
		id: "gemini",
		name: "Gemini",
		url: "https://example.test",
		format: "gemini",
		direct: "yes",
	};
	expect(newConnection(service, "test-key")).toEqual({
		id: "ffffffff-ffff-4fff-bfff-ffffffffffff",
		service: "gemini",
		name: "Gemini",
		url: "https://example.test",
		format: "gemini",
		key: "test-key",
		model: "",
	});
	expect(getRandomValues).toHaveBeenCalledTimes(1);
	const randomUUID = vi.fn(() => "00000000-0000-4000-8000-000000000000");
	vi.stubGlobal("crypto", { randomUUID, getRandomValues });
	expect(newConnection(service, "test-key").id).toBe(
		"00000000-0000-4000-8000-000000000000",
	);
	expect(randomUUID).toHaveBeenCalledTimes(1);
	expect(getRandomValues).toHaveBeenCalledTimes(1);
});
