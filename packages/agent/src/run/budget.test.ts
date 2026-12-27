import { describe, expect, it } from "vitest";
import {
	ANSWER,
	CONTEXT,
	fitting,
	lighter,
	limitsOf,
	tokensOf,
} from "./budget";
import type { Message } from "./log";
import type { Connection } from "./types";

const connection: Connection = {
	id: "c",
	service: "custom",
	name: "Example",
	format: "openai",
	url: "https://models.example.test",
	key: "",
	model: "example-chat",
};

describe("tokensOf", () => {
	it("counts a letter of Chinese as one, and rather too many than too few", () => {
		expect(tokensOf("")).toBe(0);
		expect(tokensOf("你好，世界。")).toBe(6);
		expect(tokensOf("a")).toBe(1);
		expect(tokensOf("a".repeat(360))).toBe(100);
		expect(tokensOf(`${"a".repeat(36)}${"字".repeat(10)}`)).toBe(20);
		expect(tokensOf("🙂")).toBeGreaterThanOrEqual(1);
	});
});

describe("limitsOf", () => {
	const limits = (more: Partial<Connection>) =>
		limitsOf({ ...connection, ...more });

	it("leaves to the service what the user did not say", () => {
		expect(limitsOf(connection)).toEqual({
			context: CONTEXT,
			maxTokens: undefined,
			temperature: undefined,
			timeout: undefined,
		});
		expect(ANSWER).toBeLessThan(CONTEXT);
	});

	it("takes what makes sense, 0 as well", () => {
		expect(
			limits({ context: 32_000, maxTokens: 2000, temperature: 0, timeout: 60 }),
		).toEqual({
			context: 32_000,
			maxTokens: 2000,
			temperature: 0,
			timeout: 60,
		});
	});

	it("keeps the rest within bounds", () => {
		expect(
			limits({ context: 10, maxTokens: 1, temperature: -1, timeout: 0 }),
		).toEqual({ context: 4000, maxTokens: 256, temperature: 0, timeout: 5 });
		expect(limits({ temperature: 9, timeout: 1e9 })).toMatchObject({
			temperature: 2,
			timeout: 3600,
		});
		// An answer cannot take the room of the question.
		expect(limits({ context: 8000, maxTokens: 8000 }).maxTokens).toBe(4000);
	});

	it("ignores what is no number", () => {
		const bad = Number.NaN;
		expect(
			limits({ context: bad, maxTokens: bad, temperature: bad, timeout: bad }),
		).toEqual(limitsOf(connection));
		expect(
			limits({ context: "9000" as unknown as number, timeout: Infinity }),
		).toEqual(limitsOf(connection));
	});
});

describe("fitting", () => {
	const said = (...sizes: number[]): Message[] =>
		sizes.map((size, i) => ({
			role: i % 2 ? "assistant" : "user",
			content: "字".repeat(size),
		}));

	it("leaves out the oldest, always what was asked with its answer", () => {
		const messages = said(10, 10, 10, 10, 10, 10);
		expect(fitting(messages, 60)).toEqual({ messages, left: 0 });
		expect(fitting(messages, 59)).toEqual({
			messages: messages.slice(2),
			left: 1,
		});
		expect(fitting(messages, 39)).toEqual({
			messages: messages.slice(4),
			left: 2,
		});
		expect(messages).toHaveLength(6);
	});

	it("can leave out all of it, where there is no room at all", () => {
		expect(fitting(said(10, 10), 5)).toEqual({ messages: [], left: 1 });
		expect(fitting(said(10, 10), -100)).toEqual({ messages: [], left: 1 });
		expect(fitting([], -100)).toEqual({ messages: [], left: 0 });
	});
});

describe("lighter", () => {
	const result = (size: number) => ({
		role: "toolResult",
		content: [{ type: "text", text: "字".repeat(size) }],
	});
	const asks = { role: "user", content: "字".repeat(100) };
	const sizes = (messages: { content: unknown }[]) =>
		messages.map(({ content }) => JSON.stringify(content).includes("Left out"));

	it("leaves all of it where there is room", () => {
		const messages = [asks, result(1000), result(1000), result(1000)];
		expect(lighter(messages, 3100)).toBe(messages);
	});

	it("leaves out what tools said first, and no more than is needed", () => {
		const messages = [asks, ...Array.from({ length: 5 }, () => result(1000))];
		const before = JSON.stringify(messages);
		expect(sizes(lighter(messages, 5000))).toEqual([
			false,
			true,
			false,
			false,
			false,
			false,
		]);
		expect(sizes(lighter(messages, 3500))).toEqual([
			false,
			true,
			true,
			false,
			false,
			false,
		]);
		// What is kept is what was said: the next step begins with all of it again.
		expect(JSON.stringify(messages)).toBe(before);
	});

	it("keeps the last two, what was asked and what is short", () => {
		const messages = [
			asks,
			result(10),
			result(1000),
			result(1000),
			result(1000),
		];
		expect(sizes(lighter(messages, -1))).toEqual([
			false,
			false,
			true,
			false,
			false,
		]);
	});

	it("counts pictures by what they cost, not by their letters", () => {
		const picture = {
			role: "toolResult",
			content: [{ type: "image", data: "A".repeat(1_000_000) }],
		};
		const messages = [picture, result(10), result(10)];
		expect(lighter(messages, 2000)).toBe(messages);
		expect(sizes(lighter(messages, 1000))).toEqual([true, false, false]);
	});
});
