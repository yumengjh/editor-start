import {
	createFauxCore,
	type FauxResponseStep,
	fauxAssistantMessage,
	fauxText,
	fauxThinking,
	fauxToolCall,
} from "@earendil-works/pi-ai/providers/faux";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import type { Event, Job, Said, Tool } from "./host";
import { probe, work } from "./pi";
import type { Connection } from "./types";

type ToolReply = { text: string; said: Said; wrong?: boolean };

const connection: Connection = {
	id: "example",
	name: "Example",
	service: "custom",
	format: "openai",
	url: "https://models.example.test",
	key: "test-value",
	model: "example-chat",
};

beforeEach(() => {
	vi.stubGlobal(
		"fetch",
		vi.fn(async () => {
			throw new Error("Unexpected network request");
		}),
	);
});
afterEach(() => {
	vi.unstubAllGlobals();
	vi.unstubAllEnvs();
});

function job(overrides: Partial<Job> = {}) {
	const events: Event[] = [];
	const input: Job = {
		connection,
		thinking: "off",
		system: "Help with the note.",
		messages: [{ role: "user", content: "Start here" }],
		tools: [],
		signal: new AbortController().signal,
		onEvent: (event) => events.push(event),
		...overrides,
	};
	return { events, input };
}

function fake(...steps: FauxResponseStep[]) {
	const core = createFauxCore({ tokenSize: { min: 4, max: 4 } });
	core.setResponses(steps);
	return { core, stream: core.streamSimple };
}

function tool(
	run: Tool["run"] = async () => ({ text: "Done", said: { key: "finished" } }),
): Tool {
	return {
		name: "edit",
		description: "Edit the note",
		parameters: {
			type: "object",
			properties: { text: { type: "string" } },
			required: ["text"],
		},
		begins: ({ text }) => ({ key: "editing", vars: { text: String(text) } }),
		run,
	};
}

function calls(...args: Record<string, string>[]) {
	return fauxAssistantMessage(
		args.map((arg) => fauxToolCall("edit", arg)),
		{ stopReason: "toolUse" },
	);
}

function textOf(events: Event[], kind: "says" | "thinks" = "says") {
	return events
		.flatMap((event) => (event.kind === kind ? [event.delta] : []))
		.join("");
}

function toolEvents(events: Event[]) {
	return events.filter(
		(event) => event.kind === "does" || event.kind === "did",
	);
}

test("lets a model look at a picture that a tool has, if it can", async () => {
	const looked = tool(async () => ({
		text: '{"block":"i"}',
		said: { key: "filed" },
		pictures: [{ mime: "image/png", base64: "AAAA" }],
	}));
	for (const [name, input_] of [
		["gpt-4o", ["text", "image"]],
		["example-chat", ["text"]],
	] as const) {
		const { input } = job({
			tools: [looked],
			connection: { ...connection, model: name },
		});
		const seen: unknown[] = [];
		const model = fake(
			calls({ text: "a" }),
			(context, _options, _state, to) => {
				seen.push(to?.input, context.messages[context.messages.length - 1]);
				return fauxAssistantMessage("Seen");
			},
		);
		expect(await work(input, { stream: model.stream }).done).toBeNull();
		expect(seen).toEqual([
			input_,
			expect.objectContaining({
				content: [
					{ type: "text", text: '{"block":"i"}' },
					{ type: "image", data: "AAAA", mimeType: "image/png" },
				],
			}),
		]);
	}
});

test("sends the system prompt, history, and tool result before streaming the final answer", async () => {
	const { events, input } = job({
		tools: [tool()],
		thinking: "some",
		messages: [
			{ role: "user", content: "Earlier question" },
			{ role: "assistant", content: "Earlier answer" },
			{ role: "user", content: "Edit this" },
		],
	});
	const model = fake(
		(context, options) => {
			expect(options?.reasoning).toBe("low");
			expect(options?.identity?.attribution).toBeNull();
			expect(options?.apiKey).toBe(connection.key);
			expect(context.messages.map(({ role }) => role)).toEqual([
				"system",
				"user",
				"assistant",
				"user",
			]);
			expect(context.messages[0]).toMatchObject({
				content: input.system,
				toolsAdded: [{ name: "edit" }],
			});
			expect(context.messages[2]).toMatchObject({
				content: [{ type: "text", text: "Earlier answer" }],
			});
			return fauxAssistantMessage(
				[
					fauxThinking("First thought"),
					fauxToolCall("edit", { text: "new line" }),
				],
				{ stopReason: "toolUse" },
			);
		},
		(context) => {
			expect(context.messages.at(-1)).toMatchObject({
				role: "toolResult",
				content: [{ type: "text", text: "Done" }],
				isError: false,
			});
			return fauxAssistantMessage([
				fauxThinking("Another thought"),
				fauxText("It is ready."),
			]);
		},
	);
	await expect(work(input, model).done).resolves.toBeNull();
	expect(textOf(events)).toBe("It is ready.");
	expect(textOf(events, "thinks")).toBe("First thoughtAnother thought");
	expect(events.filter(({ kind }) => kind === "thought")).toHaveLength(2);
	expect(events.filter(({ kind }) => kind === "used")).toHaveLength(2);
	expect(toolEvents(events)).toEqual([
		expect.objectContaining({
			kind: "does",
			tool: "edit",
			said: { key: "editing", vars: { text: "new line" } },
		}),
		expect.objectContaining({
			kind: "did",
			wrong: false,
			said: { key: "finished" },
		}),
	]);
});

test("runs a batch serially and returns wrong results and tool exceptions to the model", async () => {
	const order: string[] = [];
	const edit = tool(async ({ text }) => {
		order.push(`begin ${text}`);
		await Promise.resolve();
		order.push(`end ${text}`);
		if (text === "second") throw new Error("Could not open the note");
		return {
			text: `Result ${text}`,
			said: { key: "finished" },
			wrong: text === "first",
		};
	});
	const { events, input } = job({ tools: [edit] });
	const model = fake(
		calls({ text: "first" }, { text: "second" }, { text: "third" }),
		(context) => {
			const results = context.messages.filter(
				(message) => message.role === "toolResult",
			);
			expect(
				results.map((result) => [result.isError, result.content[0]]),
			).toEqual([
				[true, { type: "text", text: "Result first" }],
				[true, { type: "text", text: "Could not open the note" }],
				[false, { type: "text", text: "Result third" }],
			]);
			return fauxAssistantMessage("Retried");
		},
	);
	await expect(work(input, model).done).resolves.toBeNull();
	expect(order).toEqual([
		"begin first",
		"end first",
		"begin second",
		"end second",
		"begin third",
		"end third",
	]);
	expect(
		toolEvents(events).map((event) =>
			event.kind === "did" ? event.wrong : event.kind,
		),
	).toEqual(["does", true, "does", true, "does", false]);
});

test("reports a midstream failure and redacts before truncating the provider detail", async () => {
	const { events, input } = job();
	const key = "test-unsafe/value";
	input.connection = { ...connection, key };
	const model = fake(
		fauxAssistantMessage("Partial text", {
			stopReason: "error",
			errorMessage: `Rate limit: ${key}, ${encodeURIComponent(key)}. ${"x".repeat(350)}`,
		}),
	);
	const result = await work(input, { ...model, waits: [] }).done;
	expect(textOf(events)).toBe("Partial text");
	expect(events).toContainEqual({ kind: "said" });
	expect(result?.failure).toBe("busy");
	expect(result?.detail).toHaveLength(300);
	expect(result?.detail).toMatch(/^Rate limit: \[redacted\], \[redacted\]\./);
});

test("stops on the first text delta and emits nothing after abort", async () => {
	const controller = new AbortController();
	const events: Event[] = [];
	const replyText = "Partial text with more chunks ahead";
	const model = fake(fauxAssistantMessage(replyText));
	const finished = Promise.withResolvers<void>();
	const { input } = job({
		signal: controller.signal,
		onEvent(event) {
			events.push(event);
			if (event.kind === "says") controller.abort();
		},
	});
	const run = work(input, {
		stream(...args) {
			const reply = model.stream(...args);
			void reply.result().then(() => finished.resolve());
			return reply;
		},
	});
	await expect(run.done).resolves.toEqual({ failure: "stopped" });
	run.add("Too late");
	await finished.promise;
	expect(events.map(({ kind }) => kind)).toEqual(["says"]);
	const partial = textOf(events);
	expect(partial.length).toBeGreaterThan(0);
	expect(partial.length).toBeLessThan(replyText.length);
	expect(replyText.startsWith(partial)).toBe(true);
	expect(model.core.state.callCount).toBe(1);
});

test("settles on abort even when a running tool is still waiting", async () => {
	const controller = new AbortController();
	const pending = Promise.withResolvers<ToolReply>();
	const entered = Promise.withResolvers<AbortSignal>();
	const settled = Promise.withResolvers<void>();
	const edit = vi.fn<Tool["run"]>(async (_args, signal) => {
		entered.resolve(signal);
		try {
			return await pending.promise;
		} finally {
			settled.resolve();
		}
	});
	const { input, events } = job({
		signal: controller.signal,
		tools: [tool(edit)],
	});
	const model = fake(calls({ text: "one" }, { text: "two" }));
	const run = work(input, model);
	const signal = await entered.promise;
	controller.abort();
	await expect(run.done).resolves.toEqual({ failure: "stopped" });
	expect(signal.aborted).toBe(true);
	pending.reject(new Error("Late failure"));
	await settled.promise;
	expect(
		events.map(({ kind }) => kind).filter((kind) => kind !== "writes"),
	).toEqual(["does"]);
	expect(edit).toHaveBeenCalledTimes(1);
	expect(model.core.state.callCount).toBe(1);
});

test("delivers steering in order before the next model request and acknowledges only delivery", async () => {
	const pending = Promise.withResolvers<ToolReply>();
	const entered = Promise.withResolvers<void>();
	const { events, input } = job({
		tools: [
			tool(async () => {
				entered.resolve();
				return pending.promise;
			}),
		],
	});
	const model = fake(calls({ text: "one" }), (context) => {
		expect(context.messages.slice(-3)).toMatchObject([
			{ role: "toolResult" },
			{ role: "user", content: "Use a different title" },
			{ role: "user", content: "Keep the date" },
		]);
		expect(events.filter(({ kind }) => kind === "heard")).toEqual([
			{ kind: "heard", text: "Use a different title" },
			{ kind: "heard", text: "Keep the date" },
		]);
		return fauxAssistantMessage("Changed the title.");
	});
	const run = work(input, model);
	await entered.promise;
	run.add("Use a different title");
	run.add("Keep the date");
	expect(events.some(({ kind }) => kind === "heard")).toBe(false);
	pending.resolve({ text: "Done", said: { key: "finished" } });
	await expect(run.done).resolves.toBeNull();
});

test("makes at most 40 model requests, and says that it can go on", async () => {
	const { events, input } = job({ tools: [tool()] });
	const model = fake(
		...Array.from({ length: 41 }, (_, i) => calls({ text: String(i) })),
	);
	await expect(work(input, model).done).resolves.toEqual({
		failure: "long",
		detail: "The model reached the limit of 40 turns.",
	});
	expect(model.core.state.callCount).toBe(40);
	expect(events.filter(({ kind }) => kind === "did")).toHaveLength(40);
});

test("goes on for as long as there is something to go on with", async () => {
	const asks: (string | null)[] = ["Read it again.", "And the title?", null];
	const goesOn = vi.fn(async () => asks.shift() ?? null);
	const { events, input } = job({ tools: [tool()], goesOn });
	const model = fake(
		fauxAssistantMessage("One."),
		calls({ text: "x" }),
		fauxAssistantMessage("Two."),
		fauxAssistantMessage("Three."),
	);
	await expect(work(input, model).done).resolves.toBeNull();
	// Only when it wants to end, not after each tool.
	expect(goesOn).toHaveBeenCalledTimes(3);
	expect(model.core.state.callCount).toBe(4);
	expect(textOf(events)).toBe("One.Two.Three.");
});

test("is over with a tool that says all there is, and what that took is told", async () => {
	const run: Tool["run"] = async () => ({
		text: "OK",
		said: { key: "done" },
		ends: true,
	});
	const { events, input } = job({ tools: [tool(run)] });
	const model = fake(calls({ text: "one" }), fauxAssistantMessage("More."));
	await expect(work(input, model).done).resolves.toBeNull();
	expect(model.core.state.callCount).toBe(1);
	expect(events.filter(({ kind }) => kind === "used")).toHaveLength(1);
});

test("tells how a tool was called, what came of it, and how long it took", async () => {
	const { events, input } = job({ tools: [tool()] });
	await work(input, fake(calls({ text: "one" }), fauxAssistantMessage("Done.")))
		.done;
	const writes = events.filter(({ kind }) => kind === "writes");
	expect(writes.length).toBeGreaterThan(0);
	expect(events.find(({ kind }) => kind === "does")).toMatchObject({
		input: JSON.stringify({ text: "one" }, null, 2),
	});
	expect(events.find(({ kind }) => kind === "did")).toHaveProperty("output");
	const used = events.flatMap((event) =>
		event.kind === "used" ? [event.usage] : [],
	);
	expect(used).toHaveLength(2);
	expect(used[0]).toMatchObject({ asks: 1 });
	expect(used[0].ms).toBeGreaterThanOrEqual(0);
});

test("stops on three identical consecutive failures, including within a single batch", async () => {
	const run = vi.fn<Tool["run"]>(async () => ({
		text: "Wrong",
		said: { key: "wrong" },
		wrong: true,
	}));
	const { input } = job({ tools: [tool(run)] });
	const model = fake(
		calls({ text: "same", extra: "a" }, { text: "different" }),
		calls(
			{ text: "same", extra: "a" },
			{ extra: "a", text: "same" },
			{ text: "same", extra: "a" },
			{ text: "skipped" },
		),
	);
	await expect(work(input, model).done).resolves.toEqual({
		failure: "other",
		detail: "The same tool call failed three times in a row.",
	});
	expect(run.mock.calls.map(([args]) => args.text)).toEqual([
		"same",
		"different",
		"same",
		"same",
		"same",
	]);
	expect(model.core.state.callCount).toBe(2);
});

test("brackets silent thinking without inventing content", async () => {
	const { input, events } = job({
		thinking: "much",
		connection: { ...connection, model: "gpt-5" },
	});
	const model = fake((_context, options) => {
		expect(options?.reasoning).toBe("high");
		return fauxAssistantMessage("Answer");
	});
	await expect(work(input, model).done).resolves.toBeNull();
	expect(events.slice(0, 2)).toEqual([
		{ kind: "thinks", delta: "" },
		{ kind: "thought" },
	]);
	expect(textOf(events)).toBe("Answer");
});

test("probe verifies that the model really called its tool", async () => {
	const works = fake((context) => {
		expect(context.messages.at(-1)).toMatchObject({
			role: "user",
			content: expect.stringContaining("connection_check"),
		});
		return fauxAssistantMessage(fauxToolCall("connection_check", {}), {
			stopReason: "toolUse",
		});
	}, fauxAssistantMessage("OK"));
	const ignores = fake(fauxAssistantMessage("I can use tools."));
	const aborted = new AbortController();
	aborted.abort();
	await expect(probe(connection, undefined, works)).resolves.toBeNull();
	await expect(probe(connection, undefined, ignores)).resolves.toMatchObject({
		failure: "model",
	});
	await expect(probe(connection, aborted.signal, works)).resolves.toEqual({
		failure: "stopped",
	});
	expect(works.core.state.callCount).toBe(2);
});

function sse(...frames: (string | Record<string, unknown>)[]) {
	const body = frames
		.map((frame) => {
			if (typeof frame === "string") return `data: ${frame}\n\n`;
			const event =
				typeof frame.type === "string" ? `event: ${frame.type}\n` : "";
			return `${event}data: ${JSON.stringify(frame)}\n\n`;
		})
		.join("");
	return new Response(body, {
		headers: { "content-type": "text/event-stream" },
	});
}

const chatChunk = (choices: unknown[], usage?: unknown) => ({
	id: "chatcmpl-example",
	object: "chat.completion.chunk",
	created: 1,
	model: "example-chat",
	choices,
	usage,
});
const textItem = { id: "msg_example", type: "message", role: "assistant" };
const formats: {
	format: Connection["format"];
	base: string;
	path: string;
	keyHeader: string;
	frames: () => Response;
}[] = [
	{
		format: "openai",
		base: "/gateway/",
		path: "/gateway/v1/chat/completions",
		keyHeader: "authorization",
		frames: () =>
			sse(
				chatChunk([
					{
						index: 0,
						delta: { role: "assistant", content: "Hello" },
						finish_reason: null,
					},
				]),
				chatChunk([{ index: 0, delta: {}, finish_reason: "stop" }]),
				chatChunk([], {
					prompt_tokens: 3,
					completion_tokens: 2,
					total_tokens: 5,
				}),
				"[DONE]",
			),
	},
	{
		format: "responses",
		base: "/gateway/v1/",
		path: "/gateway/v1/responses",
		keyHeader: "authorization",
		frames: () =>
			sse(
				{
					type: "response.created",
					response: { id: "resp_example", status: "in_progress" },
				},
				{
					type: "response.output_item.added",
					output_index: 0,
					item: { ...textItem, content: [] },
				},
				{
					type: "response.output_text.delta",
					output_index: 0,
					content_index: 0,
					delta: "Hello",
				},
				{
					type: "response.output_item.done",
					output_index: 0,
					item: {
						...textItem,
						content: [{ type: "output_text", text: "Hello" }],
					},
				},
				{
					type: "response.completed",
					response: {
						id: "resp_example",
						status: "completed",
						output: [],
						usage: { input_tokens: 3, output_tokens: 2, total_tokens: 5 },
					},
				},
			),
	},
	{
		format: "anthropic",
		base: "/gateway/v1/",
		path: "/gateway/v1/messages?beta=true",
		keyHeader: "x-api-key",
		frames: () =>
			sse(
				{
					type: "message_start",
					message: {
						id: "msg_example",
						type: "message",
						role: "assistant",
						content: [],
						model: "example-chat",
						stop_reason: null,
						usage: { input_tokens: 3, output_tokens: 0 },
					},
				},
				{
					type: "content_block_start",
					index: 0,
					content_block: { type: "text", text: "" },
				},
				{
					type: "content_block_delta",
					index: 0,
					delta: { type: "text_delta", text: "Hello" },
				},
				{ type: "content_block_stop", index: 0 },
				{
					type: "message_delta",
					delta: { stop_reason: "end_turn" },
					usage: { output_tokens: 2 },
				},
				{ type: "message_stop" },
			),
	},
	{
		format: "gemini",
		base: "/gateway/",
		path: "/gateway/v1beta/models/example-chat:streamGenerateContent?alt=sse",
		keyHeader: "x-goog-api-key",
		frames: () =>
			sse({
				candidates: [
					{
						content: { role: "model", parts: [{ text: "Hello" }] },
						finishReason: "STOP",
					},
				],
				usageMetadata: {
					promptTokenCount: 3,
					candidatesTokenCount: 2,
					totalTokenCount: 5,
				},
			}),
	},
];

for (const { format, base, path, keyHeader, frames } of formats) {
	test(`${format} streams native SSE with the right URL and stripped headers`, async () => {
		const origin = "https://models.example.test";
		const fetch = vi.fn<typeof globalThis.fetch>(async () => frames());
		vi.stubGlobal("fetch", fetch);
		const { input, events } = job({
			thinking: "some",
			connection: { ...connection, url: origin + base, format },
		});
		await expect(work(input).done).resolves.toBeNull();
		expect(textOf(events)).toBe("Hello");
		expect(events).toContainEqual({ kind: "said" });
		expect(events).toContainEqual({
			kind: "used",
			usage: expect.objectContaining({ read: 3, wrote: 2, asks: 1 }),
		});
		expect(fetch).toHaveBeenCalledTimes(1);
		const [request, init] = fetch.mock.calls[0];
		const headers = new Headers(init?.headers);
		expect(request instanceof Request ? request.url : String(request)).toBe(
			origin + path,
		);
		expect(headers.get(keyHeader)).toBe(
			keyHeader === "authorization"
				? `Bearer ${connection.key}`
				: connection.key,
		);
		expect(
			[...headers.keys()].filter((name) =>
				/^(authorization|x-api-key|x-goog-api-key|x-stainless-|user-agent|http-referer)/.test(
					name,
				),
			),
		).toEqual([keyHeader]);
		expect(headers.get("content-type")).toContain("application/json");
		if (format === "anthropic")
			expect(headers.get("anthropic-version")).toBeTruthy();
	});
}

test("an OpenAI-compatible connection without a key sends no environment credentials", async () => {
	vi.stubEnv("OPENAI_API_KEY", "example-env-value");
	const fetch = vi.fn<typeof globalThis.fetch>(async () => formats[0].frames());
	vi.stubGlobal("fetch", fetch);
	const { input } = job({ connection: { ...connection, key: "" } });
	await expect(work(input).done).resolves.toBeNull();
	const headers = new Headers(fetch.mock.calls[0][1]?.headers);
	expect(headers.has("authorization")).toBe(false);
	expect(headers.get("content-type")).toContain("application/json");
});

test("classifies a real HTTP error and returns the service's redacted message", async () => {
	const fetch = vi.fn<typeof globalThis.fetch>(async () =>
		Response.json(
			{
				error: { message: `Unauthorized token ${connection.key}` },
			},
			{ status: 401 },
		),
	);
	vi.stubGlobal("fetch", fetch);
	await expect(work(job().input).done).resolves.toEqual({
		failure: "key",
		detail: "Unauthorized token [redacted]",
	});
});

test("SiliconFlow is told how much to think in its own words", async () => {
	const fetch = vi.fn<typeof globalThis.fetch>(async () => formats[0].frames());
	vi.stubGlobal("fetch", fetch);
	const bodyOf = async (model: string, thinking: Job["thinking"]) => {
		fetch.mockClear();
		const { input } = job({
			thinking,
			connection: { ...connection, service: "siliconflow", model },
		});
		await expect(work(input).done).resolves.toBeNull();
		return JSON.parse(String(fetch.mock.calls[0][1]?.body));
	};
	const flash = "deepseek-ai/DeepSeek-V4.1-Flash";
	expect(await bodyOf(flash, "off")).toMatchObject({ enable_thinking: false });
	expect(await bodyOf(flash, "off")).not.toHaveProperty("reasoning_effort");
	expect(await bodyOf(flash, "some")).toMatchObject({
		enable_thinking: true,
		reasoning_effort: "high",
	});
	expect(await bodyOf(flash, "much")).toMatchObject({
		enable_thinking: true,
		reasoning_effort: "max",
	});
	// It always thinks, and refuses the switch.
	expect(await bodyOf("deepseek-ai/DeepSeek-R1", "some")).not.toHaveProperty(
		"enable_thinking",
	);
	expect(await bodyOf("Qwen/Qwen2.5-7B-Instruct", "some")).not.toHaveProperty(
		"enable_thinking",
	);
});

test("tells a model only what the user set for it", async () => {
	const seen: unknown[] = [];
	const model = fake(
		...Array.from(
			{ length: 2 },
			() => (_context: unknown, options: unknown) => {
				const { maxTokens, temperature } = options as Record<string, unknown>;
				seen.push({ maxTokens, temperature });
				return fauxAssistantMessage("OK");
			},
		),
	);
	const set = { ...connection, maxTokens: 1000, temperature: 0 };
	await expect(
		work(job({ connection: set }).input, model).done,
	).resolves.toBeNull();
	await expect(work(job().input, model).done).resolves.toBeNull();
	expect(seen[0]).toEqual({ maxTokens: 1000, temperature: 0 });
	expect(seen[1]).toMatchObject({ temperature: undefined });
});

test("sends the temperature and the length of an answer to the service", async () => {
	const fetch = vi.fn<typeof globalThis.fetch>(async () => formats[0].frames());
	vi.stubGlobal("fetch", fetch);
	const { input } = job({
		connection: { ...connection, maxTokens: 1000, temperature: 0.3 },
	});
	await expect(work(input).done).resolves.toBeNull();
	const body = JSON.parse(String(fetch.mock.calls[0][1]?.body));
	expect(body.temperature).toBe(0.3);
	expect(body.max_completion_tokens ?? body.max_tokens).toBe(1000);
});

test("leaves out what tools said first where a model has little room", async () => {
	const long = "字".repeat(1500);
	const { input } = job({
		connection: { ...connection, context: 6000 },
		tools: [tool(async () => ({ text: long, said: { key: "finished" } }))],
	});
	const kept: boolean[][] = [];
	const look = (messages: readonly { role: string; content: unknown }[]) =>
		kept.push(
			messages
				.filter(({ role }) => role === "toolResult")
				.map(({ content }) => JSON.stringify(content).includes(long)),
		);
	const model = fake(
		...["a", "b", "c", "d"].map(
			(text): FauxResponseStep =>
				(context) => {
					look(context.messages);
					return calls({ text });
				},
		),
		(context) => {
			look(context.messages);
			return fauxAssistantMessage("Done");
		},
	);
	await expect(work(input, model).done).resolves.toBeNull();
	expect(kept).toEqual([
		[],
		[true],
		[true, true],
		[false, true, true],
		[false, false, true, true],
	]);
});

describe("a service that says nothing", () => {
	const patient = { ...connection, timeout: 30 };
	const text = (content: string) =>
		`data: ${JSON.stringify(
			chatChunk([
				{
					index: 0,
					delta: { role: "assistant", content },
					finish_reason: null,
				},
			]),
		)}\n\n`;
	const seconds = async (count: number) => {
		await vi.advanceTimersByTimeAsync(count * 1000);
		// What came is read outside of the timers.
		for (let i = 0; i < 5; i++)
			await new Promise((resolve) => setImmediate(resolve));
	};
	beforeEach(() => {
		vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
	});
	afterEach(() => {
		vi.useRealTimers();
	});

	test("is given up, and not asked again", async () => {
		const asked = Promise.withResolvers<void>();
		const fetch = vi.fn<typeof globalThis.fetch>(
			(_, init) =>
				new Promise((_resolve, reject) => {
					init?.signal?.addEventListener("abort", () =>
						reject(init.signal?.reason),
					);
					asked.resolve();
				}),
		);
		vi.stubGlobal("fetch", fetch);
		const over = vi.fn();
		const { done } = work(job({ connection: patient }).input);
		void done.then(over);
		await asked.promise;
		await seconds(29);
		expect(over).not.toHaveBeenCalled();
		await seconds(1);
		// Whatever asks once more waits a little first.
		await seconds(120);
		await expect(done).resolves.toEqual({ failure: "timeout" });
		expect(fetch).toHaveBeenCalledTimes(1);
	});

	test("may take its time as long as something comes", async () => {
		const asked = Promise.withResolvers<void>();
		let to: ReadableStreamDefaultController<Uint8Array> | undefined;
		const say = (words: string) => to?.enqueue(new TextEncoder().encode(words));
		vi.stubGlobal(
			"fetch",
			vi.fn<typeof globalThis.fetch>(async (_, init) => {
				const body = new ReadableStream<Uint8Array>({
					start(controller) {
						to = controller;
					},
				});
				init?.signal?.addEventListener("abort", () =>
					to?.error(init.signal?.reason),
				);
				asked.resolve();
				return new Response(body, {
					headers: { "content-type": "text/event-stream" },
				});
			}),
		);
		const over = vi.fn();
		const { input, events } = job({ connection: patient });
		const { done } = work(input);
		void done.then(over);
		await asked.promise;
		await seconds(0);
		for (const words of ["One ", "two ", "three"]) {
			await seconds(25);
			say(text(words));
			await seconds(0);
		}
		expect(over).not.toHaveBeenCalled();
		expect(textOf(events)).toBe("One two three");
		await seconds(31);
		await seconds(120);
		await expect(done).resolves.toMatchObject({ failure: "timeout" });
	});

	test("counts only for the answer it was, not for the next one", async () => {
		const replies = [
			() =>
				sse(
					chatChunk([
						{
							index: 0,
							delta: {
								role: "assistant",
								tool_calls: [
									{
										index: 0,
										id: "call_1",
										type: "function",
										function: { name: "edit", arguments: '{"text":"a"}' },
									},
								],
							},
							finish_reason: null,
						},
					]),
					chatChunk([{ index: 0, delta: {}, finish_reason: "tool_calls" }]),
					"[DONE]",
				),
			formats[0].frames,
		];
		const fetch = vi.fn<typeof globalThis.fetch>(async () => {
			const reply = replies.shift();
			if (!reply) throw new Error("Too many requests");
			return reply();
		});
		vi.stubGlobal("fetch", fetch);
		const entered = Promise.withResolvers<void>();
		const pending = Promise.withResolvers<ToolReply>();
		// Such as when it asks the user, who takes longer.
		const slow = tool(async () => {
			entered.resolve();
			return pending.promise;
		});
		const { input, events } = job({ connection: patient, tools: [slow] });
		const { done } = work(input);
		await entered.promise;
		await seconds(300);
		pending.resolve({ text: "Done", said: { key: "finished" } });
		await expect(done).resolves.toBeNull();
		expect(textOf(events)).toBe("Hello");
		expect(fetch).toHaveBeenCalledTimes(2);
	});
});

describe("when it breaks off", () => {
	const broken = (errorMessage = "Connection error.") =>
		fauxAssistantMessage("Half of", { stopReason: "error", errorMessage });

	test("asks the same again in the middle of the work, and only so often", async () => {
		const { events, input } = job({ tools: [tool()] });
		const model = fake(
			calls({ text: "one" }),
			broken(),
			fauxAssistantMessage("Done."),
		);
		await expect(
			work(input, { ...model, waits: [0, 0] }).done,
		).resolves.toBeNull();
		expect(model.core.state.callCount).toBe(3);
		expect(events.filter(({ kind }) => kind === "again")).toHaveLength(1);

		const second = job({ tools: [tool()] });
		const never = fake(calls({ text: "one" }), broken(), broken(), broken());
		await expect(
			work(second.input, { ...never, waits: [0, 0] }).done,
		).resolves.toMatchObject({ failure: "other" });
		expect(never.core.state.callCount).toBe(4);
	});

	test("does not ask again what cannot work, nor after it was stopped", async () => {
		// Nothing has worked yet: the address may be wrong.
		for (const message of ["Connection error.", "401 invalid api key"]) {
			const { input } = job();
			const model = fake(broken(message), fauxAssistantMessage("Done."));
			const result = await work(input, { ...model, waits: [0] }).done;
			expect(result).not.toBeNull();
			expect(model.core.state.callCount).toBe(1);
		}
		const controller = new AbortController();
		const { input } = job({
			tools: [tool()],
			signal: controller.signal,
			onEvent: ({ kind }) => {
				if (kind === "again") controller.abort();
			},
		});
		const model = fake(calls({ text: "one" }), broken(), broken());
		await expect(
			work(input, { ...model, waits: [0] }).done,
		).resolves.toMatchObject({ failure: "stopped" });
		expect(model.core.state.callCount).toBe(2);
	});

	test("says that an answer was longer than it may be", async () => {
		const { input } = job();
		const model = fake(
			fauxAssistantMessage("On and on", { stopReason: "length" }),
		);
		await expect(work(input, model).done).resolves.toEqual({ failure: "cut" });
	});
});
