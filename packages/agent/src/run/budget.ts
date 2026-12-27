/** How much a model can take in, and what is left out so that it fits. */
import type { Message } from "./log";
import type { Connection } from "./types";

/** Where the user did not say. Most take more; hardly any less. */
export const CONTEXT = 128_000;
export const ANSWER = 8192;
const OMITTED =
	"[Left out, to make room. Use the tool again if this is needed.]";

/** Tokens, roughly, and rather too many: a letter of Chinese is about one. */
export function tokensOf(text: string): number {
	let wide = 0;
	for (let i = 0; i < text.length; i++) if (text.charCodeAt(i) > 0x2e7f) wide++;
	return Math.ceil(wide + (text.length - wide) / 3.6);
}

const whole = (value: unknown, least: number, most: number) =>
	typeof value === "number" && Number.isFinite(value)
		? Math.round(Math.min(most, Math.max(least, value)))
		: undefined;

/** What the user set for a model, as far as it makes sense. */
export function limitsOf(connection: Connection) {
	const context = whole(connection.context, 4_000, 10_000_000) ?? CONTEXT;
	const maxTokens = whole(connection.maxTokens, 256, 1_000_000);
	return {
		context,
		maxTokens:
			maxTokens && Math.min(maxTokens, Math.floor(context / 2) || maxTokens),
		temperature:
			typeof connection.temperature === "number" &&
			Number.isFinite(connection.temperature)
				? Math.min(2, Math.max(0, connection.temperature))
				: undefined,
		timeout: whole(connection.timeout, 5, 3600),
	};
}

/** What was said before, without the oldest where it is too much. */
export function fitting(
	messages: Message[],
	room: number,
): { messages: Message[]; left: number } {
	let size = messages.reduce((sum, { content }) => sum + tokensOf(content), 0);
	let from = 0;
	// Always what was asked for with what was answered.
	while (size > room && from + 2 <= messages.length) {
		size -=
			tokensOf(messages[from].content) + tokensOf(messages[from + 1].content);
		from += 2;
	}
	return { messages: messages.slice(from), left: from / 2 };
}

interface Part {
	type: string;
	text?: string;
}
interface Said {
	role: string;
	content: string | readonly Part[];
}
const sizeOf = ({ content }: Said) =>
	typeof content === "string"
		? tokensOf(content)
		: content.reduce(
				(sum, part) =>
					sum +
					(part.type === "image"
						? 1500
						: tokensOf(part.text ?? JSON.stringify(part))),
				0,
			);

/** While it works: what tools said first goes first, the last ones stay. */
export function lighter<M extends Said>(messages: M[], room: number): M[] {
	let size = messages.reduce((sum, message) => sum + sizeOf(message), 0);
	if (size <= room) return messages;
	const next = [...messages];
	const results = messages.flatMap(({ role }, i) =>
		role === "toolResult" ? [i] : [],
	);
	for (const i of results.slice(0, -2)) {
		if (size <= room) break;
		const before = sizeOf(next[i]);
		const after = tokensOf(OMITTED);
		if (before <= after * 4) continue;
		next[i] = { ...next[i], content: [{ type: "text", text: OMITTED }] };
		size -= before - after;
	}
	return next;
}
