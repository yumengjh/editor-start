/**
 * A model that is not one: it answers on this page, in the way a service does,
 * so that one can try the conversation without a key. Nothing is sent.
 */
export const PRETEND = {
	id: "pretend",
	service: "custom",
	name: "试用（假的模型）",
	format: "openai" as const,
	url: "https://pretend.invalid/v1",
	key: "none",
	model: "假的模型",
};

interface Message {
	role: string;
	content?: string | { text?: string }[] | null;
	tool_calls?: unknown[];
}
type Part =
	| { think: string }
	| { say: string }
	| { call: string; args: unknown };

const textOf = ({ content }: Message) =>
	typeof content === "string"
		? content
		: (content ?? []).map(({ text }) => text ?? "").join("");

interface Block {
	id: string;
	text: string;
}

/** The blocks as they were told with the first message. */
function blocksOf(messages: Message[]): Block[] {
	const first = messages.find(({ role }) => role === "user");
	const [, body = ""] = textOf(first ?? { role: "user" }).split(
		"Note (block IDs in brackets):\n",
	);
	return [...body.matchAll(/^\[([^\]\n]+)\]\n([\s\S]*?)\n\n(?=\[|$|\S)/gm)].map(
		([, id, text]) => ({ id, text }),
	);
}

const SHORTER: [RegExp, string][] = [
	[/(?:其实|的话|基本上|总的来说|非常|比较|应该|可能|就是|一下)/g, ""],
	[/，(?:然后|并且|而且)/g, "，"],
	[/(?:请大家|请各位|大家)(?:务必|一定)?/g, "请"],
	[/进行(?:了)?/g, ""],
];
function shorten(text: string): string {
	let next = text;
	for (const [from, to] of SHORTER) next = next.replace(from, to);
	if (next !== text) return next;
	// The last clause goes, where there are several.
	const cut = text.replace(
		/，[^，。！？\n]{4,}([。！？])(?=[^。！？]*$)/,
		"$1",
	);
	return cut;
}
const isProse = ({ text }: Block) =>
	text.length > 24 && !/^(?:#|\||```|!\[|[-*>\d])/.test(text);

/** What was said beside the text, about one place. */
function atMark(
	said: string,
	mark: { block: string; quote: string } | undefined,
	since: Message[],
	blocks: Block[],
): Part[] {
	const calls = since.filter(({ role }) => role === "tool").length;
	const words = said.split("This is said at mark")[0];
	if (!mark) return [{ say: "原来的字找不到了，请重新选一处。" }];
	const { block, quote } = mark;
	if (/解释|为什么|什么意思|[?？吗]\s*$/.test(words))
		return [
			{ think: "这是一个问题，只回答，不改。" },
			{
				say: `这一句说的是“${quote.slice(0, 16)}…”。它在这里交代前后的关系，**不改也读得通**。`,
			},
		];
	if (/版本/.test(words)) {
		if (calls) return [{ say: "写了三个版本，选一个，都不要也行。" }];
		// A version is the whole block, of which only the place is another.
		const all = blocks.find(({ id }) => id === block)?.text ?? quote;
		const version = (next: string) => all.replace(quote, () => next);
		const short = shorten(quote);
		return [
			{ think: "一个短的，一个客气的，一个活泼的。" },
			{
				call: "offer_versions",
				args: {
					block,
					why: "换几种说法",
					versions: [
						{
							name: "短一点",
							markdown: version(short === quote ? `${quote}（短）` : short),
						},
						{ name: "客气一点", markdown: version(`麻烦留意：${quote}`) },
						{
							name: "活泼一点",
							markdown: version(`${quote.replace(/。$/, "")}，出发！`),
						},
					],
				},
			},
		];
	}
	const next = shorten(quote);
	const edit: Part = {
		call: "edit_note",
		args: {
			edits: [{ old: quote, new: next === quote ? `${quote}（改过）` : next }],
			why: next === quote ? "按说的改了一下" : "去掉多余的话，意思不变",
		},
	};
	if (!calls)
		return [
			{
				think: `说的是“${quote.slice(0, 18)}…”。先看前后怎么接，再动手。\n日期、地点、数字不能动。\n只改这一句，别的地方不碰。`,
			},
			{ call: "read_note", args: {} },
		];
	if (/别处|也要|一起/.test(words)) {
		const other = blocks.find((each) => each.id !== block && isProse(each));
		if (calls === 1 && other)
			return [
				{
					call: "ask_user",
					args: {
						question: "下面有一段也是这样写的，一起改吗？",
						blocks: [other.id],
					},
				},
			];
		if (calls === 2) return [edit];
		return [{ say: "按你说的改了。" }];
	}
	if (calls === 1) return [{ think: "可以更短，意思还在。" }, edit];
	return [{ say: "去掉了重复的和客套的话，**日期和地点**没有动。" }];
}

/** What it does next, by what was said and what it did since. */
function next(messages: Message[]): Part[] {
	const blocks = blocksOf(messages);
	const at = messages.map(({ role }) => role).lastIndexOf("user");
	const since = messages.slice(at + 1);
	const calls = since.filter(({ role }) => role === "tool").length;
	const asked = textOf(messages[at] ?? { role: "user" });
	const said = asked.includes("Note (block IDs")
		? (asked.split(/\n\n(?=[^\n[])/).pop() ?? asked)
		: asked;
	const marks = [
		...said.matchAll(/标记 (\d+)：\[([^\]]+)\] ("(?:[^"\\]|\\.)*")/g),
	].map(([, no, block, quote]) => ({
		no: Number(no),
		block,
		quote: JSON.parse(quote) as string,
	}));
	if (/connection_check/.test(asked))
		return calls ? [{ say: "OK" }] : [{ call: "connection_check", args: {} }];

	if (/This is said at mark/.test(said))
		return atMark(said, marks[0], since, blocks);
	if (/^Work through the marks/.test(said) || /处理带上的标记/.test(said)) {
		const edits = marks.flatMap(({ no, block, quote }) => {
			const next = shorten(quote);
			return next && next !== quote ? [{ no, block, quote, next }] : [];
		});
		const now = edits[calls];
		if (now)
			return [
				{
					think: `标记 ${now.no} 在 ${now.block}，说的是“${now.quote.slice(0, 18)}…”。先看它和前后怎么接，再动手。`,
				},
				{
					call: "edit_note",
					args: {
						edits: [{ old: now.quote, new: now.next }],
						why: "去掉多余的话",
						mark: now.no,
					},
				},
			];
		return [
			{
				say: edits.length
					? `处理了 ${edits.length} 处，都只去掉了多余的话，意思没有动。`
					: "这几处已经够短了，没有改。",
			},
		];
	}
	if (/检查|标出/.test(said)) {
		if (calls)
			return [
				{ say: "标了几处读起来绕的，留着你同意的，去掉不同意的，再让我处理。" },
			];
		const found = blocks.filter(isProse).slice(0, 3);
		return [
			{ think: "从头读一遍，找绕的、前后对不上的。只标，不改。" },
			{
				call: "mark",
				args: {
					marks: found.map(({ id, text }) => ({
						quote: (/^[^。！？]*[。！？]?/.exec(text)?.[0] ?? text).slice(
							0,
							40,
						),
						block: id,
						note: "这句有点绕，可以拆成两句",
					})),
				},
			},
		];
	}
	if (/版本/.test(said)) {
		if (calls)
			return [{ say: "写了三个版本，在正文里那一段上选一个，都不要也行。" }];
		const one = blocks.find(isProse);
		if (!one) return [{ say: "这篇里没有合适的段落。" }];
		return [
			{ think: "一个短的，一个客气的，一个活泼的，差别要看得出来。" },
			{
				call: "offer_versions",
				args: {
					block: one.id,
					why: "换几种说法",
					versions: [
						{ name: "短一点", markdown: shorten(one.text) },
						{ name: "客气一点", markdown: `麻烦大家留意：${one.text}` },
						{
							name: "活泼一点",
							markdown: `${one.text.replace(/。$/, "")}，出发！`,
						},
					],
				},
			},
		];
	}
	if (/问我|不确定/.test(said)) {
		if (!calls)
			return [
				{ think: "有两种改法，差别不小，先问清楚。" },
				{
					call: "ask_user",
					args: {
						question: "语气要正式一点，还是随意一点？",
						options: ["正式一点", "随意一点"],
					},
				},
			];
		return [{ say: "好，按这个来。你说一声“改短”，我就动手。" }];
	}
	if (/短|精简|润色|改|纠错|语气|多余/.test(said)) {
		const edits = blocks.filter(isProse).flatMap(({ text }) => {
			const made = shorten(text);
			return made !== text ? [{ old: text, new: made }] : [];
		});
		if (!calls)
			return [
				{
					think:
						"先把全文再读一遍，看哪几段有多余的话。\n标题、清单和表格不动。\n日期、地点、数字一个都不能改。\n语气保持原来的，只去掉重复的和客套的。\n先读一遍，再一起改。",
				},
				{ call: "read_note", args: {} },
			];
		const [now] = edits.slice(calls - 1, calls);
		if (now && calls <= 3)
			return [
				{
					think: `${calls === 1 ? "这一段" : "下一段"}可以更短：“${now.old.slice(0, 16)}…”。`,
				},
				{
					call: "edit_note",
					args: { edits: [now], why: "去掉多余的话，意思不变" },
				},
			];
		return [
			{
				say: `改了 ${Math.min(3, edits.length)} 段，都标在正文里了：\n\n- 去掉了重复的和客套的话\n- **日期、地点和数字**都没有动\n\n一处一处看，不合适的可以拒绝。`,
			},
		];
	}
	const words = blocks.reduce((sum, { text }) => sum + text.length, 0);
	return [
		{ think: "这是一个问题，只回答，不用改文档。" },
		{
			say: `这是假的模型，只会几句固定的话。\n\n这篇有 **${blocks.length}** 块、约 ${words} 字。可以试试：\n\n1. “改短一点”：会改几段，进审阅\n2. “检查一下”：只标出来，不改\n3. “给几个版本”：在一段上选一个\n4. “先问我”：它会停下来问你`,
		},
	];
}

const wait = (ms: number, signal?: AbortSignal | null) =>
	new Promise<void>((resolve, reject) => {
		const timer = setTimeout(resolve, ms);
		signal?.addEventListener("abort", () => {
			clearTimeout(timer);
			reject(new DOMException("Aborted", "AbortError"));
		});
	});

function answer(messages: Message[], signal?: AbortSignal | null): Response {
	const parts = next(messages);
	const encoder = new TextEncoder();
	const body = new ReadableStream<Uint8Array>({
		async start(controller) {
			const send = (delta: unknown, finish: string | null = null) =>
				controller.enqueue(
					encoder.encode(
						`data: ${JSON.stringify({ id: "x", object: "chat.completion.chunk", created: 1, model: PRETEND.model, choices: [{ index: 0, delta, finish_reason: finish }] })}\n\n`,
					),
				);
			try {
				await wait(500, signal);
				let calls = 0;
				for (const part of parts) {
					if ("call" in part) {
						send({
							tool_calls: [
								{
									index: calls++,
									id: `call-${Date.now()}-${calls}`,
									type: "function",
									function: {
										name: part.call,
										arguments: JSON.stringify(part.args),
									},
								},
							],
						});
						continue;
					}
					const thinks = "think" in part;
					const text = thinks ? part.think : part.say;
					for (let i = 0; i < text.length; i += 2) {
						const piece = text.slice(i, i + 2);
						send(thinks ? { reasoning_content: piece } : { content: piece });
						await wait(thinks ? 45 : 28, signal);
					}
				}
				send({}, calls ? "tool_calls" : "stop");
				controller.enqueue(encoder.encode("data: [DONE]\n\n"));
				controller.close();
			} catch (error) {
				controller.error(error);
			}
		},
	});
	return new Response(body, {
		headers: { "content-type": "text/event-stream" },
	});
}

/** Answers what goes to the model that is not one; everything else goes its way. */
export function pretend(): () => void {
	const real = window.fetch;
	window.fetch = async (input, init) => {
		const url = input instanceof Request ? input.url : String(input);
		if (!url.startsWith(PRETEND.url)) return real(input, init);
		if (url.endsWith("/models"))
			return Response.json({ data: [{ id: PRETEND.model }] });
		const raw =
			init?.body ?? (input instanceof Request ? await input.text() : "");
		const { messages } = JSON.parse(String(raw)) as { messages: Message[] };
		return answer(
			messages,
			init?.signal ?? (input instanceof Request ? input.signal : null),
		);
	};
	return () => {
		window.fetch = real;
	};
}
