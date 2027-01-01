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

import type { ToolSchema } from "../model/tool";

export type { ToolSchema };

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
const whole = (minimum: number, maximum: number): ToolSchema => ({
	type: "integer",
	minimum,
	maximum,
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

/** Where a sticker is, and how it lies there. */
const PLACED: Record<string, ToolSchema> = {
	place: {
		type: "string",
		enum: ["line", "free"],
		description:
			"Of a sticker: on a line of its own, left, center or right by `align`; or freely over the text, by `x` and `y`. From free to a line without `align` it stays about where it was. Moving its block changes only between which lines it is.",
	},
	x: {
		type: "number",
		minimum: 0,
		maximum: 100,
		description:
			"Of a free sticker: its middle, from the left, in percent of the text. For a little further that way; to put it somewhere say `side` or `near`, if this tool has them: `x` and `y` would be a guess.",
	},
	y: {
		type: "number",
		minimum: -5000,
		maximum: 5000,
		description:
			"The same, down from where its block is, in percent of the width too.",
	},
	rotate: {
		type: "number",
		minimum: -360,
		maximum: 360,
		description: "Of a free sticker: degrees, clockwise.",
	},
	flip: { type: "boolean", description: "A sticker, left to right." },
	behind: {
		type: "boolean",
		description: "A free sticker under the text.",
	},
};
const percent = (minimum: number, description?: string): ToolSchema => ({
	type: "number",
	minimum,
	maximum: 100,
	...(description && { description }),
});

export const DOCUMENT_TOOLS = {
	"read_{document}": {
		about:
			"What a {document} says, as Markdown, block by block, with the id of each block. A long one comes in parts: `next` is the block to go on `from`. For one part under a heading give its id as `section`. `![…](yueditor:file/…)`, or `<img>` with a size or place, stands for a picture or a file: `get_file` with the id of that block shows it.",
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
			"The headings of a {document} with their ids, and how long it is. Good to begin with when a {document} is long: `blocks` is how much is under a heading. Of very many only the upper levels are told; `more` is how many headings are left out beneath one, which its id as `section` shows. `next` is the heading to go on `from`.",
		fields: {
			section: text(128, "Only the headings beneath the one with this id."),
			from: text(128, "The id of the heading to go on with."),
			version,
		},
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
	replace_words: {
		about:
			'Put other words in the place of some everywhere in a {document}, however long it is, without reading it: `words` are `{"from":…,"to":…}`. For a term, a name or a spelling that is to be the same in the whole text. Ask with `preview` first: it changes nothing, says how often they are there and shows examples, those with other letters beside them first. Say in `except` in which phrases they are to stay. They are words as one sees them, without Markdown, within one block; how they look stays. All of `words` are done at once, so that two can change places.',
		fields: {
			words: list(
				each(["from", "to"], {
					from: text(500, undefined, 1),
					to: text(2000, "Empty: they are taken away."),
				}),
				1,
				50,
			),
			preview: flag("Only look, change nothing."),
			any_case: flag("Also where the case is another one."),
			whole_words: flag(
				"`cat` is then not found in `category`. It makes no difference for Chinese.",
			),
			except: list(
				text(500, undefined, 1),
				0,
				100,
				"Phrases in which they stay as they are, such as a longer word they are part of, or a quote.",
			),
			except_blocks: list(text(128), 0, 500, "Ids of blocks to leave alone."),
			section: text(128, "Only under the heading with this id."),
			code: flag("Also in code, which is left alone otherwise."),
			why,
		},
		required: ["words", "why"],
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
	format_blocks: {
		about:
			'Change how blocks look, or words, cells or lines in them{rev}: each of `edits` is `{"blocks":[…],"text":"some words","color":"red"}`, with all that is to be different and nothing else. Without `text` it is about the whole block. The words stay as they are. Blocks of text and tables have bold, colors, size and align; pictures `width` and `align`; stickers their place; tables `cells`; code `lines`. What a block is, such as a heading, a list or a note box (`> [!TIP]`), is changed with `update_blocks`. Reading shows looks in the Markdown, and new Markdown can have them from the start: `<u>…</u>`, `<span style="color: #d83931; background-color: #ffd00059; font-size: 19px">…</span>`, `<!-- align: center; line-height: 1.5; indent: 1 -->` at the end of a paragraph, `<!-- table: header-row; merge A1:B1; fill #3370ff33 A2:C2 -->` in the line after a table, and after the language of code `showLineNumbers wrap collapsed {1,3-5} ins={7}`. Use looks where the user asks for them or the {document} has them already.',
		fields: {
			edits: list(
				each(["blocks"], {
					blocks: list(text(128), 1, 500, "The ids of the blocks."),
					text: text(
						2000,
						"Only these words, as one sees them, without Markdown. They have to be there only once.",
						1,
					),
					all: { type: "boolean", description: "`text` everywhere it is." },
					bold: { type: "boolean" },
					italic: { type: "boolean" },
					underline: { type: "boolean" },
					strike: { type: "boolean" },
					code: { type: "boolean", description: "As code within a line." },
					link: text(2000, "An address, or `none`."),
					color: text(
						20,
						"Of words: gray, red, orange, yellow, green, blue, purple, pink, one like #d83931, or `none`.",
						1,
					),
					background: text(
						20,
						"Behind words, cells, or lines of code: the same names and cyan, one like #ffd00059, or `none`. Of code only yellow, green, red, blue, purple.",
						1,
					),
					size: {
						...whole(0, 200),
						description: "Of words, in pixels. Usual is 0: about 16.",
					},
					weight: {
						...whole(0, 700),
						description:
							"Of words, also those of a heading: 300 is light, 400, 500, 700. Usual is 0. For bold take `bold`.",
					},
					align: {
						type: "string",
						enum: ["left", "center", "right", "justify"],
						description:
							"Of text, a picture, a sticker on its line, or the columns of `cells`.",
					},
					line_height: {
						type: "number",
						minimum: 0,
						maximum: 5,
						description: "Such as 1.5. Usual is 0.",
					},
					indent: {
						...whole(0, 8),
						description:
							"Of text or an item of a list, which goes with what is beneath it.",
					},
					width: {
						type: "number",
						minimum: 0,
						maximum: 100,
						description:
							"Of a picture or a sticker, in percent of the text. 0 is a picture's own size.",
					},
					cells: text(
						500,
						"Of a table: `B2`, `A1:C1`, a column `B`, rows `2:3`, or several with spaces between.",
						1,
					),
					merge: {
						type: "boolean",
						description: "Makes `cells` one. `false` parts them again.",
					},
					header_row: { type: "boolean", description: "Shades the first row." },
					header_column: { type: "boolean" },
					end_borders: {
						type: "boolean",
						description: "The lines at the top and bottom of a table.",
					},
					side_borders: { type: "boolean" },
					inner_borders: {
						type: "boolean",
						description: "The lines between the cells.",
					},
					lines: text(200, "Of code, for `background`: `3` or `1,3-5`.", 1),
					language: text(50, "Of code."),
					wrap: { type: "boolean", description: "Long lines of code." },
					line_numbers: { type: "boolean" },
					collapsed: {
						type: "boolean",
						description: "Only the head of the code is shown.",
					},
					...PLACED,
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
	crop_picture: {
		about:
			"Cut a picture that is in a {document}, turn or mirror it{rev}: `left`, `top`, `width` and `height` say the part that stays, in percent of the picture as it is now, and `ratio` gives it a shape such as `1:1`, with all of that part in it as far as the picture goes. After that it is turned, and then mirrored. A `ratio` alone cuts evenly from both sides. To cut by what is to be seen, look at the picture first (`get_file`). If you cannot look at pictures, never guess where something is: say that this takes a model that can, or ask how much to cut from which side. Its text, width and place in the {document} stay. GIFs and SVGs cannot be cut.",
		fields: {
			block: id("The id of the block of the picture."),
			left: percent(0, "Where the part begins, from the left. Without it: 0."),
			top: percent(0, "The same from the top."),
			width: percent(1, "How wide the part is. Without it: up to the edge."),
			height: percent(1),
			ratio: text(20, "Width to height of what comes out: `16:9`.", 1),
			turn: {
				type: "integer",
				minimum: 0,
				maximum: 270,
				description: "To the right: 90, 180 or 270.",
			},
			flip: { type: "boolean", description: "Left to right." },
			why,
		},
		required: ["block", "why"],
	},
	list_stickers: {
		about:
			"The stickers that the user has, in their packs. A name says what a sticker shows: choose by it. Those with `unnamed` have none, or one like IMG_2034 that says nothing: `look_at_stickers` shows what they are.",
		fields: {
			query: text(
				200,
				"Only those with all these words in the name or the pack.",
			),
			unnamed: flag("Only those whose name says nothing."),
			limit: count(1, 500, 200),
			offset,
		},
		required: [],
	},
	look_at_stickers: {
		about:
			"See what stickers show, a few at a time. Only for those that `list_stickers` calls `unnamed`: the others are known by their names. Give each one a name right after (`name_stickers`), so that nobody has to look again.",
		fields: {
			stickers: list(id(), 1, 8, "Their ids."),
		},
		required: ["stickers"],
	},
	name_stickers: {
		about:
			'Give names to stickers that have none that says anything: each of `names` is `{"sticker":"…","name":"sleepy cat, good night"}`, in the language of the user, in a few words: what it shows, and what one says with it. Only after you saw them, or as the user told you. A name that says something already is the user\'s, and stays.',
		fields: {
			names: list(
				each(["sticker", "name"], {
					sticker: id("Its id."),
					name: text(60, undefined, 1),
				}),
				1,
				50,
			),
		},
		required: ["names"],
	},
	add_sticker: {
		about:
			"Put a sticker of the user's into a {document}, by its id from `list_stickers`: on a line of its own, or freely over the text. Only where the user asks for stickers, and one or two rather than many.",
		fields: {
			sticker: id("Its id."),
			after: text(
				128,
				"The id of the block it comes after, or `start`. Without it: at the end.",
			),
			width: percent(6, "In percent of the text. Without it: 40."),
			align: { type: "string", enum: ["left", "center", "right"] },
			...PLACED,
			why,
		},
		required: ["sticker", "why"],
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
