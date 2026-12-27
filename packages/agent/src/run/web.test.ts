import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fakeServer, wordsOnly } from "./mcp.fixture";
import type { Search } from "./settings";
import type { Connection } from "./types";
import { isKnown, search } from "./web";

const connection: Connection = {
	id: "c",
	service: "custom",
	name: "Example",
	format: "openai",
	url: "https://models.example.test/v1",
	key: "model-key",
	model: "example-chat",
};
const signal = () => new AbortController().signal;

afterEach(() => {
	vi.useRealTimers();
	vi.unstubAllGlobals();
});

/** Exa answers as `free`; everything else goes to `other`. */
function web(
	other: (url: string, init?: RequestInit) => Response | Promise<Response>,
	free: (name: string, args: Record<string, unknown>) => unknown = () =>
		wordsOnly("Title: Free\nURL: https://free.example.test/a"),
) {
	const exa = fakeServer({ call: free });
	const asked: {
		url: string;
		headers: Headers;
		init?: RequestInit;
		body: unknown;
	}[] = [];
	vi.stubGlobal(
		"fetch",
		vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
			const url = String(input);
			if (url.startsWith("https://mcp.exa.ai/")) return exa.fetch(input, init);
			asked.push({
				url,
				init,
				headers: new Headers(init?.headers),
				body: init?.body ? JSON.parse(String(init.body)) : undefined,
			});
			return other(url, init);
		}),
	);
	return { asked, exa };
}
const look = (how: Search, more: Partial<Parameters<typeof search>[1]> = {}) =>
	search("tides today", {
		how,
		key: "search-key",
		count: 3,
		connection,
		signal: signal(),
		...more,
	});

describe("search with a service of its own", () => {
	it.each([
		{
			how: "exa",
			url: "https://api.exa.ai/search",
			header: ["x-api-key", "search-key"],
			body: { query: "tides today", numResults: 3 },
			answer: {
				results: [{ title: "A", url: "https://a.example.test", text: " Aa " }],
			},
			by: "Exa",
		},
		{
			how: "bocha",
			url: "https://api.bochaai.com/v1/web-search",
			header: ["authorization", "Bearer search-key"],
			body: { query: "tides today", count: 3, summary: true },
			answer: {
				data: {
					webPages: {
						value: [
							{ name: "A", url: "https://a.example.test", snippet: "Aa" },
						],
					},
				},
			},
			by: "博查",
		},
		{
			how: "serper",
			url: "https://google.serper.dev/search",
			header: ["x-api-key", "search-key"],
			body: { q: "tides today", num: 3 },
			answer: {
				organic: [
					{ title: "A", link: "https://a.example.test", snippet: "Aa" },
				],
			},
			by: "Serper",
		},
		{
			how: "firecrawl",
			url: "https://api.firecrawl.dev/v2/search",
			header: ["authorization", "Bearer search-key"],
			body: { query: "tides today", limit: 3 },
			answer: {
				data: {
					web: [
						{ title: "A", url: "https://a.example.test", description: "Aa" },
					],
				},
			},
			by: "Firecrawl",
		},
	] as const)("asks $how as it wants to be asked", async (each) => {
		const { asked } = web(() => Response.json(each.answer));
		expect(await look(each.how)).toEqual({
			by: each.by,
			pages: [{ title: "A", url: "https://a.example.test", text: "Aa" }],
		});
		expect(asked).toHaveLength(1);
		expect(asked[0].url).toBe(each.url);
		expect(asked[0].headers.get(each.header[0])).toBe(each.header[1]);
		expect(asked[0].body).toMatchObject(each.body);
		expect(asked[0].init).toMatchObject({
			method: "POST",
			credentials: "omit",
			referrerPolicy: "no-referrer",
			redirect: "error",
		});
	});

	it("leaves out what is no web address, and cuts long texts", async () => {
		web(() =>
			Response.json({
				results: [
					{ title: "Script", url: "javascript:alert(1)" },
					{ title: "None" },
					null,
					{ url: "https://a.example.test", text: "x".repeat(5000) },
				],
			}),
		);
		const { pages } = await look("exa");
		expect(pages).toHaveLength(1);
		expect(pages[0].title).toBe("https://a.example.test");
		expect(pages[0].text).toHaveLength(2000);
	});

	it("takes an answer of another form for nothing found", async () => {
		for (const answer of ["[]", '{"results":"no"}', "not JSON"]) {
			web(() => new Response(answer));
			expect((await look("exa")).pages).toEqual([]);
		}
	});

	it("says who did not answer, and why", async () => {
		const { exa } = web(() => Response.json({}, { status: 401 }));
		await expect(look("serper")).rejects.toMatchObject({
			by: "Serper",
			failure: "key",
		});
		web(() => {
			throw new TypeError("Failed to fetch");
		});
		await expect(look("bocha")).rejects.toMatchObject({
			by: "博查",
			failure: "cors",
		});
		// Who has chosen one does not want another one asked.
		expect(exa.heard).toHaveLength(0);
	});
});

describe("search with the model", () => {
	const page = { title: "A", url: "https://a.example.test" };

	it("asks Anthropic, and takes pages from results and citations", async () => {
		const { asked } = web(() =>
			Response.json({
				content: [
					{ type: "server_tool_use", name: "web_search" },
					{
						type: "web_search_tool_result",
						content: [page, { title: "B", url: "https://b.example.test" }],
					},
					{ type: "text", text: "High " },
					{
						type: "text",
						text: "at nine.",
						citations: [{ ...page, cited_text: "At nine" }],
					},
				],
			}),
		);
		expect(
			await look("model", {
				connection: {
					...connection,
					service: "anthropic",
					format: "anthropic",
				},
			}),
		).toEqual({
			by: "Example",
			answer: "High at nine.",
			pages: [
				{ ...page, text: "At nine" },
				{ title: "B", url: "https://b.example.test", text: "" },
			],
		});
		const [{ url, headers, body }] = asked;
		expect(url).toBe("https://models.example.test/v1/messages");
		expect(headers.get("x-api-key")).toBe("model-key");
		expect(headers.has("authorization")).toBe(false);
		expect(body).toMatchObject({
			model: "example-chat",
			tools: [{ name: "web_search" }],
			messages: [{ content: expect.stringContaining("tides today") }],
		});
	});

	it("asks Gemini", async () => {
		const { asked } = web(() =>
			Response.json({
				candidates: [
					{
						content: { parts: [{ text: "At " }, { text: "nine." }] },
						groundingMetadata: {
							groundingChunks: [{ web: { title: "A", uri: page.url } }, {}],
						},
					},
				],
			}),
		);
		expect(
			await look("model", {
				connection: {
					...connection,
					service: "gemini",
					format: "gemini",
					url: "https://models.example.test",
					model: "models/gemini-3-flash",
				},
			}),
		).toEqual({
			by: "Example",
			answer: "At nine.",
			pages: [{ ...page, text: "" }],
		});
		expect(asked[0].url).toBe(
			"https://models.example.test/v1beta/models/gemini-3-flash:generateContent",
		);
		expect(asked[0].headers.get("x-goog-api-key")).toBe("model-key");
		expect(asked[0].body).toMatchObject({ tools: [{ google_search: {} }] });
	});

	it.each([
		["openai", "responses"],
		["xai", "openai"],
	] as const)("asks %s with responses", async (service, format) => {
		const { asked } = web(() =>
			Response.json({
				output: [
					{ type: "web_search_call" },
					{
						type: "message",
						content: [
							{ text: "At nine.", annotations: [page, page, { type: "x" }] },
						],
					},
				],
			}),
		);
		expect(
			await look("model", { connection: { ...connection, service, format } }),
		).toEqual({
			by: "Example",
			answer: "At nine.",
			pages: [{ ...page, text: "" }],
		});
		expect(asked[0].url).toBe("https://models.example.test/v1/responses");
		expect(asked[0].headers.get("authorization")).toBe("Bearer model-key");
		expect(asked[0].body).toMatchObject({
			tools: [{ type: "web_search" }],
			store: false,
		});
	});

	it.each([
		["openrouter", { tools: [{ type: "openrouter:web_search" }] }],
		["qwen", { enable_search: true }],
	])("asks %s in a chat", async (service, wanted) => {
		const { asked } = web(() =>
			Response.json({
				choices: [
					{
						message: {
							content: "At nine.",
							annotations: [
								{
									type: "url_citation",
									url_citation: { ...page, content: "Nine" },
								},
							],
						},
					},
				],
			}),
		);
		expect(
			await look("model", { connection: { ...connection, service } }),
		).toEqual({
			by: "Example",
			answer: "At nine.",
			pages: [{ ...page, text: "Nine" }],
		});
		expect(asked[0].url).toBe(
			"https://models.example.test/v1/chat/completions",
		);
		expect(asked[0].body).toMatchObject(wanted);
	});

	it("asks nobody else where only the model is to be asked", async () => {
		const { exa } = web(() => Response.json({}, { status: 429 }));
		await expect(
			look("model", { connection: { ...connection, service: "openrouter" } }),
		).rejects.toMatchObject({ by: "Example", failure: "busy" });
		expect(exa.heard).toHaveLength(0);
	});
});

describe("search by itself", () => {
	const own = { ...connection, service: "openrouter" };
	const free = {
		by: "Exa",
		pages: [],
		answer: "Title: Free\nURL: https://free.example.test/a",
	};

	it("asks the model first, and nobody else when it knows", async () => {
		const { exa } = web(() =>
			Response.json({ choices: [{ message: { content: "At nine." } }] }),
		);
		expect(await look("auto", { connection: own })).toMatchObject({
			by: "Example",
			answer: "At nine.",
		});
		expect(exa.heard).toHaveLength(0);
	});

	it.each([
		["refuses", () => Response.json({}, { status: 400 })],
		["says nothing", () => Response.json({ choices: [] })],
		[
			"cannot be reached",
			() => {
				throw new TypeError("Failed to fetch");
			},
		],
	])("asks the free one when the model %s", async (_, other) => {
		const { asked, exa } = web(other);
		expect(await look("auto", { connection: own })).toEqual(free);
		expect(asked).toHaveLength(1);
		expect(exa.of("tools/call")[0].params).toMatchObject({
			name: "web_search_exa",
			arguments: { query: "tides today", numResults: 3 },
		});
	});

	it("goes to the free one at once for a service that has no search", async () => {
		const { asked } = web(() => Response.json({}));
		expect(await look("auto")).toEqual(free);
		expect(await look("free", { connection: own })).toEqual(free);
		expect(asked).toHaveLength(0);
	});

	it("asks nobody after it was stopped", async () => {
		const stop = new AbortController();
		const { exa } = web(() => {
			stop.abort();
			throw new DOMException("Stopped", "AbortError");
		});
		await expect(
			look("auto", { connection: own, signal: stop.signal }),
		).rejects.toMatchObject({ name: "AbortError" });
		expect(exa.heard).toHaveLength(0);
	});

	it("says when the free one fails or finds nothing", async () => {
		for (const answer of [
			{ ...wordsOnly("Busy"), isError: true },
			wordsOnly(""),
		]) {
			web(
				() => Response.json({}),
				() => answer,
			);
			await expect(look("free")).rejects.toMatchObject({
				by: "Exa",
				failure: "other",
			});
		}
	});
});

describe("readPage", () => {
	// It remembers whom it could not reach.
	let readPage: typeof import("./web").readPage;
	beforeEach(async () => {
		vi.resetModules();
		({ readPage } = await import("./web"));
	});
	const url = "https://a.example.test/x?y=1";

	it("gives a long page in pieces that belong together", async () => {
		const text = `${"a".repeat(19_999)}🙂${"b".repeat(3000)}`;
		const { asked, exa } = web(() => new Response(text));
		const first = await readPage(url, 0, signal());
		expect(first).toEqual({
			by: "Jina",
			text: "a".repeat(19_999),
			next: 19_999,
		});
		const second = await readPage(url, first.next ?? 0, signal());
		expect(second).toEqual({ by: "Jina", text: `🙂${"b".repeat(3000)}` });
		expect(await readPage(url, 90_000, signal())).toEqual({
			by: "Jina",
			text: "",
		});
		expect(asked[0].url).toBe(`https://r.jina.ai/${url}`);
		expect(asked[0].init).toMatchObject({
			credentials: "omit",
			referrerPolicy: "no-referrer",
		});
		expect(exa.heard).toHaveLength(0);
	});

	/** As it answers: a piece, and where the next one begins. */
	const pieces =
		(text: string) => (_: string, args: Record<string, unknown>) => {
			const from = Number(args.offset ?? 0);
			const to = Math.min(from + Number(args.maxCharacters), text.length);
			const more = `Call web_fetch_exa with this URL and offset=${to} to read more.`;
			return wordsOnly(
				from >= text.length
					? `[Offset ${from} is past the end of this page, which has ${text.length} characters.]`
					: `${text.slice(from, to)}\n\n[Showing characters ${from} to ${to}. ${to < text.length ? more : "This is the end of the page."}]`,
			);
		};

	it("asks Exa when Jina fails, and also then goes on to the end", async () => {
		const text = "x".repeat(130_000);
		const { exa } = web(() => new Response("", { status: 429 }), pieces(text));
		let read = "";
		let at: number | undefined = 0;
		for (let i = 0; at !== undefined && i < 9; i++) {
			const piece = await readPage(url, at, signal());
			expect(piece.by).toBe("Exa");
			read += piece.text;
			at = piece.next;
		}
		expect(at).toBeUndefined();
		expect(read).toBe(text);
		expect(exa.of("tools/call")[1].params).toMatchObject({
			name: "web_fetch_exa",
			arguments: { urls: [url], offset: 20_000 },
		});
		expect(await readPage(url, 200_000, signal())).toEqual({
			by: "Exa",
			text: "",
		});
	});

	it("does not wait long for Jina, and for a while asks Exa first", async () => {
		vi.useFakeTimers();
		const { asked } = web(
			(_, init) =>
				new Promise((_, reject) => {
					init?.signal?.addEventListener("abort", () =>
						reject(new DOMException("Stopped", "AbortError")),
					);
				}),
			() => wordsOnly("Words"),
		);
		const first = readPage(url, 0, signal());
		await vi.advanceTimersByTimeAsync(10_000);
		expect(await first).toEqual({ by: "Exa", text: "Words" });
		expect(asked).toHaveLength(1);
		expect(await readPage(url, 0, signal())).toMatchObject({ by: "Exa" });
		expect(asked).toHaveLength(1);
		await vi.advanceTimersByTimeAsync(10 * 60_000);
		const later = readPage(url, 0, signal());
		await vi.advanceTimersByTimeAsync(10_000);
		await later;
		expect(asked).toHaveLength(2);
	});

	it('tells nobody what stands behind "#"', async () => {
		const { asked, exa } = web(
			() => new Response("", { status: 500 }),
			() => wordsOnly("Words"),
		);
		await readPage(`${url}#words of the note`, 0, signal());
		expect(asked[0].url).toBe(`https://r.jina.ai/${url}`);
		expect(JSON.stringify(exa.of("tools/call")[0].params)).not.toContain(
			"words of the note",
		);
	});

	it("says who failed last, and asks nobody after it was stopped", async () => {
		const { exa } = web(() => {
			throw new TypeError("Failed to fetch");
		});
		exa.refuses = 429;
		await expect(readPage(url, 0, signal())).rejects.toMatchObject({
			by: "Exa",
			failure: "busy",
		});
		vi.resetModules();
		({ readPage } = await import("./web"));
		const stop = new AbortController();
		const next = web(() => {
			stop.abort();
			throw new DOMException("Stopped", "AbortError");
		});
		await expect(readPage(url, 0, stop.signal)).rejects.toMatchObject({
			name: "AbortError",
		});
		expect(next.exa.heard).toHaveLength(0);
	});
});

describe("isKnown", () => {
	it.each([
		// Address, and where it was.
		["https://a.test/x", "https://a.test/x"],
		["https://a.test/x", "See https://a.test/x, or not"],
		["https://a.test/x", "See https://a.test/x."],
		["https://a.test/x", "Have you read https://a.test/x?"],
		["https://a.test/x", "Look: https://a.test/x... and then"],
		["https://a.test/x", "[words](https://a.test/x)and more"],
		["https://a.test/x", "<https://a.test/x>"],
		["https://a.test/x", "**https://a.test/x**"],
		["https://a.test/x", "看https://a.test/x。然后"],
		["https://a.test/x", "（https://a.test/x），"],
		["https://a.test/x", "看https://a.test/x这一页"],
		// In JSON, as the blocks of a note are.
		["https://a.test/x", JSON.stringify({ link: "https://a.test/x" })],
		["https://a.test/x", JSON.stringify("one\nhttps://a.test/x.\ntwo")],
		["https://a.test/x", JSON.stringify("one\na.test/x\ntwo")],
		// The same one, written another way.
		["https://a.test/x", "http://a.test/x"],
		["http://a.test/x", "https://a.test/x"],
		["HTTPS://a.test/x", "https://a.test/x"],
		["https://a.test/x/", "https://a.test/x"],
		["https://a.test/x", "https://a.test/x/"],
		["https://a.test", "https://a.test/"],
		["https://www.a.test/x", "https://a.test/x"],
		["https://a.test/x", "https://www.a.test/x"],
		["https://a.test/x", "a.test/x"],
		["https://a.test/x", "www.a.test/x"],
		["https://a.test/x", "https://a.test/x#part"],
		["https://a.test/x#part", "https://a.test/x"],
		[" https://a.test/x ", "https://a.test/x"],
		["https://a.test/x?q=1&r=2", "https://a.test/x?q=1&r=2"],
		["https://a.test/维基/中文", "https://a.test/维基/中文"],
		["https://a.test/x_(y)", "https://a.test/x_(y)"],
		// It is there twice, and once as itself.
		["https://a.test/x", "https://a.test/xy and https://a.test/x"],
	])("knows %s from %s", (url, source) => {
		expect(isKnown(url, ["nothing", source])).toBe(true);
	});

	it.each([
		// More than was there: this is how words of a note could be carried away.
		["https://a.test/x?q=secret", "https://a.test/x"],
		["https://a.test/x/secret", "https://a.test/x"],
		["https://a.test/x/secret", "https://a.test/x/"],
		["https://a.test/xsecret", "https://a.test/x"],
		["https://a.test/x&q=secret", "https://a.test/x"],
		["https://a.test/x?q=1&r=secret", "https://a.test/x?q=1"],
		["https://secret.a.test/x", "https://a.test/x"],
		["https://secret@a.test/x", "https://a.test/x"],
		["https://a.test:8443/x", "https://a.test/x"],
		["https://a.test/x////", "https://a.test/x"],
		// Words of the note that stand right after an address in it.
		["https://a.test/x my secret", "See https://a.test/x my secret"],
		["https://a.test/x\nmy", "See https://a.test/x\nmy secret"],
		["https://a.test/x。我的秘密", "看https://a.test/x。我的秘密"],
		["https://a.test/x，秘密", "看https://a.test/x，秘密"],
		[
			'https://a.test/x"},{"text":"secret',
			'[{"text":"https://a.test/x"},{"text":"secret"}]',
		],
		// Less than was there, or another one.
		["https://a.test/x", "https://a.test/xy"],
		["https://a.test/x", "https://a.test/x/y"],
		["https://a.test/x", "https://a.test/x?q=1"],
		["https://a.test/x", "https://a.test/x.pdf"],
		["https://a.test/x", "https://a.test/x-y"],
		["https://a.test", "https://a.test.example/x"],
		["https://a.test", "https://a.test:8443/x"],
		["https://a.test", "https://a.test@example.test"],
		["https://a.test/x", "https://sub.a.test/x"],
		["https://a.test/x", "https://not-a.test/x"],
		["https://a.test/x", "https://nota.test/x"],
		["https://a.test", "someone@a.test"],
		["https://a.test/x", "https://b.test/a.test/x"],
		["https://a.test/X", "https://a.test/x"],
		// No address of a page.
		["a.test/x", "a.test/x"],
		["ftp://a.test/x", "ftp://a.test/x"],
		["javascript:a.test", "javascript:a.test"],
		["https://localhost/x", "https://localhost/x"],
		["https://", "https://"],
		["", ""],
	])("does not know %j from %j", (url, source) => {
		expect(isKnown(url, [source])).toBe(false);
	});

	it("knows nothing where nothing was said, and does not join what was", () => {
		expect(isKnown("https://a.test/x", [])).toBe(false);
		expect(isKnown("https://a.test/x", ["https://a.test/", "x"])).toBe(false);
	});
});
