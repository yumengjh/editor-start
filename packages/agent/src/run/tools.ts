import { plainTextOf } from "@yumg/yueditor/core";
import {
	type Edit,
	type Edited,
	edit,
	FILE,
	isLimit,
	partsOf,
} from "@yumg/yueditor/edit";
import {
	blockIdOf,
	kindOf,
	makeChanges,
	type ReviewChange,
} from "@yumg/yueditor/review";
import { blockQuote, gridOf } from "../places";
import { hasText, splitsPair, textOf } from "../text";
import type { DocBlock, Place } from "../types";
import { clip, NOTE_LIMIT, noteBlocks, noteOutline } from "./context";
import type { Desk, Proposal, Said, Tool } from "./host";
import { allowed, check, type Scope } from "./scope";

type Args = Record<string, unknown>;
interface Result {
	text: string;
	said: Said;
	wrong?: boolean;
}
type Schema = {
	type?: string;
	properties?: Record<string, Schema>;
	required?: string[];
	additionalProperties?: false;
	anyOf?: Schema[];
	items?: Schema;
	enum?: string[];
	minLength?: number;
	maxLength?: number;
	minItems?: number;
	maxItems?: number;
	minimum?: number;
	maximum?: number;
	default?: boolean | number;
	description?: string;
};

const MOST = 200_000;
const object = (
	properties: Record<string, Schema>,
	...required: string[]
): Schema => ({
	type: "object",
	properties,
	required,
	additionalProperties: false,
});
const string = (
	maxLength?: number,
	description?: string,
	minLength = 0,
): Schema => ({
	type: "string",
	...(maxLength !== undefined && { maxLength }),
	...(description && { description }),
	...(minLength && { minLength }),
});
const array = (items: Schema, minItems: number, maxItems?: number): Schema => ({
	type: "array",
	items,
	minItems,
	...(maxItems !== undefined && { maxItems }),
});
const integer = (
	minimum: number,
	maximum?: number,
	fallback?: number,
): Schema => ({
	type: "integer",
	minimum,
	...(maximum !== undefined && { maximum }),
	...(fallback !== undefined && { default: fallback }),
});
const id = string(128);
const number = integer(1);
const why = string(
	300,
	"What it is for, in one short sentence in the language of the user. They see it.",
	1,
);
const ownWhy = string(300, "Why this one, where that is not what `why` says.");
const together = string(
	40,
	"The same word for edits that only make sense together, wherever they are: the user accepts or rejects them as one. Leave it out for all others, so that they can take a part.",
	1,
);
const mark = {
	anyOf: [number, array(number, 1)],
	description: "The number or numbers of the marks this is for.",
};
const editInfo = { why: ownWhy, together };
const updateFields = {
	do: { type: "string", enum: ["set", "insert", "move", "delete"] },
	block: string(128, "For `set`: the id of the block."),
	blocks: {
		...array(id, 1, 500),
		description: "For `move` and `delete`: the ids of the blocks.",
	},
	after: string(
		128,
		"For `insert` and `move`: the id of the block they come after, or `start`.",
	),
	markdown: string(MOST, "For `set` and `insert`."),
	...editInfo,
};
const updateKeys = {
	set: ["block", "markdown"],
	insert: ["after", "markdown"],
	move: ["blocks", "after"],
	delete: ["blocks"],
} as const;

function invalid(
	value: unknown,
	schema: Schema,
	path: string,
): string | undefined {
	if (schema.anyOf)
		return schema.anyOf.some((option) => !invalid(value, option, path))
			? undefined
			: `${path} must be a mark number or a nonempty array of mark numbers.`;
	switch (schema.type) {
		case "object": {
			if (!value || typeof value !== "object" || Array.isArray(value))
				return `${path} must be an object.`;
			const fields = schema.properties ?? {};
			const args = value as Args;
			for (const key of schema.required ?? [])
				if (!Object.getOwnPropertyDescriptor(args, key))
					return `${path}.${key} is missing.`;
			for (const [key, field] of Object.entries(args)) {
				if (!Object.getOwnPropertyDescriptor(fields, key))
					return `${path}.${key} is not a parameter.`;
				const error = invalid(field, fields[key], `${path}.${key}`);
				if (error) return error;
			}
			break;
		}
		case "array": {
			if (!Array.isArray(value)) return `${path} must be an array.`;
			if (value.length < (schema.minItems ?? 0))
				return `${path} needs at least ${schema.minItems} items.`;
			if (schema.maxItems !== undefined && value.length > schema.maxItems)
				return `${path} takes at most ${schema.maxItems} items.`;
			for (let i = 0; i < value.length; i++) {
				const error = invalid(
					value[i],
					schema.items as Schema,
					`${path}[${i + 1}]`,
				);
				if (error) return error;
			}
			break;
		}
		case "string": {
			if (typeof value !== "string") return `${path} must be a string.`;
			if (schema.enum && !schema.enum.includes(value))
				return `${path} must be one of ${schema.enum.join(", ")}.`;
			const min = schema.minLength ?? 0;
			const max = schema.maxLength ?? Infinity;
			if (value.length <= max && value.length >= 2 * min) break;
			let length = 0;
			for (const _ of value) length++;
			if (length < min) return `${path} needs at least ${min} characters.`;
			if (length > max) return `${path} takes at most ${max} characters.`;
			break;
		}
		case "integer":
			if (typeof value !== "number" || !Number.isSafeInteger(value))
				return `${path} must be an integer.`;
			if (schema.minimum !== undefined && value < schema.minimum)
				return `${path} must be at least ${schema.minimum}.`;
			if (schema.maximum !== undefined && value > schema.maximum)
				return `${path} must be at most ${schema.maximum}.`;
			break;
		case "boolean":
			if (typeof value !== "boolean") return `${path} must be a boolean.`;
			break;
	}
}

const wrong = (text: string, key = "wrong"): Result => ({
	wrong: true,
	text,
	said: { key, detail: text },
});
const notFound = (text: string): Result =>
	wrong(`${text} Read the note again with \`read_note\`.`, "notFound");
const done = (
	value: unknown,
	key: string,
	vars?: Record<string, number | string>,
	detail?: string,
): Result => {
	const text = typeof value === "string" ? value : JSON.stringify(value);
	return { text, said: { key, ...(vars && { vars }), detail: detail ?? text } };
};

function goOn(signal: AbortSignal) {
	if (signal.aborted) throw signal.reason ?? new Error("Stopped");
}

function tool(
	name: string,
	description: string,
	parameters: Schema,
	begin: string,
	run: (args: Args, signal: AbortSignal) => Result | Promise<Result>,
): Tool {
	return {
		name,
		description,
		parameters: { ...parameters },
		begins(args): Said {
			if (begin === "finding" && typeof args?.query === "string")
				return { key: begin, vars: { query: clip(args.query, 500) } };
			if (begin === "answering" && typeof args?.mark === "number")
				return { key: begin, vars: { no: args.mark } };
			return { key: begin };
		},
		async run(args, signal) {
			goOn(signal);
			const error = invalid(args, parameters, "Arguments");
			return error ? wrong(error) : run(args, signal);
		},
	};
}

interface ReadArgs {
	section?: string;
	from?: string;
	limit?: number;
}
interface Piece {
	id: string;
	kind: string;
	markdown: string;
	cut?: number;
}

function part(blocks: DocBlock[], from: number, to: number, limit: number) {
	const markdown = partsOf(noteBlocks(blocks));
	const result: Piece[] = [];
	let left = limit;
	let size = '{"blocks":[]}'.length;
	for (let i = from; i < to; i++) {
		const { id, type: kind } = blocks[i];
		const text = markdown[i].replace(/\n+$/, "");
		const next = i + 1 < to ? blocks[i + 1].id : undefined;
		const extra = next === undefined ? 0 : JSON.stringify({ next }).length - 1;
		const piece: Piece = { id, kind, markdown: text };
		const room = NOTE_LIMIT - size - extra - Number(result.length > 0);
		let length = 0;
		let boundary = 0;
		for (const char of text) {
			if (length < left) boundary += char.length;
			length++;
		}
		const encoded = length > left ? Infinity : JSON.stringify(piece).length;
		if (encoded > room) {
			if (result.length) return { blocks: result, next: id };
			// A single block can be larger than a page, including after JSON escaping.
			piece.cut = length;
			let lo = 0;
			let hi = boundary;
			while (lo < hi) {
				const mid = Math.ceil((lo + hi) / 2);
				piece.markdown = clip(text, mid);
				if (JSON.stringify(piece).length <= room) lo = mid;
				else hi = mid - 1;
			}
			piece.markdown = clip(text, lo);
			return { blocks: [piece], ...(next !== undefined && { next }) };
		}
		left -= length;
		size += encoded + Number(result.length > 0);
		result.push(piece);
	}
	return { blocks: result };
}

function readNote(
	blocks: DocBlock[],
	{ section, from, limit = NOTE_LIMIT }: ReadArgs,
): Result {
	let start = 0;
	let end = blocks.length;
	if (section !== undefined) {
		const headings = noteOutline(blocks);
		const at = headings.findIndex(({ id }) => id === section);
		if (at < 0) return notFound("There is no heading with this id.");
		start = blocks.findIndex(({ id }) => id === section);
		const following = headings
			.slice(at + 1)
			.find(({ level }) => level <= headings[at].level);
		if (following) end = blocks.findIndex(({ id }) => id === following.id);
	}
	if (from !== undefined) {
		const at = blocks.findIndex(({ id }) => id === from);
		if (at < start || at >= end)
			return notFound(
				"There is no block with this id here. It may have been changed since.",
			);
		start = at;
	}
	const page = part(blocks, start, end, limit);
	return section === undefined &&
		from === undefined &&
		!page.next &&
		!page.blocks.some(({ cut }) => cut !== undefined)
		? done(page, "readAll", undefined, "")
		: done(
				page,
				"read",
				{ count: page.blocks.length },
				page.blocks.map(({ markdown }) => line(markdown)).join("\n"),
			);
}

interface SearchArgs {
	query?: string;
	exact?: boolean;
	has?: string[];
	offset?: number;
	limit?: number;
}

function findNote(
	blocks: DocBlock[],
	{ query = "", exact, has = [], offset = 0, limit = 20 }: SearchArgs,
): Result {
	const wanted = query.trim().toLowerCase();
	const words = wanted ? (exact ? [wanted] : wanted.split(/\s+/)) : [];
	if (!words.length && !has.length)
		return wrong("Say what to search for, in `query` or `has`.");
	const empty = () =>
		done({ blocks: [], places: 0 }, "find", { query, count: 0 });
	if (!has.every((kind) => blocks.some((block) => block.type === kind)))
		return empty();
	const passages = blocks.map((block) => {
		try {
			return String(plainTextOf(block) ?? "");
		} catch (error) {
			if (isLimit(error)) throw error;
			return "";
		}
	});
	const seen = new Set<string>();
	const found: { at: number; count: number; first: number }[] = [];
	for (const [at, text] of passages.entries()) {
		const lower = text.toLowerCase();
		let count = 0;
		let first = Infinity;
		for (const word of words) {
			const index = lower.indexOf(word);
			if (index < 0) continue;
			seen.add(word);
			count++;
			first = Math.min(first, index);
		}
		if (count || (!words.length && has.includes(blocks[at].type)))
			found.push({ at, count, first });
	}
	if (!words.every((word) => seen.has(word))) return empty();
	found.sort((a, b) => b.count - a.count || a.at - b.at);
	const results = found.slice(offset, offset + limit).map(({ at, first }) => {
		const text = passages[at];
		let start = Number.isFinite(first)
			? Math.min(text.length, Math.max(0, first - 120))
			: 0;
		if (splitsPair(text, start)) start--;
		const snippet = clip(text.slice(start), 300);
		const before = clip(passages[at - 1]?.trim() ?? "", 80);
		const after = clip(passages[at + 1]?.trim() ?? "", 80);
		return {
			id: blocks[at].id,
			kind: blocks[at].type,
			text: `${start ? "…" : ""}${snippet}${start + snippet.length < text.length ? "…" : ""}`,
			...(before && { before }),
			...(after && { after }),
		};
	});
	const next = offset + results.length;
	return done(
		{
			blocks: results,
			places: found.length,
			...(next < found.length && { next }),
		},
		"find",
		{ query, count: found.length },
		results.map(({ text }) => line(text)).join("\n"),
	);
}

interface Info {
	why?: string;
	together?: string;
}
interface WriteArgs {
	why: string;
	mark?: number | number[];
}
type Replacement = Info & { old: string; new: string; all?: boolean };
type Update = Info &
	(
		| { do: "set"; block: string; markdown: string }
		| { do: "insert"; after: string; markdown: string }
		| { do: "move"; after: string; blocks: string[] }
		| { do: "delete"; blocks: string[] }
	);
interface Version {
	name: string;
	markdown: string;
	why?: string;
}
interface MarkArgs {
	quote: string;
	note: string;
	block?: string;
}

function updates(edits: Update[]): Edit[] | string {
	const result: Edit[] = [];
	for (const [i, each] of edits.entries()) {
		const keys = updateKeys[each.do];
		const fields: readonly string[] = ["do", "why", "together", ...keys];
		for (const key of keys)
			if (!Object.getOwnPropertyDescriptor(each, key))
				return `Edit ${i + 1}: \`${key}\` is missing for \`${each.do}\`.`;
		for (const key of Object.keys(each))
			if (!fields.includes(key))
				return `Edit ${i + 1}: \`${key}\` is not a parameter for \`${each.do}\`.`;
		if ("blocks" in each && new Set(each.blocks).size !== each.blocks.length)
			return `Edit ${i + 1}: Give each block id only once.`;
		switch (each.do) {
			case "set":
				result.push({
					do: each.do,
					block: each.block,
					markdown: each.markdown,
				});
				break;
			case "insert":
				result.push({
					do: each.do,
					after: each.after === "start" ? null : each.after,
					markdown: each.markdown,
				});
				break;
			case "move":
				result.push({
					do: each.do,
					after: each.after === "start" ? null : each.after,
					move: each.blocks,
				});
				break;
			case "delete":
				result.push({ do: each.do, delete: each.blocks });
				break;
		}
	}
	return result;
}

function* sources(value: unknown): Generator<string> {
	if (Array.isArray(value)) {
		for (const item of value) yield* sources(item);
	} else if (value && typeof value === "object") {
		for (const [key, item] of Object.entries(value)) {
			if (key === "src" && typeof item === "string" && item.trim()) yield item;
			else yield* sources(item);
		}
	}
}

function draftOf(blocks: DocBlock[], edits: Edit[]) {
	const prepared = noteBlocks(blocks);
	let edited: Edited;
	try {
		edited = edit(prepared, edits);
	} catch (error) {
		if (error instanceof URIError)
			return {
				error: wrong(
					"A file reference is malformed. Use the reference from read_note.",
				),
			};
		throw error;
	}
	if ("wrong" in edited && edited.wrong !== undefined) {
		const text = edited.wrong;
		return {
			error:
				/^(?:Edit \d+: )?(?:There is no block |This is not in the document )/.test(
					text,
				)
					? notFound(text)
					: wrong(text),
		};
	}
	const known = new Map<string, string>();
	const existing = new Set<string>();
	for (const [i, block] of blocks.entries()) {
		if (prepared[i] !== block)
			known.set(prepared[i].props.src as string, block.props.src as string);
		if (block.type !== "code")
			for (const src of sources(block.props)) existing.add(src);
	}
	const next: DocBlock[] = [];
	for (const item of edited.blocks) {
		if (typeof item === "number") {
			next.push(blocks[item]);
			continue;
		}
		let block = item as DocBlock;
		if (block.type !== "code") {
			const ref = block.props.src;
			if (typeof ref === "string" && known.has(ref))
				block = { ...block, props: { ...block.props, src: known.get(ref) } };
			for (const src of sources(block.props)) {
				if (existing.has(src) || /^data:/i.test(src)) continue;
				return {
					error: wrong(
						src.startsWith(FILE)
							? "There is no such file in this note. Use the reference from read_note."
							: "Pictures and files from the web cannot be added. Use a file already in the note.",
					),
				};
			}
		}
		next.push(block);
	}
	return {
		next,
		touched: edited.touched,
		moved: edited.moved,
		changes: makeChanges(blocks, next, new Set(edited.moved)),
	};
}

function neighbors(blocks: DocBlock[], changes: ReviewChange[]) {
	const inserted = new Set(
		changes.filter(({ before }) => !before).map(blockIdOf),
	);
	const beside = new Map<string, string[]>();
	let left: string | undefined;
	for (let i = 0; i < blocks.length; ) {
		if (!inserted.has(blocks[i].id)) {
			left = blocks[i++].id;
			continue;
		}
		let end = i + 1;
		while (end < blocks.length && inserted.has(blocks[end].id)) end++;
		const right = blocks[end]?.id;
		const around = [left, right].filter((id): id is string => id !== undefined);
		while (i < end) beside.set(blocks[i++].id, around);
	}
	return beside;
}

function* placesOf(block: DocBlock, quote: string): Generator<Place> {
	const grid = gridOf(block);
	if (grid) {
		for (const [row, cells] of grid.entries()) {
			for (const [col, cell] of cells.entries()) {
				for (
					let at = cell.indexOf(quote);
					at >= 0;
					at = cell.indexOf(quote, at + 1)
				)
					yield {
						kind: "cells",
						block: block.id,
						from: [row, col],
						to: [row, col],
					};
			}
		}
		return;
	}
	const text = hasText(block) ? textOf(block) : blockQuote(block);
	for (
		let from = text.indexOf(quote);
		from >= 0;
		from = text.indexOf(quote, from + 1)
	) {
		const to = from + quote.length;
		if (splitsPair(text, from) || splitsPair(text, to)) continue;
		yield hasText(block)
			? { kind: "text", block: block.id, from, to }
			: { kind: "block", block: block.id };
	}
}

function markPlaces(
	blocks: DocBlock[],
	{ quote, block }: MarkArgs,
): Place | Result {
	const candidates =
		block === undefined ? blocks : blocks.filter(({ id }) => id === block);
	if (block !== undefined && !candidates.length)
		return notFound("There is no block with this id here.");
	if (!quote)
		return block === undefined
			? wrong("Give a quote, or a block id to mark that whole block.")
			: { kind: "block", block };
	let place: Place | undefined;
	for (const candidate of candidates) {
		for (const found of placesOf(candidate, quote)) {
			if (place)
				return wrong(
					block === undefined
						? "That quote is there more than once. Give its `block` id, or more of the words around it."
						: "That quote is there more than once in this block. Give more of the words around it.",
				);
			place = found;
		}
	}
	return place ?? notFound("That quote is not in the note as it is now.");
}

/** For people: how a step begins, in one line. */
const line = (text: string) => {
	const first = text.trim().split("\n", 1)[0];
	return first.length > 80 ? `${clip(first, 80)}…` : first;
};

function shown(changes: ReviewChange[]): string {
	const said = (block?: DocBlock) => (block ? line(plainOf(block)) : "");
	return changes
		.map(({ before, after, option }) => {
			const words = [said(before), said(after)].filter(Boolean);
			return option
				? `${option}: ${said(after)}`
				: [...new Set(words)].join(" → ") || "—";
		})
		.join("\n");
}

function plainOf(block: DocBlock): string {
	try {
		return String(plainTextOf(block) ?? "");
	} catch {
		return "";
	}
}

function brief(changes: ReviewChange[]) {
	return changes.map((change) => ({
		block: blockIdOf(change),
		kind: kindOf(change),
		...(change.option && { option: change.option }),
	}));
}

function markFailure(no: number) {
	return wrong(`There is no mark ${no}. Use the number of an existing mark.`);
}

export function makeTools(desk: Desk): Tool[] {
	const guards = new Map<
		string,
		{ original: DocBlock; last: DocBlock; scope: Scope }
	>();
	let guardPlaces = "";

	function aboutOf({ why, mark }: WriteArgs): Proposal | Result {
		const marks: string[] = [];
		for (const no of new Set(typeof mark === "number" ? [mark] : mark)) {
			const found = desk.marks().find((mark) => mark.no === no);
			if (!found) return markFailure(no);
			marks.push(found.id);
		}
		return {
			why,
			marks,
			moved: [],
			reasons: Object.create(null),
			together: Object.create(null),
		};
	}

	function outside(
		reason: string,
		places: Desk["places"],
		block: string,
	): Result {
		const marks =
			places === "all"
				? []
				: desk
						.marks()
						.filter(({ parts }) =>
							parts.some(
								(part) =>
									!part.lost &&
									places.some(
										(place) =>
											place.block === part.block &&
											place.kind === part.kind &&
											(place.kind === "block" ||
												("from" in part &&
													String(part.from) === String(place.from) &&
													String(part.to) === String(place.to))),
									),
							),
						)
						.map(({ no }) => no);
		const hint = reason.startsWith("这里正在")
			? "请在回答里说明跳过了这一块。"
			: marks.length
				? `只能改标记 ${marks.join("、")} 的地方，别处要改请在回答里说或用 ask_user 询问。`
				: "别处要改请在回答里说或用 ask_user 询问。";
		return wrong(`[${block}] ${reason} ${hint}`, "outside");
	}

	function checkDraft(
		blocks: DocBlock[],
		next: DocBlock[],
		changes: ReviewChange[],
		remember: boolean,
	): Result | undefined {
		const places = desk.places;
		const key = JSON.stringify(places);
		if (guardPlaces !== key) {
			guards.clear();
			guardPlaces = key;
		}
		const scope = allowed(places, blocks);
		const held = desk.held();
		const beside = changes.some(({ before }) => !before)
			? neighbors(next, changes)
			: undefined;
		for (const change of changes) {
			const id = blockIdOf(change);
			const before = change.before as DocBlock | undefined;
			const after = change.after as DocBlock | undefined;
			const reason =
				check({ before, after, beside: beside?.get(id) }, scope, held) ??
				(change.moved ? check({ before }, scope, held) : null);
			if (reason) return outside(reason, places, id);
			// Shortening a sentence must not give the next edit access to its neighbor.
			const guard = guards.get(id);
			if (
				guard &&
				before &&
				(guard.last === before || !makeChanges([guard.last], [before]).length)
			) {
				const reason = check(
					{ before: guard.original, after },
					guard.scope,
					held,
				);
				if (reason) return outside(reason, places, id);
			}
		}
		if (remember && scope !== "all") {
			for (const { before, after } of changes) {
				if (!before || !after) continue;
				const area = scope.get(before.id);
				if (!area || area === "all") continue;
				const prior = guards.get(before.id);
				const same =
					prior &&
					(prior.last === before ||
						!makeChanges([prior.last], [before]).length);
				guards.set(before.id, {
					original: same ? prior.original : (before as DocBlock),
					last: after as DocBlock,
					scope: same ? prior.scope : new Map([[before.id, area]]),
				});
			}
		}
	}

	function propose(
		args: WriteArgs,
		edits: Edit[],
		info: Info[],
		signal: AbortSignal,
	): Result {
		const about = aboutOf(args);
		if ("text" in about) return about;
		const blocks = desk.blocks();
		const draft = draftOf(blocks, edits);
		if (draft.error) return draft.error;
		const { next, changes, touched, moved } = draft;
		if (!changes.length) return wrong("This changes nothing.");
		goOn(signal);
		const error = checkDraft(blocks, next, changes, true);
		if (error) return error;
		about.moved = moved;
		for (const change of changes) {
			const id = blockIdOf(change);
			const edit = info[touched[id]];
			// The entry also tells later proposals which block's reason to replace.
			about.reasons[id] = edit?.why ?? about.why;
			if (edit?.together) about.together[id] = edit.together;
		}
		desk.propose(next, about);
		return done(
			{ changes: brief(changes) },
			"tried",
			{ count: changes.length },
			shown(changes),
		);
	}

	return [
		tool(
			"read_note",
			"What the note says, as Markdown, block by block, with the id of each block. A long one comes in parts: `next` is the block to go on `from`. For one part under a heading give its id as `section`. `![…](yueditor:file/…)` stands for a picture or a file already in the note.",
			object({
				section: string(
					128,
					"The id of a heading: only that heading and what is under it.",
				),
				from: string(128, "The id of the block to begin with."),
				limit: {
					...integer(500, NOTE_LIMIT, NOTE_LIMIT),
					description: "Characters, about.",
				},
			}),
			"reading",
			(args) => readNote(desk.blocks(), args),
		),
		tool(
			"find_in_note",
			"Finds words in the note: all words have to be in it, in any order and case; with `exact`, the whole phrase. Shows the blocks where they are, with their ids, and what is before and after. This is a search for words, not for meaning: try other words when nothing is found.",
			object({
				query: string(500),
				exact: {
					type: "boolean",
					default: false,
					description: "As one phrase.",
				},
				has: {
					...array(string(64), 0, 10),
					description:
						"Only with blocks of all these kinds, such as todo, image, table, code, attachment, board.",
				},
				limit: integer(1, 50, 20),
				offset: integer(0, undefined, 0),
			}),
			"finding",
			(args) => findNote(desk.blocks(), args),
		),
		tool(
			"edit_note",
			"Put other words in the place of some in the note. `old` is Markdown exactly as reading it gives, and has to be there only once; give more of the text around it if it is not. Everything else stays as it is.",
			object(
				{
					edits: array(
						object(
							{
								old: string(MOST, undefined, 1),
								new: string(MOST),
								all: {
									type: "boolean",
									default: false,
									description: "Everywhere it is.",
								},
								...editInfo,
							},
							"old",
							"new",
						),
						1,
						100,
					),
					why,
					mark,
				},
				"edits",
				"why",
			),
			"trying",
			(args, signal) => {
				const input = args as unknown as WriteArgs & { edits: Replacement[] };
				return propose(
					input,
					input.edits.map(({ old, new: next, all }) => ({
						do: "replace",
						old,
						new: next,
						all,
					})),
					input.edits,
					signal,
				);
			},
		),
		tool(
			"update_blocks",
			"Change blocks of the note by their ids: `set` one to other Markdown, `insert` Markdown as new blocks after one, `move` some, or `delete` some. They are done in order, all or none.",
			object(
				{ edits: array(object(updateFields, "do"), 1, 200), why, mark },
				"edits",
				"why",
			),
			"trying",
			(args, signal) => {
				const input = args as unknown as WriteArgs & { edits: Update[] };
				const edits = updates(input.edits);
				return typeof edits === "string"
					? wrong(edits)
					: propose(input, edits, input.edits, signal);
			},
		),
		tool(
			"offer_versions",
			"Offer two or more versions of one block of the note, for the user to choose from: when they ask for some, or when it is a matter of taste. They are shown in the note, in the place of the block; the user looks at each there and takes one, or none. It is always the user who decides about this.",
			object(
				{
					block: string(128, "The id of the block.", 1),
					versions: array(
						object(
							{
								name: string(
									24,
									"What to tell it from the others by, in a word or two, in the language of the user: `shorter`.",
									1,
								),
								markdown: string(MOST, "The whole block, in this version."),
								why: ownWhy,
							},
							"name",
							"markdown",
						),
						2,
						6,
					),
					why,
					mark,
				},
				"block",
				"versions",
				"why",
			),
			"offering",
			(args, signal) => {
				const input = args as unknown as WriteArgs & {
					block: string;
					versions: Version[];
				};
				const about = aboutOf(input);
				if ("text" in about) return about;
				const blocks = desk.blocks();
				const options: ReviewChange[] = [];
				const names = new Set<string>();
				for (const version of input.versions) {
					const name = version.name.trim();
					if (!name || names.has(name))
						return wrong("Every version needs a name of its own.");
					names.add(name);
					const draft = draftOf(blocks, [
						{ do: "set", block: input.block, markdown: version.markdown },
					]);
					if (draft.error) return draft.error;
					if (!draft.changes.length)
						return wrong(
							`The version “${name}” says the same as is there already.`,
						);
					const [change] = draft.changes;
					if (draft.changes.length !== 1 || !change.before || !change.after)
						return wrong(
							`The version “${name}” is more than one block. Offer versions of one block at a time.`,
						);
					const error = checkDraft(blocks, draft.next, draft.changes, false);
					if (error) return error;
					const key = JSON.stringify([input.block, name]);
					options.push({
						...change,
						id: `version ${key}`,
						group: `version ${key}`,
						option: name,
						why: version.why ?? about.why,
					});
				}
				goOn(signal);
				about.versions = options;
				desk.propose(blocks, about);
				return done(
					{ changes: brief(options) },
					"versions",
					{ count: options.length },
					shown(options),
				);
			},
		),
		tool(
			"mark",
			"Mark places in the note and say why. Use a quote that is there only once, or give its block id. An empty quote with a block id marks the whole block.",
			object(
				{
					marks: array(
						object(
							{ quote: string(), note: string(), block: id },
							"quote",
							"note",
						),
						1,
						20,
					),
				},
				"marks",
			),
			"marking",
			(args, signal) => {
				const blocks = desk.blocks();
				const picks: { place: Place; note: string }[] = [];
				for (const input of args.marks as MarkArgs[]) {
					const place = markPlaces(blocks, input);
					if ("text" in place) return place;
					picks.push({ place, note: input.note });
				}
				const marks: number[] = [];
				const quotes = (args.marks as MarkArgs[]).map(({ quote, note }) =>
					line(quote || note),
				);
				for (const { place, note } of picks) {
					goOn(signal);
					const made = desk.mark([place], note);
					if (made) marks.push(made.no);
				}
				return marks.length
					? done(
							{ marks },
							"marked",
							{ count: marks.length },
							quotes.join("\n"),
						)
					: wrong("There is nothing to mark.");
			},
		),
		tool(
			"answer_mark",
			"Answer a mark by its number, in the language of the user.",
			object(
				{ mark: number, text: string(undefined, undefined, 1) },
				"mark",
				"text",
			),
			"answering",
			(args) => {
				const no = args.mark as number;
				if (!desk.marks().some((mark) => mark.no === no))
					return markFailure(no);
				return done(
					"Answered the mark.",
					"answered",
					{ no },
					args.text as string,
				);
			},
		),
		tool(
			"ask_user",
			"Ask the user a question and wait for their answer. Give up to four short options when there are choices. To change blocks outside your allowed places, ask with their ids in `blocks`: the user allows it or not.",
			object(
				{
					question: string(undefined, undefined, 1),
					options: array(string(undefined, undefined, 1), 0, 4),
					blocks: array(string(undefined, undefined, 1), 0, 20),
				},
				"question",
			),
			"asking",
			async (args, signal) => {
				const question = args.question as string;
				const there = new Set(desk.blocks().map(({ id }) => id));
				const wanted = ((args.blocks as string[] | undefined) ?? []).filter(
					(id) => there.has(id),
				);
				if (wanted.length && desk.places !== "all") {
					const { answer, allowed } = await desk.askFor(question, wanted);
					goOn(signal);
					return done(
						{ answer, allowed: allowed ? wanted : [] },
						allowed ? "allowed" : "asked",
						undefined,
						question,
					);
				}
				const answer = await desk.ask(
					question,
					args.options as string[] | undefined,
				);
				goOn(signal);
				return done({ answer }, "asked", undefined, question);
			},
		),
	];
}
