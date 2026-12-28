import { explain, type Failure, plainFetch } from "./fetch";
import type { Service } from "./services";
import type { Connection, KeyStore } from "./types";

export function connectionBase(connection: Connection): string {
	let url: URL;
	try {
		url = new URL(connection.url);
	} catch {
		throw new TypeError("Invalid URL");
	}
	if (
		(url.protocol !== "http:" && url.protocol !== "https:") ||
		url.username ||
		url.password ||
		url.search ||
		url.hash
	) {
		throw new TypeError("Invalid URL");
	}
	const path = url.pathname.replace(/\/+$/, "");
	const version = connection.format === "gemini" ? "v1beta" : "v1";
	const versioned = /\/v\d+(?:(?:alpha|beta)\d*|\.\d+)?$/i.test(path);
	return `${url.origin}${path}${versioned ? "" : `/${version}`}`;
}

const nonChat =
	/(?:^|[-_./])(?:embed(?:dings?)?|bge|rerank(?:er)?|tts|whisper|image(?:gen)?|imagen\d*|dall-e|moderation|transcri(?:be|ption)|speech|realtime|veo\d*|sora)(?=$|[-_./])|^(?:text|code)-(?:ada|babbage|curie|davinci)|^(?:babbage|davinci)-\d/;
const paints =
	/image|imagen|dall-e|flux|kolors|seedream|stable-?diffusion|sdxl|cogview|banana|recraft|ideogram|hidream|wan\d.*t2i/;
const snapshot =
	/(?:^|[-_.])(?:preview|experimental|exp|beta|alpha|20\d{2}(?:[-_.]?\d{2}){2}|\d{4})(?=$|[-_.])/i;
const common =
	/(?:^|[/.])(?:gpt-|o[1-9]|claude-|gemini-|deepseek-|qwen|llama|mistral|grok-|kimi-|glm-|minimax-)/i;
const modelOrder = new Intl.Collator("en", { numeric: true });

function rank(id: string): number {
	return Number(snapshot.test(id)) * 2 + Number(!common.test(id));
}

interface ModelPage {
	data?: { id?: unknown }[];
	models?: { name?: unknown; supportedGenerationMethods?: unknown }[];
	has_more?: boolean;
	last_id?: string;
	nextPageToken?: string;
}

export async function listModels(
	connection: Connection,
	options?: { fetch?: typeof fetch },
): Promise<string[] | Failure> {
	let url: URL;
	try {
		url = new URL(`${connectionBase(connection)}/models`);
	} catch {
		return "url";
	}
	const { key, format, service } = connection;
	// It has pictures, voices and films as well, under names that do not say so.
	const pictures = connection.use === "pictures";
	if (service === "siliconflow")
		url.searchParams.set("sub_type", pictures ? "text-to-image" : "chat");
	// Those that only make pictures are not in the usual list there.
	if (service === "openrouter" && pictures)
		url.searchParams.set("output_modalities", "image");
	const gemini = format === "gemini";
	const anthropic = format === "anthropic";
	const headers = new Headers();
	const fetchModels = options?.fetch ?? plainFetch();
	const ids = new Set<string>();
	const cursors = new Set<string>();
	try {
		if (anthropic) headers.set("anthropic-version", "2023-06-01");
		if (key) {
			if (anthropic) headers.set("x-api-key", key);
			else if (gemini) headers.set("x-goog-api-key", key);
			else headers.set("authorization", `Bearer ${key}`);
		}
		for (;;) {
			const response = await fetchModels(url.href, {
				headers,
				redirect: "error",
			});
			if (!response.ok) {
				const body = await response.json().catch(() => null);
				return explain(body?.error ?? body, response);
			}
			const page: ModelPage = await response.json();
			if (!page || typeof page !== "object" || Array.isArray(page))
				return "other";
			const models = gemini ? page.models : page.data;
			// Gemini can omit an empty repeated field.
			if (!Array.isArray(models) && !(gemini && models === undefined)) {
				return "other";
			}
			if (gemini) {
				for (const model of page.models ?? []) {
					if (
						typeof model?.name === "string" &&
						Array.isArray(model.supportedGenerationMethods) &&
						model.supportedGenerationMethods.includes("generateContent")
					) {
						ids.add(model.name.replace(/^models\//, ""));
					}
				}
			} else {
				for (const model of page.data ?? []) {
					if (typeof model?.id === "string") ids.add(model.id);
				}
			}
			if (!(gemini ? page.nextPageToken : anthropic && page.has_more)) break;
			const cursor = gemini ? page.nextPageToken : page.last_id;
			if (typeof cursor !== "string" || !cursor || cursors.has(cursor))
				return "other";
			cursors.add(cursor);
			url.searchParams.set(gemini ? "pageToken" : "after_id", cursor);
		}
	} catch (error) {
		return explain(error);
	}
	const drawing = [...ids].filter((id) => paints.test(id.toLowerCase()));
	// With names that say nothing, all of them are there to choose from.
	return (pictures && drawing.length ? drawing : [...ids])
		.filter((id) => id.trim() && (pictures || !nonChat.test(id.toLowerCase())))
		.sort((a, b) => rank(a) - rank(b) || modelOrder.compare(b, a));
}

/** What is stored can be of another version, or broken. */
export function isConnection(value: unknown): value is Connection {
	if (!value || typeof value !== "object") return false;
	const { id, service, name, format, url, key, model, forget, sees } =
		value as Partial<Connection>;
	return (
		typeof id === "string" &&
		id.length > 0 &&
		typeof service === "string" &&
		typeof name === "string" &&
		(format === "openai" ||
			format === "responses" ||
			format === "anthropic" ||
			format === "gemini") &&
		typeof url === "string" &&
		typeof key === "string" &&
		typeof model === "string" &&
		(forget === undefined || typeof forget === "boolean") &&
		(sees === undefined || typeof sees === "boolean")
	);
}

/** "deepseek-ai/DeepSeek-V4" has whose it is before it: too long for one line. */
export const shortModel = (model: string) =>
	model.slice(model.lastIndexOf("/") + 1) || model;

export function browserKeys(name = "yueditor.agent.connections"): KeyStore {
	let snapshot: Connection[] | undefined;
	return {
		read() {
			if (snapshot) return snapshot.map((connection) => ({ ...connection }));
			try {
				const saved = JSON.parse(globalThis.localStorage.getItem(name) ?? "[]");
				if (Array.isArray(saved)) {
					return saved.filter((value) => isConnection(value) && !value.forget);
				}
			} catch {
				// Storage may be blocked or contain invalid JSON.
			}
			return [];
		},
		write(connections) {
			snapshot = connections
				.filter(isConnection)
				.map((connection) => ({ ...connection }));
			try {
				globalThis.localStorage.setItem(
					name,
					JSON.stringify(snapshot.filter((connection) => !connection.forget)),
				);
			} catch {
				// Keep this page usable when storage writes fail.
			}
		},
	};
}

function connectionId(): string {
	const crypto = globalThis.crypto;
	if (typeof crypto.randomUUID === "function") return crypto.randomUUID();
	const bytes = crypto.getRandomValues(new Uint8Array(16));
	bytes[6] = (bytes[6] & 0x0f) | 0x40;
	bytes[8] = (bytes[8] & 0x3f) | 0x80;
	const hex = Array.from(bytes, (byte) =>
		byte.toString(16).padStart(2, "0"),
	).join("");
	return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

export function newConnection(service: Service, key: string): Connection {
	return {
		id: connectionId(),
		service: service.id,
		name: service.name,
		format: service.format,
		url: service.url,
		key,
		model: "",
	};
}
