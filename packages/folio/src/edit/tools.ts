/**
 * What a model can do in one document: the names, words and arguments of the
 * tools, said once. The assistant in the editor takes them from here, and so
 * does the server for other agents (packages/mcp-rs), which adds what goes
 * beyond one document: which one (`id`), its `rev`, and tools of its own.
 *
 * In names and words `{document}` stands for what the application calls one,
 * and `{rev}` for the words about `rev`, where there is one. Models often see
 * only the first sentence: what an argument looks like belongs there.
 */

/** JSON Schema, as far as both sides check it. */
export interface ToolSchema {
	type: "object" | "array" | "string" | "integer" | "boolean";
	description?: string;
	properties?: Record<string, ToolSchema>;
	required?: string[];
	additionalProperties?: false;
	items?: ToolSchema;
	enum?: string[];
	minLength?: number;
	maxLength?: number;
	minItems?: number;
	maxItems?: number;
	minimum?: number;
	maximum?: number;
	default?: boolean | number | string;
}

export interface DocumentTool {
	about: string;
	fields: Record<string, ToolSchema>;
	required: string[];
}

/** Characters of Markdown in one call. */
const MOST = 200_000;

const text = (
	maxLength: number,
	description?: string,
	minLength?: number,
): ToolSchema => ({
	type: "string",
	...(minLength && { minLength }),
	maxLength,
	...(description && { description }),
});
const flag = (description?: string): ToolSchema => ({
	type: "boolean",
	default: false,
	...(description && { description }),
});
const count = (
	minimum: number,
	maximum: number | undefined,
	fallback: number,
	description?: string,
): ToolSchema => ({
	type: "integer",
	minimum,
	...(maximum !== undefined && { maximum }),
	default: fallback,
	...(description && { description }),
});
const list = (
	items: ToolSchema,
	minItems: number,
	maxItems: number,
	description?: string,
): ToolSchema => ({
	type: "array",
	minItems,
	maxItems,
	items,
	...(description && { description }),
});
const each = (
	required: string[],
	properties: Record<string, ToolSchema>,
): ToolSchema => ({
	type: "object",
	required,
	additionalProperties: false,
	properties,
});

const id = (description?: string) => text(128, description, 1);
const why = text(
	300,
	"What it is for, in one short sentence in the language of the user. They see it.",
	1,
);
const ownWhy = text(300, "Why this one, where that is not what `why` says.");
const together = text(
	40,
	"The same word for edits that only make sense together, wherever they are: the user accepts or rejects them as one. Leave it out for all others, so that they can take a part.",
	1,
);
const section = text(
	128,
	"The id of a heading: only that heading and what is under it.",
);
const version = text(
	128,
	"The id of an earlier version of it. Without it: as it is now.",
);
const versionId = id("The id of the version.");
const offset = count(0, undefined, 0);
const after = "the id of the block they come after, or `start`.";

const line = (more = "") =>
	text(2000, `One line of Markdown, without the box in front.${more}`, 1);
const DUE = "The day, 2026-12-30.";
const TIME = "To be reminded at on that day, 09:30. Only with a day.";

export const DOCUMENT_TOOLS = {
	"read_{document}": {
		about:
			"What a {document} says, as Markdown, block by block, with the id of each block. A long one comes in parts: `next` is the block to go on `from`. For one part under a heading give its id as `section`. `![…](yueditor:file/…)` stands for a picture or a file: `get_file` with the id of that block shows it.",
		fields: {
			section,
			from: text(128, "The id of the block to begin with."),
			limit: count(500, 40_000, 40_000, "Characters, about."),
			version,
		},
		required: [],
	},
	"search_{document}": {
		about:
			"Finds words in a {document}: all words of `query` have to be in it, in any order and case; with `exact`, the whole phrase. Shows the blocks where they are, with their ids, and what is before and after. This is a search for words, not for meaning: try other words when nothing is found.",
		fields: {
			query: text(500),
			exact: flag("As one phrase."),
			has: list(
				text(64),
				0,
				10,
				"Only with blocks of all these kinds, such as todo, image, table, code, attachment, board.",
			),
			limit: count(1, 50, 20),
			offset,
		},
		required: [],
	},
	"count_{document}": {
		about:
			"Count what is in a {document}, or in one part of it, exactly: words, characters, blocks of every kind (todo, image, table, heading …), to-dos that are done and open, and how often each of `phrases` is there. Use this for every question about how many, how long or how often: do not count by reading.",
		fields: {
			section,
			phrases: list(
				text(200, undefined, 1),
				1,
				20,
				"Words or phrases to count, in any case.",
			),
			whole_words: flag(
				"`cat` is then not found in `category`. It makes no difference for Chinese.",
			),
		},
		required: [],
	},
	get_outline: {
		about:
			"The headings of a {document} with their ids, and how long it is. Good to begin with when a {document} is long.",
		fields: { version },
		required: [],
	},
	"edit_{document}": {
		about:
			'Put other words in the place of some in a {document}: each of `edits` is `{"old":…,"new":…}`. `old` is Markdown exactly as reading it gives, and has to be there only once; give more of the text around it if it is not. Everything else stays as it is.',
		fields: {
			edits: list(
				each(["old", "new"], {
					old: text(MOST, undefined, 1),
					new: text(MOST),
					all: flag("Everywhere it is."),
					why: ownWhy,
					together,
				}),
				1,
				100,
			),
			why,
		},
		required: ["edits", "why"],
	},
	update_blocks: {
		about:
			'Change blocks by their ids{rev}; `edits` are `{"do":"set","block":…,"markdown":…}`, `{"do":"insert","after":…,"markdown":…}`, `{"do":"move","blocks":[…],"after":…}` or `{"do":"delete","blocks":[…]}`. They are done in order, all or none. What is inserted comes as new blocks after the one that is named.',
		fields: {
			edits: list(
				each(["do"], {
					do: { type: "string", enum: ["set", "insert", "move", "delete"] },
					block: text(128, "For `set`: the id of the block."),
					blocks: list(
						text(128),
						1,
						500,
						"For `move` and `delete`: the ids of the blocks.",
					),
					after: text(128, `For \`insert\` and \`move\`: ${after}`),
					markdown: text(MOST, "For `set` and `insert`."),
					why: ownWhy,
					together,
				}),
				1,
				200,
			),
			why,
		},
		required: ["edits", "why"],
	},
	offer_versions: {
		about:
			'Offer the user two or more `versions` of one block to choose from, each `{"name":…,"markdown":…}`{rev}. Use it when they ask for some, or when it is a matter of taste. They are shown in the {document}, in the place of the block; the user looks at each there and takes one, or none. It is always the user who decides about this.',
		fields: {
			block: id("The id of the block."),
			versions: list(
				each(["name", "markdown"], {
					name: text(
						24,
						"What to tell it from the others by, in a word or two, in the language of the user: `shorter`.",
						1,
					),
					markdown: text(MOST, "The whole block, in this version."),
					why: ownWhy,
				}),
				2,
				6,
			),
			why,
		},
		required: ["block", "versions", "why"],
	},
	"append_to_{document}": {
		about:
			"Add Markdown at the end of a {document}, or at the end of the part under a heading.",
		fields: {
			markdown: text(MOST, "What to add."),
			section: text(128, "The id of a heading."),
			why,
		},
		required: ["markdown", "why"],
	},
	"replace_{document}": {
		about:
			"Give a {document} other content, all of it. Only for a real rewrite: the user has to look at everything that is different. Blocks that say the same as before stay.",
		fields: { markdown: text(MOST, "The whole {document}."), why },
		required: ["markdown", "why"],
	},
	list_files: {
		about:
			"The pictures and attachments that are in a {document}: the block each is in, and which one in it.",
		fields: { version },
		required: [],
	},
	get_file: {
		about:
			"A picture to look at, or the words of a text file, that is in a {document}. Of other files only what they are: PDFs cannot be read yet. In Markdown, `yueditor:file/<block>` says the block.",
		fields: {
			block: id("The id of the block it is in."),
			index: count(0, undefined, 0, "Which one, where a block has several."),
			version,
		},
		required: ["block"],
	},
	add_file: {
		about:
			"Put a small picture or attachment, up to about 700 KB, into a {document} as a block of its own: its words as `text`, such as those of an SVG or CSV, or any file as `base64`. Larger ones are not supported yet: the user can add them in the application.",
		fields: {
			name: text(
				200,
				"The name of the file, or what is to be seen on a picture.",
				1,
			),
			type: {
				...text(100, "Such as image/svg+xml, text/csv or image/png."),
				minLength: 3,
			},
			text: {
				type: "string",
				minLength: 1,
				description: "What is in the file, where that is text.",
			},
			base64: {
				type: "string",
				minLength: 1,
				description: "The file, in place of `text`.",
			},
			after: text(
				128,
				"The id of the block it comes after, or `start`. Without it: at the end.",
			),
			why,
		},
		required: ["name", "type", "why"],
	},
	list_todos: {
		about:
			"To-dos of a {document}, in the lists the user sees them in. `todo` is the id of its block, `parent` the to-do it is a step of.",
		fields: {
			view: {
				type: "string",
				enum: ["all", "today", "important", "planned"],
				default: "all",
				description:
					"`today`: due today or before. `planned`: all with a date, by date.",
			},
			done: flag("Those that are done, instead of the others."),
			limit: count(1, 500, 100),
			offset,
		},
		required: [],
	},
	add_todos: {
		about:
			'Add to-dos, each `{"text":…,"due":"2026-12-30","time":"09:30","important":true}` with only `text` needed.',
		fields: {
			todos: list(
				each(["text"], {
					text: line(),
					due: text(10, DUE),
					time: text(5, TIME),
					important: { type: "boolean" },
				}),
				1,
				50,
			),
			why,
		},
		required: ["todos", "why"],
	},
	update_todos: {
		about:
			'Tick to-dos of a {document}, or give them another date, star or text: each of `todos` is `{"todo":…}` with what is to be different of `checked`, `text`, `due`, `time`, `important`. What is not said stays as it is.',
		fields: {
			todos: list(
				each(["todo"], {
					todo: id("The id of its block."),
					checked: { type: "boolean" },
					text: line(" Instead of all that is there."),
					due: text(10, `${DUE} \`none\` takes it away, and the time.`),
					time: text(5, `${TIME} \`none\` takes it away.`),
					important: { type: "boolean" },
				}),
				1,
				100,
			),
			why,
		},
		required: ["todos", "why"],
	},
	delete_todos: {
		about:
			"Take to-dos out of a {document}, with the steps beneath them. One that is done is ticked with `update_todos`, not deleted.",
		fields: {
			todos: list(text(128), 1, 100, "The ids of their blocks."),
			why,
		},
		required: ["todos", "why"],
	},
	list_versions: {
		about:
			"The earlier versions that were kept of a {document}, the newest first. To read one, read the {document} with its id as `version`.",
		fields: { limit: count(1, 200, 50), offset },
		required: [],
	},
	compare_versions: {
		about:
			"What changed in a {document}, block by block: `added`, `removed`, `changed`, `moved`. From the version `before` to the version `after`, or without `after` to how it is now. A long answer comes in parts: `next` is the `offset` for the following one.",
		fields: {
			before: id("The id of the earlier version."),
			after: text(128, "The id of the later one. Without it: as it is now."),
			offset: count(0, undefined, 0, "Changes to leave out."),
		},
		required: ["before"],
	},
	save_version: {
		about:
			"Keep a {document} as it is now as a version with a name, before something larger.",
		fields: { name: text(100, undefined, 1), note: text(500) },
		required: ["name"],
	},
	restore_version: {
		about:
			"Make a {document} what it was in an earlier version, or only some of its blocks. The user sees what would be different.",
		fields: {
			version: versionId,
			blocks: list(
				text(128),
				1,
				500,
				"Only these blocks of it. Without it: all.",
			),
			why,
		},
		required: ["version", "why"],
	},
	/** How it is asked differs: one waits for the answer, the other comes back for it. */
	ask_user: {
		about: "Ask the user something you need to know to go on.",
		fields: {
			question: text(1000, undefined, 1),
			choices: list(
				text(100, undefined, 1),
				2,
				8,
				"Answers to choose from. They can always write one of their own.",
			),
			many: flag("More than one can be chosen."),
		},
		required: ["question"],
	},
} satisfies Record<string, DocumentTool>;

export type DocumentToolName = keyof typeof DOCUMENT_TOOLS;
