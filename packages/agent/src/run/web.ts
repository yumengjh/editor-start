/** Looks things up on the web, and reads pages. */
import { connectionBase } from "./connect";
import { clip } from "./context";
import { explain, type Failure } from "./fetch";
import type { Search } from "./settings";
import type { Connection } from "./types";

export interface Page {
	title: string;
	url: string;
	text: string;
}
export interface Looked {
	/** In its own words, where a model has looked. */
	answer?: string;
	pages: Page[];
	/** Who was asked, for the user. */
	by: string;
}

/** Free, and open to web pages: https://exa.ai/docs/reference/exa-mcp */
const FREE = "https://mcp.exa.ai/mcp";
const READER = "https://r.jina.ai/";
const PAGE_LIMIT = 20_000;

/** Services with a search of their own that a key for them can use. */
const OWN = new Set([
	"openai",
	"anthropic",
	"gemini",
	"openrouter",
	"xai",
	"qwen",
]);
export const searchesItself = ({ service }: Connection) => OWN.has(service);
/** Those that need a key of their own. */
export const NEEDS_KEY: readonly Search[] = [
	"exa",
	"bocha",
	"serper",
	"firecrawl",
];

export class WebError extends Error {
	constructor(
		readonly failure: Failure,
		readonly by: string,
	) {
		super(failure);
	}
}

type Json = Record<string, unknown>;
const isObject = (value: unknown): value is Json =>
	Boolean(value) && typeof value === "object";
/** `into(found, "a", 0, "b")`, and undefined where there is nothing. */
function into(value: unknown, ...path: (string | number)[]): unknown {
	let found = value;
	for (const key of path) found = isObject(found) ? found[key] : undefined;
	return found;
}
const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);
const words = (value: unknown) => (typeof value === "string" ? value : "");

async function post(
	by: string,
	url: string,
	headers: Record<string, string>,
	body: unknown,
	signal: AbortSignal,
): Promise<unknown> {
	let response: Response;
	try {
		response = await fetch(url, {
			method: "POST",
			headers: { "content-type": "application/json", ...headers },
			body: JSON.stringify(body),
			signal,
			credentials: "omit",
			referrerPolicy: "no-referrer",
			redirect: "error",
		});
	} catch (error) {
		signal.throwIfAborted();
		throw new WebError(explain(error), by);
	}
	const answer = await response.json().catch(() => null);
	if (!response.ok)
		throw new WebError(explain(into(answer, "error"), response), by);
	return answer;
}

const pagesOf = (
	found: unknown,
	title: string,
	url: string,
	...text: string[]
): Page[] =>
	list(found).flatMap((each) => {
		const address = words(into(each, url));
		if (!/^https?:/i.test(address)) return [];
		const said = text.map((key) => words(into(each, key))).find(Boolean) ?? "";
		return [
			{
				title: words(into(each, title)) || address,
				url: address,
				text: clip(said.trim(), 2000),
			},
		];
	});
const once = (pages: Page[]) => [
	...new Map(pages.map((page) => [page.url, page])).values(),
];

/** With the search that the service of the model has, in a request of its own. */
async function byModel(
	connection: Connection,
	query: string,
	signal: AbortSignal,
): Promise<Looked> {
	const { service, format, key, model, name: by } = connection;
	const base = connectionBase(connection);
	const ask = `Search the web for this, and say what you find: facts, figures and dates, each with the page it is from. Be brief.\n\n${query}`;
	const bearer = { authorization: `Bearer ${key}` };
	const cited = (annotations: unknown) =>
		list(annotations).map(
			(each) => into(each, "url_citation") ?? (each as unknown),
		);

	if (format === "anthropic") {
		const answer = await post(
			by,
			`${base}/messages`,
			{
				"x-api-key": key,
				"anthropic-version": "2023-06-01",
				"anthropic-dangerous-direct-browser-access": "true",
			},
			{
				model,
				max_tokens: 4096,
				tools: [
					{ type: "web_search_20250305", name: "web_search", max_uses: 3 },
				],
				messages: [{ role: "user", content: ask }],
			},
			signal,
		);
		const parts = list(into(answer, "content"));
		return {
			by,
			answer: parts.map((part) => words(into(part, "text"))).join(""),
			pages: once(
				parts.flatMap((part) =>
					pagesOf(into(part, "content"), "title", "url").concat(
						pagesOf(into(part, "citations"), "title", "url", "cited_text"),
					),
				),
			),
		};
	}
	if (format === "gemini") {
		const answer = await post(
			by,
			`${base}/models/${encodeURIComponent(model.replace(/^models\//, ""))}:generateContent`,
			{ "x-goog-api-key": key },
			{
				contents: [{ role: "user", parts: [{ text: ask }] }],
				tools: [{ google_search: {} }],
			},
			signal,
		);
		const first = into(answer, "candidates", 0);
		return {
			by,
			answer: list(into(first, "content", "parts"))
				.map((part) => words(into(part, "text")))
				.join(""),
			pages: once(
				pagesOf(
					list(into(first, "groundingMetadata", "groundingChunks")).map(
						(chunk) => into(chunk, "web"),
					),
					"title",
					"uri",
				),
			),
		};
	}
	if (format === "responses" || service === "xai") {
		const answer = await post(
			by,
			`${base}/responses`,
			bearer,
			{ model, input: ask, tools: [{ type: "web_search" }], store: false },
			signal,
		);
		const parts = list(into(answer, "output")).flatMap((each) =>
			list(into(each, "content")),
		);
		return {
			by,
			answer: parts.map((part) => words(into(part, "text"))).join(""),
			pages: once(
				parts.flatMap((part) =>
					pagesOf(cited(into(part, "annotations")), "title", "url"),
				),
			),
		};
	}
	const answer = await post(
		by,
		`${base}/chat/completions`,
		bearer,
		{
			model,
			messages: [{ role: "user", content: ask }],
			...(service === "qwen"
				? { enable_search: true, search_options: { forced_search: true } }
				: { tools: [{ type: "openrouter:web_search" }] }),
		},
		signal,
	);
	const message = into(answer, "choices", 0, "message");
	return {
		by,
		answer: words(into(message, "content")),
		pages: once(
			pagesOf(cited(into(message, "annotations")), "title", "url", "content"),
		),
	};
}

async function free(
	tool: string,
	args: Json,
	signal: AbortSignal,
	limit?: number,
) {
	const { callTool, failureOf } = await import("./mcp");
	try {
		const { text, wrong } = await callTool(
			{ url: FREE },
			tool,
			args,
			signal,
			limit,
		);
		// In words, such as that there were too many requests.
		if (wrong || !text.trim()) throw new WebError(explain(text), "Exa");
		return text;
	} catch (error) {
		signal.throwIfAborted();
		throw error instanceof WebError
			? error
			: new WebError(failureOf(error), "Exa");
	}
}

async function byService(
	how: Search,
	key: string,
	query: string,
	count: number,
	signal: AbortSignal,
): Promise<Looked> {
	const bearer = { authorization: `Bearer ${key}` };
	switch (how) {
		case "exa": {
			const answer = await post(
				"Exa",
				"https://api.exa.ai/search",
				{ "x-api-key": key },
				{
					query,
					numResults: count,
					contents: { text: { maxCharacters: 1500 } },
				},
				signal,
			);
			return {
				by: "Exa",
				pages: pagesOf(into(answer, "results"), "title", "url", "text"),
			};
		}
		case "bocha": {
			const answer = await post(
				"博查",
				"https://api.bochaai.com/v1/web-search",
				bearer,
				{ query, summary: true, count },
				signal,
			);
			const found =
				into(answer, "data", "webPages", "value") ??
				into(answer, "webPages", "value");
			return {
				by: "博查",
				pages: pagesOf(found, "name", "url", "summary", "snippet"),
			};
		}
		case "serper": {
			const answer = await post(
				"Serper",
				"https://google.serper.dev/search",
				{ "x-api-key": key },
				{ q: query, num: count },
				signal,
			);
			return {
				by: "Serper",
				pages: pagesOf(into(answer, "organic"), "title", "link", "snippet"),
			};
		}
		case "firecrawl": {
			const answer = await post(
				"Firecrawl",
				"https://api.firecrawl.dev/v2/search",
				bearer,
				{ query, limit: count },
				signal,
			);
			return {
				by: "Firecrawl",
				pages: pagesOf(
					into(answer, "data", "web"),
					"title",
					"url",
					"markdown",
					"description",
				),
			};
		}
		default: {
			const text = await free(
				"web_search_exa",
				{ query, objective: query, numResults: count },
				signal,
			);
			// It answers in words, with the addresses in them.
			return { by: "Exa", answer: clip(text, 24_000), pages: [] };
		}
	}
}

export async function search(
	query: string,
	{
		how,
		key,
		count,
		connection,
		signal,
	}: {
		how: Search;
		/** Of the service that searches. */
		key: string;
		count: number;
		connection: Connection;
		signal: AbortSignal;
	},
): Promise<Looked> {
	if (how === "model") return byModel(connection, query, signal);
	if (how === "auto" && searchesItself(connection)) {
		try {
			const looked = await byModel(connection, query, signal);
			if (looked.answer?.trim() || looked.pages.length) return looked;
		} catch {
			// Not every model of a service can: then as for the others.
			signal.throwIfAborted();
		}
	}
	return byService(how, key, query, count, signal);
}

interface Piece {
	text: string;
	/** Where it goes on, if it does. */
	next?: number;
	by: string;
}

/** Where it cannot be reached, nothing says so: it is only silent. */
const READER_MS = 10_000;
/** So long the other one is asked first, not to wait again for each page. */
const READER_RESTS_MS = 10 * 60_000;
let readerRestsUntil = 0;

async function byJina(
	address: string,
	offset: number,
	signal: AbortSignal,
): Promise<Piece> {
	const by = "Jina";
	const own = new AbortController();
	const stop = () => own.abort();
	signal.addEventListener("abort", stop, { once: true });
	const timer = setTimeout(stop, READER_MS);
	let text: string;
	try {
		const response = await fetch(`${READER}${address}`, {
			signal: own.signal,
			credentials: "omit",
			referrerPolicy: "no-referrer",
		});
		if (!response.ok) throw new WebError(explain(null, response), by);
		text = await response.text();
	} catch (error) {
		signal.throwIfAborted();
		if (error instanceof WebError) throw error;
		readerRestsUntil = Date.now() + READER_RESTS_MS;
		throw new WebError(own.signal.aborted ? "timeout" : explain(error), by);
	} finally {
		clearTimeout(timer);
		signal.removeEventListener("abort", stop);
	}
	const piece = clip(text.slice(offset), PAGE_LIMIT);
	const next = offset + piece.length;
	return { text: piece, by, ...(next < text.length && { next }) };
}

/** What it says itself, after a piece: `[Showing characters 0 to 9. Call …]`. */
const SHOWN =
	/\s*\[(?:Showing characters \d+ to \d+\.[^\]]*?(?:offset=(\d+)[^\]]*)?|Offset \d+ is past the end[^\]]*)\]\s*$/;

async function byExa(
	address: string,
	offset: number,
	signal: AbortSignal,
): Promise<Piece> {
	const said = await free(
		"web_fetch_exa",
		{
			urls: [address],
			maxCharacters: PAGE_LIMIT,
			...(offset > 0 && { offset }),
		},
		signal,
		// Some words about the page come before it, and where it goes on after it.
		PAGE_LIMIT + 4000,
	);
	const next = Number(SHOWN.exec(said)?.[1]);
	return {
		text: said.replace(SHOWN, ""),
		by: "Exa",
		...(next > offset && { next }),
	};
}

/** The words of a page: a web page itself may not fetch another one. */
export async function readPage(
	url: string,
	offset: number,
	signal: AbortSignal,
): Promise<Piece> {
	// What stands behind "#" is for a browser. Nobody else is told of it.
	const address = url.replace(/#.*$/s, "");
	const [first, second] =
		Date.now() < readerRestsUntil ? [byExa, byJina] : [byJina, byExa];
	try {
		return await first(address, offset, signal);
	} catch {
		signal.throwIfAborted();
		return second(address, offset, signal);
	}
}

const bare = (url: string) =>
	url
		.trim()
		.replace(/#.*$/s, "")
		.replace(/^https?:\/\/(?:www\.)?/i, "")
		// Only one: how many there are could say something.
		.replace(/\/$/, "");
/** With one of these it would go on with the words that stand after an address. */
const NOT_IN_ONE = /[\s"<>\\^`{|}“”‘’…—\u3000-\u303f\uff00-\uffef]/;
/** Not the end of a longer host. In JSON a new line is "\n". */
const BEFORE = /(?:^|[^\w.@/-]|\\[nrt]|\/\/)(?:www\.)?$/i;
/** Not the beginning of a longer one: a "." or "?" can also end a sentence. */
const AFTER = /^\/?(?:$|[^\w/%?=&+~.:@-]|[.:?]+(?:$|[^\w/%?=&+~.:@-]))/;
/**
 * Whether an address was there already in what was said, written or found. One
 * that a model makes up itself could carry words of the document away.
 */
export function isKnown(url: string, sources: Iterable<string>): boolean {
	const wanted = bare(url);
	if (
		!/^https?:\/\/[^/\s]+\.[^/\s]+/i.test(url.trim()) ||
		!wanted ||
		NOT_IN_ONE.test(wanted)
	)
		return false;
	for (const source of sources) {
		for (
			let at = source.indexOf(wanted);
			at >= 0;
			at = source.indexOf(wanted, at + 1)
		) {
			if (
				BEFORE.test(source.slice(Math.max(0, at - 8), at)) &&
				AFTER.test(source.slice(at + wanted.length))
			)
				return true;
		}
	}
	return false;
}
