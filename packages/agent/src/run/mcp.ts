/** Outside tools, by the Model Context Protocol: only over HTTP, from a page. */
import { McpClient } from "@yumg/pi-mcp/client.js";
import { toLlmContent } from "@yumg/pi-mcp/protocol/content.js";
import {
	McpHttpError,
	StreamableHttpTransport,
} from "@yumg/pi-mcp/transports/streamable-http.js";
import { clip, NOTE_LIMIT } from "./context";
import { explain, type Failure } from "./fetch";
import type { Picture } from "./host";
import type { ServerTool } from "./settings";

const CONNECT_MS = 20_000;
const CALL_MS = 180_000;
const MOST_ABOUT = 1500;

export interface Address {
	url: string;
	/** A token, or "Name: value" for a header of another name. */
	key?: string;
}

function headersOf(key = ""): Record<string, string> {
	const word = key.trim();
	if (!word) return {};
	const own = /^([\w-]+):\s*(.+)$/.exec(word);
	if (own) return { [own[1]]: own[2] };
	return {
		authorization: /^(?:bearer|basic) /i.test(word) ? word : `Bearer ${word}`,
	};
}

export function failureOf(error: unknown): Failure {
	if (error instanceof McpHttpError)
		return explain(undefined, { status: error.status });
	return explain(error);
}

const open = new Map<string, Promise<McpClient>>();
const keyOf = ({ url, key }: Address) => JSON.stringify([url, key]);

async function connect(address: Address): Promise<McpClient> {
	const client = new McpClient({ name: "yueagent", version: "1.0.0" });
	const transport = new StreamableHttpTransport({
		url: address.url,
		headers: headersOf(address.key),
		openGetStream: false,
		// Nothing of this page goes along: no cookies, and not where it is.
		fetch: (input, init) =>
			globalThis.fetch(input, {
				...init,
				credentials: "omit",
				referrerPolicy: "no-referrer",
			}),
	});
	let timer: ReturnType<typeof setTimeout> | undefined;
	try {
		await Promise.race([
			client.connect(transport),
			new Promise((_, reject) => {
				timer = setTimeout(
					() => reject(new TypeError("Failed to fetch: no answer")),
					CONNECT_MS,
				);
			}),
		]);
	} catch (error) {
		void client.close().catch(() => {});
		throw error;
	} finally {
		clearTimeout(timer);
	}
	return client;
}

/** One connection for each address; one that has gone is made anew. */
async function at<T>(
	address: Address,
	signal: AbortSignal | undefined,
	use: (client: McpClient) => Promise<T>,
): Promise<T> {
	const key = keyOf(address);
	for (let again = false; ; again = true) {
		let there = open.get(key);
		const isOld = Boolean(there);
		if (!there) {
			const made = connect(address);
			// Also when nobody waits for it any more.
			made.catch(() => {
				if (open.get(key) === made) open.delete(key);
			});
			open.set(key, made);
			there = made;
		}
		try {
			const client = await there;
			signal?.throwIfAborted();
			return await use(client);
		} catch (error) {
			signal?.throwIfAborted();
			const gone =
				error instanceof McpHttpError
					? error.status === 404 || error.status === 400
					: (error as Error | null)?.name === "McpConnectionClosedError";
			if (open.get(key) === there && (gone || !isOld)) open.delete(key);
			// Its session was over: what was asked for was not done.
			if (!gone || !isOld || again) throw error;
		}
	}
}

/** What it offers, or what is wrong. */
export async function listTools(
	address: Address,
): Promise<{ name: string; tools: ServerTool[] } | Failure> {
	try {
		return await at(address, undefined, async (client) => {
			const tools = await client.listTools({ timeoutMs: CONNECT_MS });
			const info = client.serverInfo as
				| { name?: string; title?: string }
				| undefined;
			return {
				name: info?.title || info?.name || new URL(address.url).hostname,
				tools: tools.map(({ name, description, title, inputSchema }) => ({
					name,
					description: clip(description || title || name, MOST_ABOUT),
					schema: (inputSchema ?? { type: "object" }) as Record<
						string,
						unknown
					>,
				})),
			};
		});
	} catch (error) {
		return failureOf(error);
	}
}

export async function callTool(
	address: Address,
	name: string,
	args: Record<string, unknown>,
	signal: AbortSignal,
	limit = NOTE_LIMIT,
): Promise<{ text: string; pictures: Picture[]; wrong: boolean }> {
	const result = await at(address, signal, (client) =>
		client.callTool(name, args, { signal, timeoutMs: CALL_MS }),
	);
	const content = toLlmContent(result);
	const words = content
		.flatMap((part) => (part.type === "text" ? part.text : []))
		.join("\n");
	return {
		text: clip(words, limit),
		pictures: content.flatMap((part) =>
			part.type === "image" ? [{ mime: part.mimeType, base64: part.data }] : [],
		),
		wrong: Boolean(result.isError),
	};
}
