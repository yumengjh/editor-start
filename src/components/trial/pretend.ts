/**
 * A model that is not one: it answers on this page, in the way a service does,
 * so that one can try the conversation without a key. Nothing is sent. It says
 * the same few things in the language of the document, Chinese or English.
 */
export const PRETEND = {
	id: "pretend",
	service: "custom",
	name: "试用（假的模型）",
	format: "openai" as const,
	url: "https://pretend.invalid/v1",
	key: "none",
	model: "假的模型",
	// So that one sees what the numbers look like. It is no real money.
	price: { currency: "CNY", read: 2, wrote: 8, cached: 0.2 },
};
export const PRETEND_EN = {
	...PRETEND,
	name: "Try it (a pretend model)",
	model: "Pretend model",
};

/** What the document is written in; the asks have Chinese in them always. */
let english = false;
const l = (zh: string, en: string) => (english ? en : zh);
const isEnglish = (blocks: Block[]) =>
	(
		blocks
			.map(({ text }) => text)
			.join("")
			.match(/[\u4e00-\u9fff]/g) ?? []
	).length < 20;

interface Message {
	role: string;
	content?: string | { text?: string }[] | null;
	tool_calls?: unknown[];
}
type Part =
	| { think: string }
	/** `whole`: not letter by letter. */
	| { say: string; whole?: boolean }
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
	[/ (?:really|very|just|basically|actually|quite|simply)(?= )/g, ""],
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
	if (cut !== text) return cut;
	return text.replace(/,[^,.!?\n]{8,}([.!?])(?=[^.!?]*$)/, "$1");
}
const isProse = ({ text }: Block) =>
	text.length > 24 && !/^(?:#|\||```|!\[|[-*>\d])/.test(text);

/** Marked words as the note has them: there "**" and the like may be between. */
function writtenOf(quote: string, block: string, blocks: Block[]): string {
	const all = blocks.find(({ id }) => id === block)?.text ?? quote;
	if (all.includes(quote)) return quote;
	const letters = [...quote].map((each) =>
		each.replace(/[.*+?^${}()|[\]\\]/, "\\$&"),
	);
	return new RegExp(letters.join("[*_~`]*")).exec(all)?.[0] ?? quote;
}

const sentenceOf = (text: string) =>
	(/^[^。！？]*?(?:[。！？]|[.!?](?= |$))/.exec(text)?.[0] ?? text).slice(
		0,
		english ? 90 : 40,
	);

/** Three ways to say it; `whole` puts each where it belongs. */
const versionsOf = (
	text: string,
	short: string,
	whole: (next: string) => string,
) => ({
	why: l("换几种说法", "Other ways to say it"),
	versions: [
		{ name: l("短一点", "Shorter"), markdown: whole(short) },
		{
			name: l("客气一点", "Politer"),
			markdown: whole(`${l("麻烦大家留意：", "Please note: ")}${text}`),
		},
		{
			name: l("活泼一点", "Livelier"),
			markdown: whole(
				`${text.replace(/[。.]$/, "")}${l("，出发！", ", off we go!")}`,
			),
		},
	],
});

/** What was said beside the text, about one place. */
function atMark(
	said: string,
	mark: { block: string; quote: string } | undefined,
	since: Message[],
	blocks: Block[],
): Part[] {
	const calls = since.filter(({ role }) => role === "tool").length;
	const words = said.split("This is said at mark")[0];
	if (!mark)
		return [
			{
				say: l(
					"原来的字找不到了，请重新选一处。",
					"Those words are gone. Please choose a place again.",
				),
			},
		];
	const { block, quote } = mark;
	if (/解释|为什么|什么意思|explain|[?？吗]\s*$/i.test(words))
		return [
			{
				think: l("这是一个问题，只回答，不改。", "A question: only answer it."),
			},
			{
				say: l(
					`这一句说的是“${quote.slice(0, 16)}…”。它在这里交代前后的关系，**不改也读得通**。`,
					`This is about “${quote.slice(0, 32)}…”. It ties what is before to what comes after, and **reads well as it is**.`,
				),
			},
		];
	if (/收回|take .*back/i.test(words))
		return calls
			? [
					{
						say: l(
							"收回了，这一处和原来一样。",
							"Taken back: this place is as it was.",
						),
					},
				]
			: [{ call: "withdraw_changes", args: { blocks: [block] } }];
	if (/版本|方案|别的说法|version|other way/i.test(words)) {
		if (calls)
			return [
				{
					say: l(
						"写了三个版本，选一个，都不要也行。",
						"There are three versions. Choose one, or none.",
					),
				},
			];
		// A version is the whole block, of which only the place is another.
		const all = blocks.find(({ id }) => id === block)?.text ?? quote;
		const version = (next: string) =>
			all.replace(writtenOf(quote, block, blocks), () => next);
		const short = shorten(quote);
		return [
			{
				think: l(
					"一个短的，一个客气的，一个活泼的。",
					"A short one, a polite one, a lively one.",
				),
			},
			{
				call: "offer_versions",
				args: {
					block,
					...versionsOf(
						quote,
						short === quote ? `${quote}${l("（短）", " (short)")}` : short,
						version,
					),
				},
			},
		];
	}
	const next = shorten(quote);
	const edit: Part = {
		call: "edit_note",
		args: {
			edits: [
				{
					old: writtenOf(quote, block, blocks),
					new: next === quote ? `${quote}${l("（改过）", " (changed)")}` : next,
				},
			],
			why:
				next === quote
					? l("按说的改了一下", "Changed as you said")
					: l("去掉多余的话，意思不变", "Shorter, with the same meaning"),
		},
	};
	if (!calls)
		return [
			{
				think: l(
					`说的是“${quote.slice(0, 18)}…”。先看前后怎么接，再动手。\n日期、地点、数字不能动。\n只改这一句，别的地方不碰。`,
					`It is about “${quote.slice(0, 36)}…”. First see what is around it.\nDates, places and numbers stay.\nOnly this place, nothing else.`,
				),
			},
			{ call: "read_note", args: {} },
		];
	if (/别处|也要|一起|elsewhere|as well/i.test(words)) {
		const other = blocks.find((each) => each.id !== block && isProse(each));
		if (calls === 1 && other)
			return [
				{
					call: "ask_user",
					args: {
						question: l(
							"下面有一段也是这样写的，一起改吗？",
							"There is another paragraph like it. Change that as well?",
						),
						blocks: [other.id],
					},
				},
			];
		if (calls === 2) return [edit];
		return [{ say: l("按你说的改了。", "Done as you said.") }];
	}
	if (calls === 1)
		return [
			{
				think: l(
					"可以更短，意思还在。",
					"It can be shorter and still say the same.",
				),
			},
			edit,
		];
	return [
		{
			say: l(
				"去掉了重复的和客套的话，**日期和地点**没有动。",
				"Took out what was not needed. **Dates and places** are as they were.",
			),
		},
	];
}

/** One that goes on until all is done: a plan, part by part, and read again. */
function thorough(
	asked: string,
	calls: number,
	blocks: Block[],
): Part[] | null {
	const edits = blocks.filter(isProse).flatMap(({ text }) => {
		const made = shorten(text);
		return made !== text ? [{ old: text, new: made }] : [];
	});
	if (edits.length < 3) return null;
	const tasks = [
		l("日期、地点和数字一个都不变", "No date, place or number is another one"),
		...edits
			.slice(0, 2)
			.map(({ old }) =>
				l(`改短“${old.slice(0, 8)}…”`, `Shorten “${old.slice(0, 18)}…”`),
			),
		l("从头再读一遍", "Read all of it once more"),
	];
	const plan = (done: number): Part => ({
		call: "update_plan",
		args: {
			tasks: tasks.map((text, i) => ({
				text,
				state: i < done ? "done" : i === done ? "doing" : "todo",
				...(i < done &&
					i > 0 && {
						note: l("回读过，意思没变", "Read again: it says the same"),
					}),
			})),
		},
	});
	const edit = (at: number): Part => ({
		call: "edit_note",
		args: {
			edits: [edits[at]],
			why: l("去掉多余的话，意思不变", "Shorter, with the same meaning"),
		},
	});
	const read: Part = { call: "read_note", args: {} };
	const think = (zh: string, en: string): Part => ({ think: l(zh, en) });
	const again = asked.startsWith("Somebody else has compared");
	const steps: Part[][] = again
		? [
				[
					think(
						"说得对，后面还有一段没有改到。先看清楚再改。",
						"That is right: one more paragraph says too much.",
					),
					edit(2),
				],
				[read],
				[plan(tasks.length)],
			]
		: [
				[
					think(
						"先想清楚最后要成什么样：短，但是日期、地点、数字都在。\n分成几处，一处一处来，每处改完都回头看。",
						"First what it has to be in the end: short, with every date, place and number.\nThen part by part, and each is read again.",
					),
					plan(0),
				],
				[read],
				[
					think("第一处重复的话多，先改它。", "The first one repeats itself."),
					plan(1),
					edit(0),
				],
				[read],
				[think("读着顺，意思没变。下一处。", "That reads well. On."), plan(2)],
				[edit(1)],
				[read],
				[plan(3)],
				[read],
				[plan(tasks.length)],
			];
	return (
		steps[calls] ?? [
			{
				say: again
					? l(
							"第二遍：漏掉的那一段也改短了，**日期、地点和数字**都在。",
							"Second time: the one I missed is shorter as well. **Dates, places and numbers** are all there.",
						)
					: l(
							"改短了两段，每段改完都回读过。",
							"Two paragraphs are shorter, and each was read again.",
						),
			},
		]
	);
}

/** What it does next, by what was said and what it did since. */
function next(all: Message[]): Part[] {
	/** Pictures a tool gave come after it as if the user had sent them. */
	const messages = all.filter(
		(message) => !textOf(message).startsWith("Attached image"),
	);
	const blocks = blocksOf(messages);
	english = isEnglish(blocks);
	const at = messages.map(({ role }) => role).lastIndexOf("user");
	const since = messages.slice(at + 1);
	const calls = since.filter(({ role }) => role === "tool").length;
	const asked = textOf(messages[at] ?? { role: "user" });
	const said = /\(block IDs in brackets\)|^This note is long/m.test(asked)
		? (asked.split(/\n\n(?=[^\n[])/).pop() ?? asked)
		: asked;
	/** Without what is told by the way after it: "[...]". */
	const own = said.split(/\n\n\[/)[0];
	const marks = [
		...said.matchAll(
			/标记 (\d+)：\[([^\]]+)\] ("(?:[^"\\]|\\.)*")(?:，留言 ("(?:[^"\\]|\\.)*"))?/g,
		),
	].map(([, no, block, quote, note]) => ({
		no: Number(no),
		block,
		quote: JSON.parse(quote) as string,
		note: note ? (JSON.parse(note) as string) : "",
	}));
	if (/connection_check/.test(asked))
		return calls ? [{ say: "OK" }] : [{ call: "connection_check", args: {} }];

	// One part of a long note, by itself: it sees nothing else.
	const [, part] =
		/^Your part, [^\n]+\(block IDs in brackets\):\n([\s\S]*)$/m.exec(asked) ??
		[];
	if (part !== undefined) {
		const edits = [
			...part.matchAll(/^\[([^\]\n]+)\]\n([\s\S]*?)(?=\n\n\[|$(?![\s\S]))/gm),
		].flatMap(([, id, text]) => {
			const markdown = shorten(text);
			return isProse({ id, text }) && markdown !== text
				? [{ do: "set", block: id, markdown }]
				: [];
		});
		return calls || !edits.length
			? [{ say: "-", whole: true }]
			: [{ call: "update_blocks", args: { why: "改短", edits } }];
	}

	// Any tool by its name, and what it answers: `工具 list_files {}`.
	const [, tool, args] =
		/^(?:工具|tool) (\w+) (\{.*?\})\s*(?:\n\n\[|$)/s.exec(said) ?? [];
	if (tool)
		return calls
			? [
					{
						say: `\`\`\`json\n${textOf(since[since.length - 1])}\n\`\`\``,
						whole: true,
					},
				]
			: [{ call: tool, args: JSON.parse(args) }];

	// Handed over at a timetable: only lines like "周一 1-2 高等数学 A201 张老师".
	const [, table, given] =
		/timetable with the id (\S+) in the note[\s\S]*?-{10}\n([\s\S]*)\n-{10}/.exec(
			said,
		) ?? [];
	if (table) {
		if (calls)
			return [
				{
					say: l(
						"整理好了，在课程表上看看。作息和开学日期没有动。",
						"Done: have a look at the timetable. Its times and first day are as they were.",
					),
				},
			];
		const add = [
			...given.matchAll(
				/^(?:周|星期)([一二三四五六日])\s+(\d+)(?:-(\d+))?\s+(\S+)(?:\s+(\S+))?(?:\s+(\S+))?/gm,
			),
		].map(([, day, from, to, name, place, teacher]) => ({
			name,
			...(teacher && { teacher }),
			times: [
				{
					day: "一二三四五六日".indexOf(day) + 1,
					from: Number(from),
					...(to && { to: Number(to) }),
					...(place && { place }),
				},
			],
		}));
		return add.length
			? [
					{
						call: "update_timetable",
						args: {
							block: table,
							add,
							why: l("把你给的课放进去", "What you gave me, put in"),
						},
					},
				]
			: [
					{
						say: l(
							"我是假的模型，只认得“周一 1-2 高等数学 A201 张老师”这样的行。接一个真的模型，什么格式都行。",
							"I am only pretending, and read lines like “周一 1-2 高等数学 A201 张老师”. A real model reads anything.",
						),
					},
				];
	}

	// What is asked of it while nobody waits: see `mind.ts` of the assistant.
	const about = textOf(messages[0] ?? { role: "system" });
	if (/Call report_check once/.test(about)) {
		if (!calls)
			return [
				{ call: "count_note", args: {} },
				{ call: "read_note", args: {} },
			];
		const met = /第二遍|Second time/.test(asked);
		return [
			{
				call: "report_check",
				args: {
					met,
					gaps: met
						? []
						: [
								l(
									"还有一段没有改短，里面有重复的话。",
									"One more paragraph is as long as before.",
								),
							],
				},
			},
		];
	}
	if (/done thoroughly/.test(about)) {
		const turn = messages.slice(at + 1);
		// Of one answer several calls can come: what counts is how often it was asked.
		const parts = thorough(
			asked,
			turn.filter(({ role }) => role === "assistant").length,
			blocks,
		);
		if (parts) return parts;
	}
	if (/keep_memories/.test(about)) {
		const spoken = (asked.split("the oldest first:\n")[1] ?? "")
			.split("\n")
			.flatMap((line) => {
				try {
					return [JSON.parse(line) as string];
				} catch {
					return [];
				}
			});
		return [
			{
				call: "keep_memories",
				args: {
					memories: spoken
						.filter((line) =>
							/以后|总是|喜欢|我[是在叫]|always|i (?:am|like)/i.test(line),
						)
						.slice(0, 3)
						.map((words) => ({
							text: words,
							words,
							kind: /以后|总是|喜欢|always|like/i.test(words)
								? "preference"
								: "user",
						})),
				},
			},
		];
	}
	if (/tidy_memories/.test(about)) {
		const all = asked.split("\n").flatMap((line) => {
			try {
				return [
					JSON.parse(line) as {
						id: string;
						text: string;
						by?: string;
						times?: number;
						kind: string;
					},
				];
			} catch {
				return [];
			}
		});
		const own = all.filter(({ by }) => by !== "user");
		// Of two where one has all the words of the other, the longer one.
		const merge = own.flatMap((long) => {
			const short = own.find(
				(each) => each !== long && long.text.includes(each.text),
			);
			return short
				? [{ ids: [short.id, long.id], text: long.text, kind: long.kind }]
				: [];
		});
		const often = own.filter(({ times = 1 }) => times >= 3).slice(0, 1);
		return [
			{
				call: "tidy_memories",
				args: {
					merge,
					rules: often.map(({ id, text }) => ({
						ids: [id],
						text: `- ${text}`,
						why: l("这件事你说过几次了", "You said this several times"),
					})),
					summary: all
						.map(({ text }) => text)
						.join(" ")
						.slice(0, 300),
				},
			},
		];
	}

	// What it keeps of the user, from the words it always gets.
	const known = [
		...textOf(messages[0] ?? { role: "system" }).matchAll(
			/^- \[([\w-]+)\] (.+)$/gm,
		),
	].map(([, id, text]) => ({ id, text }));
	const [, fact] =
		/^(?:请|帮我|你要)?记(?:住|一下|得)[：:，,\s]*(.+)$/s.exec(own) ??
		/^(?:please )?remember(?: that)?[:,\s]+(.+)$/is.exec(own) ??
		[];
	if (fact)
		return calls
			? [
					{
						say: l(
							"记住了，别的文档里也记得。",
							"I will remember, in all documents.",
						),
					},
				]
			: [
					{
						call: "remember",
						args: {
							text: fact.trim().slice(0, 500),
							words: fact.trim().slice(0, 500),
							kind: /喜欢|以后|用|like|always/i.test(fact)
								? "preference"
								: "user",
						},
					},
				];
	const [, gone] =
		/^(?:请|帮我)?忘(?:掉|记|了)[：:，,\s]*(.+)$/s.exec(own) ??
		/^(?:please )?forget(?: that)?[:,\s]+(.+)$/is.exec(own) ??
		[];
	if (gone) {
		if (calls) return [{ say: l("忘掉了。", "Forgotten.") }];
		const word = gone.trim();
		const ids = known
			.filter(({ text }) => text.includes(word) || word.includes(text))
			.map(({ id }) => id);
		return ids.length
			? [{ call: "forget", args: { ids } }]
			: [
					{
						say: l("没有记过这件事。", "There is no such thing in my memory."),
					},
				];
	}
	if (/记得.*(?:什么|哪些)|what .*remember/i.test(said))
		return [
			{
				say: known.length
					? known.map(({ text }) => `- ${text}`).join("\n")
					: l("还没有记住什么。", "Nothing yet."),
				whole: true,
			},
		];

	if (/This is said at mark/.test(said))
		return atMark(said, marks[0], since, blocks);
	if (/^Work through the marks/.test(said) || /处理带上的标记/.test(said)) {
		const question = marks.find(({ note }) => /[?？吗]\s*$/.test(note));
		if (question && !calls)
			return [
				{
					call: "answer_mark",
					args: {
						mark: question.no,
						text: l(
							"可以留着：它交代了**前后的关系**。",
							"It can stay: it ties **before and after** together.",
						),
					},
				},
			];
		if (question && marks.length === 1)
			return [{ say: l("回答写在标记那里了。", "The answer is at the mark.") }];
		const edits = marks.flatMap(({ no, block, quote }) => {
			const next = shorten(quote);
			return next && next !== quote ? [{ no, block, quote, next }] : [];
		});
		const now = edits[calls];
		if (now)
			return [
				{
					think: l(
						`标记 ${now.no} 在 ${now.block}，说的是“${now.quote.slice(0, 18)}…”。先看它和前后怎么接，再动手。`,
						`Mark ${now.no} is about “${now.quote.slice(0, 36)}…”. First see what is around it.`,
					),
				},
				{
					call: "edit_note",
					args: {
						edits: [
							{ old: writtenOf(now.quote, now.block, blocks), new: now.next },
						],
						why: l("去掉多余的话", "Shorter"),
						mark: now.no,
					},
				},
			];
		return [
			{
				say: edits.length
					? l(
							`处理了 ${edits.length} 处，都只去掉了多余的话，意思没有动。`,
							`Worked on ${edits.length}: each is shorter and says the same.`,
						)
					: l(
							"这几处已经够短了，没有改。",
							"These are short enough already. Nothing was changed.",
						),
			},
		];
	}
	if (/标记.*去掉|去掉.*标记|remove .*marks/i.test(said)) {
		if (!calls) return [{ call: "list_marks", args: {} }];
		const list = textOf(since.filter(({ role }) => role === "tool")[0]);
		const numbers = [...list.matchAll(/"mark":(\d+)/g)].map(([, no]) =>
			Number(no),
		);
		if (calls === 1 && numbers.length)
			return [{ call: "remove_marks", args: { marks: numbers } }];
		return [{ say: l("标记都去掉了。", "The marks are gone.") }];
	}
	if (/检查|标出|\bcheck\b/i.test(said)) {
		if (calls)
			return [
				{
					say: l(
						"标了几处读起来绕的，留着你同意的，去掉不同意的，再让我处理。",
						"Marked a few places that are hard to read. Keep those you agree with, remove the others, and let me work on them.",
					),
				},
			];
		const found = blocks.filter(isProse).slice(0, 3);
		return [
			{
				think: l(
					"从头读一遍，找绕的、前后对不上的。只标，不改。",
					"Read it from the top and look for what is hard to follow. Only mark, change nothing.",
				),
			},
			{
				call: "mark",
				args: {
					marks: found.map(({ id, text }) => ({
						quote: sentenceOf(text),
						block: id,
						note: l(
							"这句有点绕，可以拆成两句",
							"A bit hard to follow: make it two sentences",
						),
					})),
				},
			},
		];
	}
	if (/版本|version/i.test(said)) {
		if (calls)
			return [
				{
					say: l(
						"写了三个版本，在正文里那一段上选一个，都不要也行。",
						"There are three versions of one paragraph. Choose one in the text, or none.",
					),
				},
			];
		const one = blocks.find(isProse);
		if (!one)
			return [
				{ say: l("这篇里没有合适的段落。", "There is no paragraph for that.") },
			];
		return [
			{
				think: l(
					"一个短的，一个客气的，一个活泼的，差别要看得出来。",
					"A short one, a polite one, a lively one: one should see the difference.",
				),
			},
			{
				call: "offer_versions",
				args: {
					block: one.id,
					...versionsOf(one.text, shorten(one.text), (next) => next),
				},
			},
		];
	}
	if (/选几个|several of them/i.test(said)) {
		if (!calls)
			return [
				{
					call: "ask_user",
					args: {
						question: l("要改哪几样？", "What should I work on?"),
						choices: [
							l("错字", "Spelling"),
							l("标点", "Punctuation"),
							l("语气", "Tone"),
						],
						many: true,
					},
				},
			];
		return [{ say: l("好，就改这些。", "Good, only these.") }];
	}
	if (/问我|不确定|ask me/i.test(said)) {
		if (!calls)
			return [
				{
					think: l(
						"有两种改法，差别不小，先问清楚。",
						"There are two ways, and they differ a lot. Ask first.",
					),
				},
				{
					call: "ask_user",
					args: {
						question: l(
							"语气要正式一点，还是随意一点？",
							"Should it sound more formal, or more relaxed?",
						),
						choices: [
							l("正式一点", "More formal"),
							l("随意一点", "More relaxed"),
						],
					},
				},
			];
		return [
			{
				say: l(
					"好，按这个来。你说一声“改短”，我就动手。",
					"Good, like that. Say “shorter”, and I begin.",
				),
			},
		];
	}
	if (
		!/不要改|change nothing/i.test(said) &&
		/短|精简|润色|改|纠错|语气|多余|short|polish|correct|tone|improve|rewrite|trim/i.test(
			said,
		)
	) {
		const edits = blocks.filter(isProse).flatMap(({ text }) => {
			const made = shorten(text);
			return made !== text ? [{ old: text, new: made }] : [];
		});
		if (!calls)
			return [
				{
					think: l(
						"先把全文再读一遍，看哪几段有多余的话。\n标题、清单和表格不动。\n日期、地点、数字一个都不能改。\n语气保持原来的，只去掉重复的和客套的。\n先读一遍，再一起改。",
						"Read all of it once more, and see which paragraphs say too much.\nHeadings, lists and tables stay.\nNo date, place or number may change.\nKeep the tone, and take out only what is not needed.",
					),
				},
				{ call: "read_note", args: {} },
			];
		const [now] = edits.slice(calls - 1, calls);
		if (now && calls <= 3)
			return [
				{
					think: l(
						`${calls === 1 ? "这一段" : "下一段"}可以更短：“${now.old.slice(0, 16)}…”。`,
						`${calls === 1 ? "This one" : "The next one"} can be shorter: “${now.old.slice(0, 32)}…”.`,
					),
				},
				{
					call: "edit_note",
					args: {
						edits: [now],
						why: l("去掉多余的话，意思不变", "Shorter, with the same meaning"),
					},
				},
			];
		const count = Math.min(3, edits.length);
		if (!count)
			return [
				{
					say: l(
						"没有找到多余的话，这篇已经够短了。",
						"I found nothing to leave out: it is short enough already.",
					),
				},
			];
		return [
			{
				say: l(
					`改了 ${count} 段，都标在正文里了：\n\n- 去掉了重复的和客套的话\n- **日期、地点和数字**都没有动\n\n一处一处看，不合适的可以拒绝。`,
					`Changed ${count}, all shown in the text:\n\n- took out what was not needed\n- **dates, places and numbers** are as they were\n\nGo through them one by one, and reject what you do not like.`,
				),
			},
		];
	}
	const words = blocks.reduce((sum, { text }) => sum + text.length, 0);
	return [
		{
			think: l(
				"这是一个问题，只回答，不用改文档。",
				"A question: only answer it, change nothing.",
			),
		},
		{
			say: l(
				`这是假的模型，只会几句固定的话。\n\n这篇有 **${blocks.length}** 块、约 ${words} 字。可以试试：\n\n1. “改短一点”：会改几段，进审阅\n2. “检查一下”：只标出来，不改\n3. “给几个版本”：在一段上选一个\n4. “先问我”：它会停下来问你\n\n点上面模型的名字，可以换成自己的密钥。`,
				`This is not a real model: it knows only a few answers.\n\nThe document has **${blocks.length}** blocks. You can try:\n\n1. “Make it shorter”: changes a few paragraphs, for you to review\n2. “Check it”: only marks places\n3. “A few versions”: choose one for a paragraph\n4. “Ask me first”: it stops and asks\n\nPress the name of the model above to use a key of your own.`,
			),
		},
	];
}

/** About as many as there would be: what was sent before is in the cache. */
function usageOf(messages: Message[], parts: Part[]) {
	const count = (value: unknown) => Math.ceil(JSON.stringify(value).length / 2);
	const last = messages.map(({ role }) => role).lastIndexOf("assistant");
	const thought = count(parts.filter((part) => "think" in part));
	const prompt = count(messages) + 1200;
	const written = count(parts);
	return {
		prompt_tokens: prompt,
		completion_tokens: written,
		total_tokens: prompt + written,
		prompt_tokens_details: {
			cached_tokens: last < 0 ? 0 : count(messages.slice(0, last)) + 1200,
		},
		completion_tokens_details: { reasoning_tokens: thought },
	};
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
					const step = "whole" in part && part.whole ? text.length : 2;
					for (let i = 0; i < text.length; i += step) {
						const piece = text.slice(i, i + step);
						send(thinks ? { reasoning_content: piece } : { content: piece });
						await wait(thinks ? 45 : 28, signal);
					}
				}
				send({}, calls ? "tool_calls" : "stop");
				controller.enqueue(
					encoder.encode(
						`data: ${JSON.stringify({ id: "x", object: "chat.completion.chunk", created: 1, model: PRETEND.model, choices: [], usage: usageOf(messages, parts) })}\n\n`,
					),
				);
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
