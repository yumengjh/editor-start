import "./polyfill";
import {
	Agent,
	type AgentTool,
	type StreamFn,
} from "@earendil-works/pi-agent-core";
import {
	type Api,
	type AssistantMessageEvent,
	lazyStream,
	type Model,
	type ProviderStreams,
	type UserMessage,
} from "@earendil-works/pi-ai";
import { ANSWER, lighter, limitsOf, tokensOf } from "./budget";
import { connectionBase } from "./connect";
import { clip } from "./context";
import { explain, type Failure, FetchFailure, plainFetch } from "./fetch";
import { seesPictures } from "./files";
import type { Event, Job, Said, Tool, Working } from "./host";
import { settle } from "./settle";
import type { Connection } from "./types";

const apis = {
	openai: "openai-completions",
	responses: "openai-responses",
	anthropic: "anthropic-messages",
	gemini: "google-generative-ai",
} as const;

const loaders: Record<Connection["format"], () => Promise<ProviderStreams>> = {
	openai: () => import("@earendil-works/pi-ai/api/openai-completions"),
	responses: () => import("@earendil-works/pi-ai/api/openai-responses"),
	anthropic: () => import("@earendil-works/pi-ai/api/anthropic-messages"),
	gemini: () => import("@earendil-works/pi-ai/api/google-generative-ai"),
};

const cost = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };
const usage = { ...cost, totalTokens: 0, cost: { ...cost, total: 0 } };
const levels = { off: "off", some: "low", much: "high" } as const;
const maxTurns = 40;
/** Letters of a call and of its result that are kept to be looked at. */
const mostShown = 4000;
const failedTool = { key: "toolFailed" };
const stopped = { failure: "stopped" } as const;
type Outcome = Awaited<Working["done"]>;
type StreamOptions = {
	stream?: StreamFn;
	/** Before it is asked the same again when it broke off, in ms; that often. */
	waits?: readonly number[];
};
const WAITS = [1500, 6000];
type ChatCompat = NonNullable<Model<"openai-completions">["compat"]>;

const compatibility: Record<string, ChatCompat> = {
	deepseek: {
		supportsStore: false,
		maxTokensField: "max_tokens",
		requiresReasoningContentOnAssistantMessages: true,
		thinkingFormat: "deepseek",
		supportsStrictMode: true,
	},
	kimi: {
		supportsStore: false,
		supportsReasoningEffort: false,
		maxTokensField: "max_tokens",
		thinkingFormat: "deepseek",
		supportsMidConvoSystemMessages: true,
	},
	qwen: {
		supportsStore: false,
		supportsReasoningEffort: false,
		maxTokensField: "max_tokens",
		thinkingFormat: "qwen",
	},
	siliconflow: {
		supportsStore: false,
		supportsReasoningEffort: false,
		maxTokensField: "max_tokens",
	},
	zhipu: {
		supportsStore: false,
		supportsReasoningEffort: true,
		maxTokensField: "max_tokens",
		thinkingFormat: "zai",
		supportsStrictMode: true,
		zaiToolStream: true,
	},
};

function reasoner(id: string, format: Connection["format"]): boolean {
	if (/non[-_]reasoning/i.test(id)) return false;
	if (format === "anthropic") {
		return /claude-(?:3[.-]7|(?:opus|sonnet|haiku)-[4-9]|fable|mythos)/i.test(
			id,
		);
	}
	if (format === "gemini") {
		return (
			/gemini-(?:2\.5|[3-9][.-]|(?:flash(?:-lite)?|pro)-latest)/i.test(id) &&
			!/embedding|tts/i.test(id)
		);
	}
	return /(?:^|\/)(?:o[134](?:-|$)|gpt-[5-9](?:[.-]|$)|chat-latest|deepseek-(?:reasoner|r1|flash|v4)|kimi-k(?:2[.-][5-9]|3)|qwen3|qwq|glm-(?:4\.[5-9]|[5-9])|grok-(?:3-mini|[4-9])|minimax-m[2-9])|(?:thinking|reasoning)/i.test(
		id,
	);
}

function makeModel(connection: Connection): Model<Api> {
	const { service, format } = connection;
	const inputId = connection.model.trim();
	const id = format === "gemini" ? inputId.replace(/^models\//, "") : inputId;
	const base = connectionBase(connection);
	const reasoning = reasoner(id, format);
	const { context, maxTokens } = limitsOf(connection);
	const model: Model<Api> = {
		id,
		name: id,
		api: apis[format],
		provider: format === "gemini" ? "google" : service,
		baseUrl: format === "anthropic" ? base.replace(/\/v1$/, "") : base,
		reasoning,
		input: seesPictures(connection) ? ["text", "image"] : ["text"],
		cost,
		contextWindow: context,
		maxTokens:
			maxTokens ??
			Math.min(reasoning ? 2 * ANSWER : ANSWER, Math.floor(context / 4)),
	};
	if (
		format === "gemini" &&
		/gemini-(?:[3-9][.-]|(?:flash(?:-lite)?|pro)-latest)/i.test(id)
	) {
		return {
			...model,
			thinkingLevelMap: {
				off: null,
				minimal: /flash/i.test(id) ? "minimal" : null,
			},
		};
	}
	if (format !== "openai") return model;
	let compat = Object.hasOwn(compatibility, service)
		? compatibility[service]
		: undefined;
	if (service === "kimi" && /^kimi-k3/i.test(id)) {
		compat = {
			...compat,
			supportsReasoningEffort: true,
			thinkingFormat: "openai",
			requiresReasoningContentOnAssistantMessages: true,
			supportsMidConvoToolAdditions: true,
		};
	}
	let thinkingLevelMap: Model<Api>["thinkingLevelMap"];
	if (service === "siliconflow") {
		// Those that always think refuse to be told whether to.
		if (!/(?:^|[/-])(?:r1|qwq|thinking|reasoner)(?:-|$)/i.test(id))
			compat = { ...compat, thinkingFormat: "qwen" };
		if (/deepseek-/i.test(id))
			compat = { ...compat, requiresReasoningContentOnAssistantMessages: true };
		if (/deepseek-v4|glm-5\.2/i.test(id)) {
			compat = { ...compat, supportsReasoningEffort: true };
			// It knows these two only.
			thinkingLevelMap = { low: "high", medium: "high", high: "max" };
		}
	}
	if (service !== "openai" && !compat) compat = { supportsStore: false };
	if (service === "deepseek" && /^deepseek-(?:flash|v4)/i.test(id))
		thinkingLevelMap = { minimal: null, medium: null, max: "max" };
	const chat: Model<"openai-completions"> = {
		...model,
		api: apis.openai,
		compat,
		thinkingLevelMap,
	};
	return chat;
}

function user(content: string): UserMessage {
	return { role: "user", content, timestamp: Date.now() };
}

function redact(text: string, key: string): string {
	if (key) {
		const variants = new Set([key, JSON.stringify(key).slice(1, -1)]);
		try {
			variants.add(encodeURIComponent(key));
		} catch {
			// A key with an unpaired surrogate cannot be URL-encoded.
		}
		for (const secret of variants) text = text.split(secret).join("[redacted]");
	}
	return text.replace(
		/\bBearer\s+[\w.~+/=-]+|\b(?:sk-[\w-]{8,}|AIza[\w-]{20,})\b/gi,
		"[redacted]",
	);
}

function serviceMessage(text: string): string {
	const body = text.replace(/^(?:[\w -]+ \()?(?:[45]\d\d)\)?:?\s*/, "");
	try {
		const parsed = JSON.parse(body);
		const message = parsed?.error?.message ?? parsed?.message;
		if (typeof message === "string") return message;
	} catch {
		// Some services return plain text.
	}
	return body;
}

function failed(
	error: unknown,
	key: string,
	status?: number,
): NonNullable<Outcome> {
	const raw =
		error instanceof Error
			? error.message
			: typeof error === "string"
				? error
				: "";
	const detail = redact(serviceMessage(raw), key).trim().slice(0, 300);
	const failure = explain(error, status === undefined ? undefined : { status });
	return detail && detail !== failure ? { failure, detail } : { failure };
}

function agentTool(
	tool: Tool,
	signal: AbortSignal,
	key: string,
): AgentTool<Record<string, unknown>, { said: Said }> {
	return {
		name: tool.name,
		label: tool.name,
		description: tool.description,
		parameters: tool.parameters,
		prepareArguments: (args) =>
			settle(args, tool.parameters) as Record<string, unknown>,
		async execute(_id, args, active) {
			const current = active ?? signal;
			current.throwIfAborted();
			try {
				const result = await tool.run(args as Record<string, unknown>, current);
				return {
					content: [
						{ type: "text", text: result.text },
						...(result.pictures ?? []).map(({ mime, base64 }) => ({
							type: "image" as const,
							data: base64,
							mimeType: mime,
						})),
					],
					details: { said: result.said },
					isError: result.wrong,
					...(result.ends && { terminate: true }),
				};
			} catch (error) {
				current.throwIfAborted();
				if (signal.aborted) throw error;
				const detail =
					error instanceof Error
						? redact(error.message, key).slice(0, 300)
						: "";
				return {
					content: [{ type: "text", text: detail || "Tool failed." }],
					details: { said: detail ? { ...failedTool, detail } : failedTool },
					isError: true,
				};
			}
		},
	};
}

/** Gives up on an answer when nothing comes of it for so many seconds. */
async function inTime(
	ask: (signal: AbortSignal) => Promise<Response>,
	signal: AbortSignal | undefined,
	seconds: number | undefined,
	onLate: () => void,
): Promise<Response> {
	if (!seconds) return ask(signal ?? new AbortController().signal);
	const own = new AbortController();
	let timer: ReturnType<typeof setTimeout> | undefined;
	const wait = () => {
		clearTimeout(timer);
		timer = setTimeout(() => {
			onLate();
			own.abort(new FetchFailure("timeout"));
		}, seconds * 1000);
	};
	const stop = () => clearTimeout(timer);
	signal?.addEventListener("abort", stop, { once: true });
	wait();
	try {
		const response = await ask(
			signal ? AbortSignal.any([signal, own.signal]) : own.signal,
		);
		stop();
		if (!response.body) return response;
		const reader = response.body.getReader();
		const body = new ReadableStream<Uint8Array>({
			async pull(to) {
				wait();
				try {
					const { done, value } = await reader.read();
					if (done) to.close();
					else to.enqueue(value);
				} finally {
					stop();
				}
			},
			// Such as before it is tried again: nobody waits for this one.
			cancel(reason) {
				stop();
				return reader.cancel(reason);
			},
		});
		return new Response(body, response);
	} catch (error) {
		stop();
		throw error;
	}
}

function callSignature(name: string, args: unknown): string {
	return JSON.stringify([name, args], (_key, value: unknown) =>
		value && typeof value === "object" && !Array.isArray(value)
			? Object.fromEntries(
					Object.entries(value).sort(([a], [b]) =>
						a < b ? -1 : a > b ? 1 : 0,
					),
				)
			: value,
	);
}

const shown = (value: unknown) => {
	const text =
		typeof value === "string" ? value : (JSON.stringify(value, null, 2) ?? "");
	return clip(text, mostShown) + (text.length > mostShown ? "\n…" : "");
};

function pieces(emit: (event: Event) => void) {
	let active: { kind: "thinking" | "text"; index?: number } | undefined;
	let letters = 0;
	function close() {
		if (!active) return;
		const { kind } = active;
		active = undefined;
		emit({ kind: kind === "thinking" ? "thought" : "said" });
	}
	function startThinking(index?: number) {
		if (
			active?.kind === "thinking" &&
			(active.index === index || active.index === undefined)
		) {
			active.index = index;
			return;
		}
		close();
		active = { kind: "thinking", index };
		emit({ kind: "thinks", delta: "" });
	}
	function writes({
		partial,
		contentIndex,
	}: Extract<
		AssistantMessageEvent,
		{ type: "toolcall_start" | "toolcall_delta" }
	>) {
		const call = partial.content[contentIndex];
		if (call?.type === "toolCall" && call.name)
			emit({ kind: "writes", tool: call.name, letters });
	}
	function update(event: AssistantMessageEvent) {
		switch (event.type) {
			case "thinking_start":
				startThinking(event.contentIndex);
				break;
			case "thinking_delta":
				startThinking(event.contentIndex);
				if (event.delta) emit({ kind: "thinks", delta: event.delta });
				break;
			case "text_delta":
				if (active?.kind !== "text" || active.index !== event.contentIndex) {
					close();
					active = { kind: "text", index: event.contentIndex };
				}
				emit({ kind: "says", delta: event.delta });
				break;
			case "thinking_end":
			case "text_end":
				if (
					active?.kind ===
						(event.type === "thinking_end" ? "thinking" : "text") &&
					active.index === event.contentIndex
				)
					close();
				break;
			case "toolcall_start":
				if (active?.kind === "thinking") close();
				letters = 0;
				writes(event);
				break;
			case "toolcall_delta":
				letters += event.delta.length;
				writes(event);
				break;
		}
	}
	return { startThinking, close, update };
}

function start(job: Job, options: StreamOptions): Working {
	const { waits = WAITS } = options;
	const { connection, signal } = job;
	const { format } = connection;
	const key = connection.key.trim();
	const model = makeModel(connection);
	const thinkingLevel = levels[job.thinking];
	const queued = new Set<UserMessage>();
	const tools = new Map(job.tools.map((tool) => [tool.name, tool]));
	let closed = false;
	let turns = 0;
	const most = job.turns ?? maxTurns;
	/** Of the request that is on its way. */
	let asked = 0;
	let first: number | undefined;
	/** Without its tools, which come after it. */
	let took = 0;
	let outcome: Outcome = null;
	let limit: string | undefined;
	let tooLong = false;
	let attempt: { signature: string; count: number } | undefined;
	let call: { id: string; signature: string } | undefined;
	let status: number | undefined;
	let fetchError: unknown;
	/** The last request came to nothing, and may do better. */
	let retries = false;
	let failures = 0;
	/** An answer was there already: the key, the address and the model are right. */
	let went = false;
	const { context, maxTokens, temperature, timeout } = limitsOf(connection);
	/** What the messages may take, next to all that goes with them. */
	const room =
		context -
		model.maxTokens -
		tokensOf(job.system) -
		tokensOf(
			JSON.stringify(
				job.tools.map(({ name, description, parameters }) => [
					name,
					description,
					parameters,
				]),
			),
		);
	let late = false;
	const emit = (event: Event) => {
		if (!signal.aborted && !closed) job.onEvent(event);
	};
	const output = pieces(emit);
	const unauthenticated = !key && format === "openai";
	const fetchPlain = plainFetch(
		unauthenticated ? ["content-type", "accept"] : undefined,
	);
	const fetchRequest: typeof fetch = async (input, init) => {
		try {
			// It is tried again by what asks: not after so long.
			if (late) throw new FetchFailure("timeout");
			const response = await inTime(
				(signal) => fetchPlain(input, { ...init, signal, redirect: "error" }),
				init?.signal ?? undefined,
				timeout,
				() => {
					late = true;
					fetchError = new FetchFailure("timeout");
				},
			);
			status = response.status;
			fetchError = undefined;
			return response;
		} catch (error) {
			fetchError = late ? new FetchFailure("timeout") : error;
			throw fetchError;
		}
	};
	const providerStream: StreamFn = (requestModel, context, opts) =>
		lazyStream(
			requestModel,
			async () => {
				const provider = await loaders[format]();
				opts?.signal?.throwIfAborted();
				return provider.streamSimple(requestModel, context, opts);
			},
			undefined,
			opts?.signal,
		);
	const agent = new Agent({
		initialState: {
			model,
			thinkingLevel,
			systemPrompt: job.system,
			tools: job.tools.map((tool) => agentTool(tool, signal, key)),
		},
		identity: { attribution: null },
		transformContext: async (messages) =>
			lighter(
				messages as Parameters<typeof lighter>[0],
				room,
			) as typeof messages,
		// OpenAI-compatible local servers can accept requests without auth.
		getApiKey: () => key || (unauthenticated ? "unused" : undefined),
		steeringMode: "all",
		toolExecution: "sequential",
		beforeToolCall: async () =>
			limit ? { block: true, terminate: true, reason: limit } : undefined,
		finishTurn: async ({ message }) => {
			if (limit) return { action: "end" };
			if (
				!job.goesOn ||
				// The user has said something: it goes on by itself.
				queued.size ||
				message.stopReason === "error" ||
				message.stopReason === "aborted" ||
				message.content.some(({ type }) => type === "toolCall")
			)
				return;
			const next = await job.goesOn();
			if (next && !signal.aborted && !closed) agent.followUp(user(next));
		},
		prepareRequest: () => {
			if (turns >= most) {
				tooLong = true;
				limit = `The model reached the limit of ${most} turns.`;
				throw new Error(limit);
			}
		},
		streamFn: (requestModel, context, opts) => {
			signal.throwIfAborted();
			turns++;
			asked = Date.now();
			first = undefined;
			status = undefined;
			fetchError = undefined;
			// At this point Pi has put the selected steering messages in the request transcript.
			for (const message of context.messages) {
				if (
					message.role === "user" &&
					queued.delete(message) &&
					typeof message.content === "string"
				) {
					emit({ kind: "heard", text: message.content });
				}
			}
			if (thinkingLevel !== "off" && (model.reasoning || options.stream))
				output.startThinking();
			signal.throwIfAborted();
			return (options.stream ?? providerStream)(requestModel, context, {
				...opts,
				fetch: fetchRequest,
				...(maxTokens !== undefined && { maxTokens }),
				...(temperature !== undefined && { temperature }),
				cacheRetention: "short",
				transport: "sse",
			});
		},
	});
	const unsubscribe = agent.subscribe((event) => {
		if (signal.aborted) return;
		switch (event.type) {
			case "message_update":
				first ??= Date.now() - asked;
				output.update(event.assistantMessageEvent);
				break;
			case "message_end":
				if (event.message.role !== "assistant") break;
				took = Date.now() - asked;
				output.close();
				break;
			case "tool_execution_start": {
				if (limit) break;
				const tool = tools.get(event.toolName);
				call = {
					id: event.toolCallId,
					signature: callSignature(event.toolName, event.args),
				};
				if (tool) {
					let said: Said;
					try {
						said = tool.begins(event.args);
					} catch {
						said = { key: "toolRunning" };
					}
					emit({
						kind: "does",
						id: call.id,
						tool: tool.name,
						said,
						input: shown(event.args),
					});
				}
				break;
			}
			case "tool_execution_end": {
				if (call?.id !== event.toolCallId) break;
				const signature = call.signature;
				call = undefined;
				attempt = event.isError
					? {
							signature,
							count: attempt?.signature === signature ? attempt.count + 1 : 1,
						}
					: undefined;
				if (attempt?.count === 3)
					limit = "The same tool call failed three times in a row.";
				if (tools.has(event.toolName)) {
					const details = event.result.details as { said?: Said } | undefined;
					emit({
						kind: "did",
						id: event.toolCallId,
						said: details?.said ?? failedTool,
						wrong: event.isError,
						output: shown(
							(event.result.content as { type: string; text?: string }[])
								.map(({ text }) => text ?? "")
								.join("\n")
								.trim(),
						),
					});
				}
				break;
			}
			case "turn_end": {
				if (event.message.role !== "assistant") break;
				if (limit) {
					outcome = { failure: tooLong ? "long" : "other", detail: limit };
				} else if (event.message.stopReason === "aborted") {
					outcome = stopped;
				} else if (event.message.stopReason === "error") {
					outcome = failed(
						fetchError ?? event.message.errorMessage,
						key,
						status,
					);
					retries =
						failures < waits.length &&
						(outcome.failure === "busy" ||
							(/^(other|offline|cors)$/.test(outcome.failure) &&
								(status === undefined
									? went
									: status === 200 || status >= 500)));
					if (retries) emit({ kind: "again" });
				} else {
					went = true;
					failures = 0;
					// It was still thinking or writing, and nobody is there to go on.
					if (
						event.message.stopReason === "length" &&
						!job.goesOn &&
						!event.message.content.some(({ type }) => type === "toolCall")
					)
						outcome = { failure: "cut" };
				}
				const {
					input,
					output: wrote,
					cacheRead,
					cacheWrite,
					reasoning,
				} = event.message.usage;
				if (input || wrote || cacheRead || cacheWrite)
					emit({
						kind: "used",
						usage: {
							read: input + cacheRead + cacheWrite,
							wrote,
							asks: 1,
							ms: took,
							...(cacheRead && { cached: cacheRead }),
							...(cacheWrite && { stored: cacheWrite }),
							...(reasoning && { thought: reasoning }),
							...(first !== undefined && { first }),
						},
					});
				break;
			}
		}
	});
	const history = job.messages.map((entry) =>
		entry.role === "user"
			? user(entry.content)
			: {
					role: "assistant" as const,
					content: [{ type: "text" as const, text: entry.content }],
					api: model.api,
					provider: model.provider,
					model: model.id,
					usage,
					stopReason: "stop" as const,
					timestamp: Date.now(),
				},
	);
	const cancelled = Promise.withResolvers<Outcome>();
	const abort = () => {
		agent.abort();
		cancelled.resolve(stopped);
	};
	signal.addEventListener("abort", abort, { once: true });
	/** One break in a long piece of work must not be the end of all of it. */
	const goAgain = async () => {
		while (retries && !signal.aborted) {
			retries = false;
			await new Promise((resolve) =>
				setTimeout(resolve, waits[failures++] ?? 0),
			);
			if (signal.aborted) break;
			outcome = null;
			// Without the answer that broke off.
			agent.state.messages = agent.state.messages.slice(0, -1);
			await agent.continue();
		}
		return outcome;
	};
	const run = agent
		.prompt(history)
		.then(goAgain)
		.catch((error: unknown) => failed(error, key));
	const done = Promise.race([run, cancelled.promise]).then((result) => {
		closed = true;
		signal.removeEventListener("abort", abort);
		unsubscribe();
		agent.clearAllQueues();
		queued.clear();
		return signal.aborted ? stopped : result;
	});
	return {
		done,
		add(text) {
			if (signal.aborted || closed) return;
			const message = user(text);
			queued.add(message);
			agent.steer(message);
		},
	};
}

export function work(job: Job, options: StreamOptions = {}): Working {
	let outcome: Outcome;
	if (job.signal.aborted) outcome = stopped;
	else if (!job.connection.model.trim()) outcome = { failure: "model" };
	else if (
		!job.connection.key.trim() &&
		job.connection.format !== "openai" &&
		!options.stream
	)
		outcome = { failure: "key" };
	else {
		try {
			return start(job, options);
		} catch (error) {
			outcome = failed(error, job.connection.key.trim());
		}
	}
	return { done: Promise.resolve(outcome), add() {} };
}

export async function probe(
	connection: Connection,
	signal = new AbortController().signal,
	options: StreamOptions = {},
): Promise<{ failure: Failure; detail?: string } | null> {
	let called = false;
	const said = { key: "connectionCheck" };
	const result = await work(
		{
			connection,
			thinking: "off",
			system: "You are testing a connection. Follow the user's instruction.",
			messages: [
				{
					role: "user",
					content: "Can you call connection_check once, then reply OK?",
				},
			],
			tools: [
				{
					name: "connection_check",
					description: "Confirm that this model can call a tool.",
					parameters: {
						type: "object",
						properties: {},
						additionalProperties: false,
					},
					begins: () => said,
					async run() {
						called = true;
						return { text: "Tool call confirmed.", said };
					},
				},
			],
			signal,
			onEvent() {},
		},
		// Somebody waits for the answer, and can press it again.
		{ waits: [], ...options },
	).done;
	return (
		result ??
		(called
			? null
			: {
					failure: "model",
					detail: "The model did not call the connection check tool.",
				})
	);
}
