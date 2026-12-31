import {
	floats,
	getSchema,
	loadBlocks,
	newId,
	plainTextOf,
} from "@yumg/yueditor/core";
import {
	amountOf,
	askBlocks,
	type Box,
	blockTools,
	type Cut,
	DOCUMENT_TOOLS,
	type DocumentToolName,
	type Edit,
	type Edited,
	edit,
	FILE,
	isCorner,
	isLimit,
	isNameless,
	type Look,
	type OfferedTool,
	outlined,
	pageTools,
	partsOf,
	passagesOf,
	stickerProps,
	styleFields,
	type TaskRules,
	type ToolSchema,
	taskRules,
	type WordRule,
	Wrong,
	wordsFound,
} from "@yumg/yueditor/edit";
import {
	applyChanges,
	blockIdOf,
	kindOf,
	makeChanges,
	type ReviewChange,
} from "@yumg/yueditor/review";
import { blockQuote, gridOf, quoteOf, samePlaces } from "../places";
import { foundPlaces } from "../state";
import { hasText, splitsPair, textOf } from "../text";
import type { DocBlock, Mark, Place } from "../types";
import { clip, NOTE_LIMIT, noteBlocks, noteOutline } from "./context";
import { fileBlock, filesOf, getFile, listFiles, UNSEEN } from "./files";
import type {
	Asked,
	Desk,
	Picture,
	Proposal,
	Said,
	Tool,
	Versions,
} from "./host";
import {
	beside,
	drawOn,
	type Fitted,
	type NearArgs,
	nearFields,
	pageMap,
	whatBecame,
	withMarks,
} from "./page";
import { SHAPES, type Shape } from "./pictures";
import { allowed, check, type Scope } from "./scope";
import { findStickers, lookAt, type Sticker, type Stickers } from "./stickers";

type Args = Record<string, unknown>;
interface Result {
	text: string;
	said: Said;
	wrong?: boolean;
	pictures?: Picture[];
}
type Schema = Partial<Omit<ToolSchema, "properties" | "items">> & {
	properties?: Record<string, Schema>;
	items?: Schema;
	anyOf?: Schema[];
};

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
/** What stands for the note as it is, where the id of a version belongs. */
const NOW = /^(current|latest|newest|now|head|none|null)$/i;
const mark = {
	anyOf: [number, array(number, 1)],
	description: "The number or numbers of the marks this is for.",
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
		case "number":
			if (typeof value !== "number" || !Number.isFinite(value))
				return `${path} must be a number.`;
			if (schema.type === "integer" && !Number.isSafeInteger(value))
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

/** Blocks that only what draws them can check, and it is not there yet. */
class Unseen extends Error {
	constructor(readonly blocks: DocBlock[]) {
		super("Not loaded yet");
	}
}
/** What would not load the first time is not waited for again. */
const asked = new WeakSet<Promise<unknown>>();
function seen(blocks: DocBlock[]) {
	const waiting = blocks.filter((block) => {
		const loading = getSchema(block.type)?.load?.(block);
		if (!loading || asked.has(loading)) return false;
		asked.add(loading);
		return true;
	});
	if (waiting.length) throw new Unseen(waiting);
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
			if (error) return wrong(error);
			try {
				return await run(args, signal);
			} catch (error) {
				if (!(error instanceof Unseen)) throw error;
				await loadBlocks(error.blocks);
				goOn(signal);
				return run(args, signal);
			}
		},
	};
}

/** The document is this one, and there is no other. */
const inHere = (text: string) =>
	text
		.replaceAll("{rev}", "")
		.replaceAll("a {document}", "the note")
		.replaceAll("{document}", "note");
function here(schema: Schema): Schema {
	const { description, properties, items } = schema;
	return {
		...schema,
		...(description && { description: inHere(description) }),
		...(items && { items: here(items) }),
		...(properties && { properties: fieldsHere(properties) }),
	};
}
const fieldsHere = (fields: Record<string, Schema>) =>
	Object.fromEntries(
		Object.entries(fields).map(([name, field]) => [name, here(field)]),
	);

/**
 * One that agents outside have as well, with the same name, words and
 * arguments: they are said once, in the editor. `and` is what is only true
 * here; `more` are arguments that only it has here.
 */
function common(
	name: DocumentToolName,
	begin: string,
	run: Parameters<typeof tool>[4],
	{
		and,
		more,
		each = {},
	}: {
		and?: string;
		more?: Record<string, Schema>;
		/** More of the items of an argument that is a list. */
		each?: Record<string, Record<string, Schema>>;
	} = {},
): Tool {
	const { about, required, ...said } = DOCUMENT_TOOLS[name];
	const fields: Record<string, Schema> = { ...said.fields };
	for (const [list, added] of Object.entries(each)) {
		const { items } = fields[list];
		fields[list] = {
			...fields[list],
			items: { ...items, properties: { ...items?.properties, ...added } },
		};
	}
	return tool(
		name.replace("{document}", "note"),
		[inHere(about), and].filter(Boolean).join(" "),
		object({ ...fieldsHere(fields), ...more }, ...required),
		begin,
		run,
	);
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

/** Where a heading and what is under it begins and ends. */
function sectionOf(
	blocks: DocBlock[],
	section: string,
): [from: number, to: number] | null {
	const headings = noteOutline(blocks);
	const at = headings.findIndex(({ id }) => id === section);
	if (at < 0) return null;
	const following = headings
		.slice(at + 1)
		.find(({ level }) => level <= headings[at].level);
	const placeOf = (heading: string) =>
		blocks.findIndex(({ id }) => id === heading);
	return [placeOf(section), following ? placeOf(following.id) : blocks.length];
}

function countNote(
	blocks: DocBlock[],
	args: { section?: string; phrases?: string[]; whole_words?: boolean },
): Result {
	const { section, phrases = [], whole_words: whole } = args;
	const place = section === undefined ? [] : sectionOf(blocks, section);
	if (!place) return notFound("There is no heading with this id.");
	const amount = amountOf(passagesOf(blocks.slice(...place)), phrases, whole);
	const { found, todos, ...counted } = amount;
	const times = phrases.map((phrase, i) => ({ phrase, times: found[i] }));
	return done(
		{
			...counted,
			...(todos.done + todos.open && { todos }),
			...(phrases.length && { found: times }),
		},
		"counted",
		{ count: amount.words },
		times.map(({ phrase, times }) => `${phrase}: ${times}`).join("\n"),
	);
}

function readNote(
	blocks: DocBlock[],
	{ section, from, limit = NOTE_LIMIT }: ReadArgs,
): Result {
	let [start, end] = [0, blocks.length];
	if (section !== undefined) {
		const found = sectionOf(blocks, section);
		if (!found) return notFound("There is no heading with this id.");
		[start, end] = found;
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
type Formatting = Info & Look & NearArgs & { blocks: string[] };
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

/** `linked`: an address that did not come from the model. */
function draftOf(blocks: DocBlock[], edits: Edit[], linked?: string) {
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
			error: /^(?:Edit \d+: )?(?:There is no block |This is not there )/.test(
				text,
			)
				? notFound(text)
				: wrong(text),
		};
	}
	seen(
		edited.blocks.filter((item): item is DocBlock => typeof item !== "number"),
	);
	const known = new Map<string, string>();
	const existing = new Set<string>(linked === undefined ? [] : [linked]);
	for (const [i, block] of blocks.entries()) {
		if (prepared[i] !== block)
			known.set(prepared[i].props.src as string, block.props.src as string);
		for (const src of filesOf(block)) existing.add(src);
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
			for (const src of filesOf(block)) {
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
	{ quote, block }: Omit<MarkArgs, "note">,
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
		.slice(0, 200)
		.map(({ before, after, option }) => {
			const words = [said(before), said(after)].filter(Boolean);
			return option
				? `${option}: ${said(after)}`
				: [...new Set(words)].join(" → ") || "—";
		})
		.join("\n");
}

/** "3 the words: what was said about them", for people. */
const named = ({ no, parts, note }: Mark) =>
	[`${no} ${line(quoteOf(parts))}`, note && line(note)]
		.filter(Boolean)
		.join(": ");

/** A change in a list, for the model. */
function told({ change, state }: Asked) {
	const { before, after, option, why } = change;
	const said = (block?: ReviewChange["before"]) =>
		inShort(
			block
				? (partsOf(noteBlocks([block as DocBlock]))[0] ?? "").trimEnd()
				: "",
			2000,
		);
	return {
		block: blockIdOf(change),
		kind: kindOf(change),
		state,
		...(option !== undefined && { option }),
		...(before && { before: said(before) }),
		...(after && { after: said(after) }),
		...(why && { why }),
	};
}

function plainOf(block: DocBlock): string {
	try {
		return String(plainTextOf(block) ?? "");
	} catch {
		return "";
	}
}

/** What is different between two versions at one block, for the model. */
function differs(change: ReviewChange) {
	const { before, after, moved } = change;
	const said = (block?: ReviewChange["before"]) =>
		block && (partsOf(noteBlocks([block as DocBlock]))[0] ?? "").trimEnd();
	const [was, is] = [said(before), said(after)];
	const block = blockIdOf(change);
	if (was === undefined) return { id: block, kind: "added", after: is };
	if (is === undefined) return { id: block, kind: "removed", before: was };
	const same =
		before?.type === after?.type &&
		JSON.stringify([before?.content, before?.props]) ===
			JSON.stringify([after?.content, after?.props]);
	return moved && same
		? { id: block, kind: "moved", markdown: is }
		: {
				id: block,
				kind: "changed",
				...(moved && { moved }),
				before: was,
				after: is,
			};
}

/** An argument that has no meaning here. */
function forget(parameters: Record<string, unknown>, name: string) {
	const { properties } = parameters as Schema;
	if (properties) delete properties[name];
}

/** A rule that makes no sense is something the model can put right. */
function wrongRule<T>(run: () => T): T | Result {
	try {
		return run();
	} catch (error) {
		if (error instanceof Wrong) return wrong(error.message);
		throw error;
	}
}

/** So many changes are named; of a rule for the whole text there may be thousands. */
const NAMED = 60;

function brief(changes: ReviewChange[]) {
	return {
		changes: changes.slice(0, NAMED).map((change) => ({
			block: blockIdOf(change),
			kind: kindOf(change),
			...(change.option && { option: change.option }),
		})),
		...(changes.length > NAMED && { more: changes.length - NAMED }),
	};
}

function markFailure(no: number) {
	return wrong(
		`There is no mark ${no}. \`list_marks\` has those that are there.`,
	);
}

/** One sentence is one place, whether its full stop was marked as well or not. */
function core(blocks: DocBlock[], place: Place): Place {
	if (place.kind === "cells") return place;
	const block = blocks.find(({ id }) => id === place.block);
	if (!block || !hasText(block)) return place;
	const text = textOf(block);
	let [from, to] =
		place.kind === "text" ? [place.from, place.to] : [0, text.length];
	const isWord = (at: number) =>
		/[\p{L}\p{N}\p{S}\ud800-\udfff]/u.test(text[at]);
	while (from < to && !isWord(from)) from++;
	while (to > from && !isWord(to - 1)) to--;
	return to > from ? { kind: "text", block: place.block, from, to } : place;
}

/** What is told of a mark or a change in a list, cut short. */
const inShort = (text: string, most: number) =>
	text.length > most ? `${clip(text, most)}…` : text;

/** As many as fit in one answer, and the first that does not. */
function fitting<T>(items: T[]): { items: T[]; next?: T } {
	let size = 0;
	for (const [i, item] of items.entries()) {
		size += JSON.stringify(item).length + 1;
		if (i && size > NOTE_LIMIT) return { items: items.slice(0, i), next: item };
	}
	return { items };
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
				check(
					{ before, after, beside: beside?.get(id), floats: floats(after) },
					scope,
					held,
				) ?? (change.moved ? check({ before }, scope, held) : null);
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
		linked?: string,
	): Result {
		const about = aboutOf(args);
		if ("text" in about) return about;
		const blocks = desk.blocks();
		const draft = draftOf(blocks, edits, linked);
		if (draft.error) return draft.error;
		goOn(signal);
		return proposed(about, blocks, draft, info);
	}

	/** To what the document would be, however it was found. */
	function proposed(
		about: Proposal,
		blocks: DocBlock[],
		draft: {
			next: DocBlock[];
			changes: ReviewChange[];
			touched: Record<string, number>;
			moved: string[];
		},
		info: Info[] = [],
	): Result {
		const { next, changes, touched, moved } = draft;
		if (!changes.length) return wrong("This changes nothing.");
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
			brief(changes),
			"tried",
			{ count: changes.length },
			shown(changes),
		);
	}

	/** The marks with these numbers, if nobody else has to do with them now. */
	function marksToChange(numbers: number[]): Mark[] | Result {
		const found: Mark[] = [];
		for (const no of new Set(numbers)) {
			const mark = desk.marks().find((each) => each.no === no);
			if (!mark) return markFailure(no);
			const taken = desk.taken(mark);
			if (taken)
				return wrong(
					taken === "work"
						? `Mark ${no} is being worked on at the moment. Leave it.`
						: `The user is writing at mark ${no}. Leave it.`,
				);
			found.push(mark);
		}
		return found;
	}

	/** Marks are in the note as it is, without what is only proposed. */
	function placeFor(input: Omit<MarkArgs, "note">): Place | Result {
		const place = markPlaces(desk.document(), input);
		if ("text" in place && !("text" in markPlaces(desk.blocks(), input)))
			return wrong(
				"This is only proposed so far. It can be marked once the user has accepted it.",
			);
		return place;
	}

	function markThere(place: Place, except?: Mark): Mark | undefined {
		const blocks = desk.document();
		const at = [core(blocks, place)];
		return desk.marks().find(
			(mark) =>
				mark !== except &&
				samePlaces(
					foundPlaces(mark).map((each) => core(blocks, each)),
					at,
				),
		);
	}
	const isThere = ({ no }: Mark) =>
		wrong(
			`Mark ${no} is at this place already, and a second one would not be seen. Change what it says with \`update_mark\`, answer it with \`answer_mark\`, or offer other words for this place with \`offer_versions\`.`,
		);

	const { versions } = desk;

	/** The document as it is now, or as it was. */
	async function blocksAt(
		version: unknown,
		signal: AbortSignal,
	): Promise<DocBlock[] | Result> {
		// Models fill it in for what is there now, too.
		if (!versions || !version || NOW.test(String(version)))
			return desk.blocks();
		const blocks = await versions.blocks(version as string);
		goOn(signal);
		return (
			blocks ??
			wrong(
				"There is no version with this id. `list_versions` has those that are there.",
			)
		);
	}

	const all = [
		common("read_{document}", "reading", async (args, signal) => {
			const blocks = await blocksAt(args.version, signal);
			return Array.isArray(blocks) ? readNote(blocks, args) : blocks;
		}),
		common("search_{document}", "finding", (args) =>
			findNote(desk.blocks(), args),
		),
		common("count_{document}", "counting", (args) =>
			countNote(desk.blocks(), args),
		),
		common(
			"edit_{document}",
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
			{ more: { mark } },
		),
		common(
			"replace_words",
			"trying",
			(args, signal) => {
				const { why, mark, preview, ...rule } = args as unknown as WriteArgs &
					WordRule & { preview?: boolean };
				if (!preview)
					return propose({ why, mark }, [{ do: "words", rule }], [], signal);
				const looked = wrongRule(() => wordsFound(desk.blocks(), rule));
				if (!("places" in looked)) return looked;
				const { times, ...found } = looked;
				return done(
					{
						...found,
						words: rule.words.map(({ from }, i) => ({ from, times: times[i] })),
					},
					"find",
					{
						query: rule.words.map(({ from }) => from).join(" · "),
						count: found.places,
					},
					found.examples.map(({ text }) => line(text)).join("\n"),
				);
			},
			{ more: { mark } },
		),
		common(
			"update_blocks",
			"trying",
			(args, signal) => {
				const input = args as unknown as WriteArgs & { edits: Update[] };
				const edits = updates(input.edits);
				return typeof edits === "string"
					? wrong(edits)
					: propose(input, edits, input.edits, signal);
			},
			{ more: { mark } },
		),
		common(
			"format_blocks",
			"trying",
			async (args, signal) => {
				const input = args as unknown as WriteArgs & { edits: Formatting[] };
				const edits: Edit[] = [];
				const info: Info[] = [];
				/** Stickers, of which is told how they stand now. */
				const placed: string[] = [];
				const also: Box[] = [];
				const fits: Fitted[] = [];
				for (const each of input.edits) {
					const { blocks, why, together, near, side, ...as } = each;
					const ids = [...new Set(blocks)];
					const add = (...more: Edit[]) => {
						edits.push(...more);
						for (const _ of more) info.push({ why, together });
					};
					const stickers = desk
						.blocks()
						.filter(({ id, type }) => type === "sticker" && ids.includes(id));
					if (desk.measure && !near && (as.x ?? as.y) !== undefined)
						placed.push(...stickers.map(({ id }) => id));
					if (!near && !side) {
						add({ do: "look", look: ids, as });
						continue;
					}
					if (stickers.length < ids.length)
						return wrong(
							near
								? "Only stickers can be put `near` something: the rest of the note has its order."
								: "`side` is for stickers. Text, a picture or a table has `align`.",
						);
					for (const { id, props } of stickers) {
						const { width, ratio, place } = stickerProps(props);
						if (!near && !isCorner(side) && (as.place ?? place) !== "free") {
							// On a line of its own there are only these three.
							if (side !== "left" && side !== "right" && side !== "center")
								return wrong(
									"This sticker is on a line of its own: its `side` is `left`, `center` or `right`. Anywhere else say what it is `near`.",
								);
							add({ do: "look", look: [id], as: { ...as, align: side } });
							continue;
						}
						const now = width * 100;
						const at = await beside(desk, near, {
							size: { w: as.width ?? now, ratio },
							// As for a new one: beside the words counts for more than the size.
							...(near &&
								as.width === undefined && {
									smaller: [0.75, 0.55, 0.4].map((by) => Math.max(8, now * by)),
								}),
							side,
							self: id,
							also,
							given: as,
						});
						goOn(signal);
						if (typeof at === "string") return wrong(at);
						also.push(at.box);
						fits.push(at.fitted);
						placed.push(id);
						add({ do: "look", look: [id], as: { ...as, ...at.look } });
						if (at.after !== undefined)
							add({ do: "move", move: [id], after: at.after });
					}
				}
				const put = propose(input, edits, info, signal);
				return whatBecame(desk, put, placed, signal, { fits });
			},
			{
				more: { mark },
				each: { edits: { ...styleFields(), ...(desk.measure && nearFields) } },
			},
		),
		common(
			"offer_versions",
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
					brief(options),
					"versions",
					{ count: options.length },
					shown(options),
				);
			},
			{ more: { mark } },
		),
		tool(
			"list_changes",
			"What was proposed for the note and still waits for the user, block by block; with `all`, also what they accepted or rejected. Several versions of a block each have their name as `option`.",
			object({
				all: {
					type: "boolean",
					default: false,
					description: "Also what was decided.",
				},
				offset: integer(0, undefined, 0),
			}),
			"looking",
			(args) => {
				const offset = (args.offset as number | undefined) ?? 0;
				const found = desk
					.changes()
					.filter(({ state }) => args.all || state === "waiting");
				const { items, next } = fitting(found.slice(offset).map(told));
				return done(
					{ changes: items, ...(next && { next: offset + items.length }) },
					"changes",
					{ count: found.length },
					shown(found.map(({ change }) => change)),
				);
			},
		),
		tool(
			"withdraw_changes",
			"Take back what was proposed at these blocks and still waits for the user: it is not shown any more, and the note is as it was. For another proposal in its place no withdrawing is needed: propose that. What was accepted is in the note, and is changed like anything else.",
			object(
				{
					blocks: {
						...array(id, 1, 200),
						description: "The ids of the blocks, as in `list_changes`.",
					},
				},
				"blocks",
			),
			"withdrawing",
			(args) => {
				const blocks = [...new Set(args.blocks as string[])];
				const waiting = desk
					.changes()
					.filter(({ state }) => state === "waiting");
				const held = desk.held();
				const { places } = desk;
				for (const block of blocks) {
					const here = waiting.filter(
						({ change }) => blockIdOf(change) === block,
					);
					if (!here.length)
						return wrong(
							`Nothing waits for the user at [${block}]. \`list_changes\` has what does.`,
						);
					if (held.has(block))
						return wrong(
							`[${block}] is being worked on at the moment. Leave it.`,
						);
					if (
						places !== "all" &&
						!here.some(({ own }) => own) &&
						!places.some((place) => place.block === block)
					)
						return wrong(
							`[${block}] is outside of your places. Say in your answer what you would take back there.`,
							"outside",
						);
				}
				const gone = desk.withdraw(blocks);
				return done(
					{ withdrawn: gone },
					"withdrawn",
					{ count: gone.length },
					shown(
						waiting
							.filter(({ change }) => gone.includes(blockIdOf(change)))
							.map(({ change }) => change),
					),
				);
			},
		),
		tool(
			"list_marks",
			"The marks in the note: their numbers, whose they are, what is marked, the note, and what was last answered there. `gone`: the words are not in the note any more.",
			object({
				from: {
					...number,
					description: "The number to go on with, from `next`.",
				},
			}),
			"looking",
			(args) => {
				const from = (args.from as number | undefined) ?? 1;
				const all = desk.marks().filter(({ no }) => no >= from);
				const { items, next } = fitting(
					all.map((mark) => {
						const { no, by, parts, note } = mark;
						const answer = desk.answerAt(mark.id);
						return {
							mark: no,
							by: by === "me" ? "user" : "you",
							blocks: [...new Set(parts.map(({ block }) => block))],
							quote: inShort(quoteOf(parts), 300),
							...(note && { note: inShort(note, 1000) }),
							...(answer && { answer: inShort(answer, 1000) }),
							...(parts.every(({ lost }) => lost) && { gone: true }),
						};
					}),
				);
				return done(
					{ marks: items, ...(next && { next: next.mark }) },
					"marks",
					{ count: all.length },
					all.map(named).join("\n"),
				);
			},
		),
		tool(
			"mark",
			"Mark places in the note that have no mark yet, and say why. Use a quote that is there only once, or give its block id. An empty quote with a block id marks the whole block. The user sees a number there, and the note beside it. It changes no words, and is no place for other versions of them.",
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
				const picks: { place: Place; note: string }[] = [];
				const blocks = desk.document();
				for (const input of args.marks as MarkArgs[]) {
					const place = placeFor(input);
					if ("text" in place) return place;
					const there = markThere(place);
					if (there) return isThere(there);
					const at = [core(blocks, place)];
					if (picks.some((pick) => samePlaces([core(blocks, pick.place)], at)))
						return wrong(
							"The same place is there twice. Say all of it in one note.",
						);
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
			"update_mark",
			"Give a mark another note, or another place: a quote that is there only once, or with its block id. What is left out stays as it is; an empty `note` takes the note away. One of the user only when they ask for it.",
			object(
				{ mark: number, note: string(), quote: string(), block: id },
				"mark",
			),
			"marking",
			(args) => {
				const input = args as unknown as Partial<MarkArgs> & { mark: number };
				const { note, quote, block } = input;
				const found = marksToChange([input.mark]);
				if (!Array.isArray(found)) return found;
				const [mark] = found;
				const moves = quote !== undefined || block !== undefined;
				if (note === undefined && !moves)
					return wrong("Give a `note`, or a `quote` or `block` to move it to.");
				let place: Place | undefined;
				if (moves) {
					if (desk.isBound(mark.id))
						return wrong(
							"This mark says where you may change something: it stays where it is. For other blocks use ask_user.",
						);
					const to = placeFor({ quote: quote ?? "", block });
					if ("text" in to) return to;
					const there = markThere(to, mark);
					if (there) return isThere(there);
					place = to;
				}
				desk.remark(mark.id, {
					...(note !== undefined && { note }),
					...(place && { places: [place] }),
				});
				return done(
					{ mark: mark.no },
					"remarked",
					{ no: mark.no },
					[named(mark), note, quote].filter(Boolean).join("\n→ "),
				);
			},
		),
		tool(
			"remove_marks",
			"Remove marks by their numbers, with their notes. The words stay as they are. One of the user only when they ask for it; they can take it back.",
			object({ marks: array(number, 1, 200) }, "marks"),
			"marking",
			(args) => {
				const found = marksToChange(args.marks as number[]);
				if (!Array.isArray(found)) return found;
				const later = desk.unmark(found.map(({ id }) => id));
				const numbers = (all: Mark[]) => all.map(({ no }) => no);
				const stays = found.filter(({ id }) => later.includes(id));
				return done(
					{
						removed: numbers(found.filter((mark) => !stays.includes(mark))),
						// The run would end with it.
						...(stays.length && { when_you_are_done: numbers(stays) }),
					},
					"unmarked",
					{ count: found.length },
					found.map(named).join("\n"),
				);
			},
		),
		tool(
			"answer_mark",
			"Answer a mark by its number, in the language of the user, in Markdown. It is shown on the card of that mark: do not say it all again. It changes no words and shows no versions of them.",
			object(
				{ mark: number, text: string(undefined, undefined, 1) },
				"mark",
				"text",
			),
			"answering",
			(args) => {
				const no = args.mark as number;
				const mark = desk.marks().find((each) => each.no === no);
				if (!mark) return markFailure(no);
				desk.answer(mark.id, args.text as string);
				return done(
					"The answer is on the card of the mark.",
					"answered",
					{ no },
					args.text as string,
				);
			},
		),
		common(
			"ask_user",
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
					args.choices as string[] | undefined,
					args.many === true,
				);
				goOn(signal);
				return done({ answer }, "asked", undefined, question);
			},
			{
				and: "The run waits for their answer. To change blocks outside your allowed places, ask with their ids in `blocks`: the user allows it or not.",
				more: { blocks: array(string(undefined, undefined, 1), 0, 20) },
			},
		),
	];
	all.push(...fileTools(), ...restTools());
	if (desk.measure) all.push(pageTool());
	if (desk.crop) all.push(cropTool(desk.crop));
	if (desk.stickers) all.push(...stickerTools(desk.stickers));
	if (desk.paint) all.push(pictureTool(desk.paint));
	const rules = taskRules();
	if (rules) all.push(...todoTools(rules));
	const taken = new Set(all.map(({ name }) => name));
	all.push(
		...blockTools().flatMap((it) => (taken.has(it.name) ? [] : [ofBlocks(it)])),
	);
	if (desk.measure)
		all.push(
			...pageTools().flatMap((it) =>
				taken.has(it.tool.name) ? [] : [ofPage(it)],
			),
		);
	if (versions) all.push(...versionTools(versions));
	// Where there are no versions nothing takes one.
	else for (const { parameters } of all) forget(parameters, "version");
	return all;

	function restTools(): Tool[] {
		return [
			common("get_outline", "reading", async (args, signal) => {
				const blocks = await blocksAt(args.version, signal);
				if (!Array.isArray(blocks)) return blocks;
				const { section, from } = args as { section?: string; from?: string };
				const told = outlined(blocks, noteOutline(blocks), { section, from });
				if (!told) return notFound("There is no heading with this id here.");
				const { headings } = told;
				const { words, characters } = amountOf(passagesOf(blocks), []);
				return done(
					{ ...told, blocks: blocks.length, words, characters },
					"outlined",
					{ count: headings.length },
					headings.map(({ text }) => line(text)).join("\n"),
				);
			}),
			common(
				"append_to_{document}",
				"trying",
				(args, signal) => {
					const { section, markdown } = args as {
						section?: string;
						markdown: string;
					};
					return propose(
						args as unknown as WriteArgs,
						[{ do: "append", section, markdown }],
						[],
						signal,
					);
				},
				{ more: { mark } },
			),
			common(
				"replace_{document}",
				"trying",
				(args, signal) =>
					propose(
						args as unknown as WriteArgs,
						[{ do: "write", markdown: args.markdown as string }],
						[],
						signal,
					),
				{ more: { mark } },
			),
		];
	}

	function fileTools(): Tool[] {
		return [
			common("list_files", "looking", async (args, signal) => {
				const blocks = await blocksAt(args.version, signal);
				if (!Array.isArray(blocks)) return blocks;
				const files = listFiles(blocks);
				return done({ files }, "files", { count: files.length });
			}),
			common("get_file", "looking", async (args, signal) => {
				const blocks = await blocksAt(args.version, signal);
				if (!Array.isArray(blocks)) return blocks;
				const block = blocks.find(({ id }) => id === args.block);
				if (!block) return notFound("There is no block with this id.");
				const src = filesOf(block)[(args.index as number | undefined) ?? 0];
				if (src === undefined && !filesOf(block).length)
					return wrong(
						floats(block) || !hasText(block)
							? "There is no file in this block. `read_note` says in words what is in it, and `look_at_page` where it is; what is drawn cannot be looked at as a picture."
							: "There is no file in this block, only text: `read_note` has it.",
					);
				if (src === undefined)
					return wrong(
						"There is no such file in this block. `list_files` has those that are there.",
					);
				const got = await getFile(src, desk.sees, signal);
				goOn(signal);
				if (typeof got === "string") return wrong(got);
				const { about, picture, unseen } = got;
				const { name, alt } = block.props;
				return {
					...done(
						{ block: block.id, ...about },
						unseen ? "unseen" : "filed",
						undefined,
						line(String(name || alt || about.type)),
					),
					...(picture && { pictures: [picture] }),
				};
			}),
			common(
				"add_file",
				"trying",
				(args, signal) => {
					const made = fileBlock(
						newId(),
						args as Parameters<typeof fileBlock>[1],
					);
					if (typeof made === "string") return wrong(made);
					const blocks = desk.blocks();
					const after = args.after
						? (args.after as string)
						: (blocks[blocks.length - 1]?.id ?? "start");
					return propose(
						args as unknown as WriteArgs,
						[
							{
								do: "insert",
								after: after === "start" ? null : after,
								markdown: "",
								blocks: [made],
							},
						],
						[],
						signal,
					);
				},
				{ more: { mark } },
			),
		];
	}

	/** Only here: a server does not know how wide anybody's page is. */
	function pageTool(): Tool {
		return tool(
			"look_at_page",
			"How these blocks and those around them stand on the page, in words: where each is, in percent of the width of the text, also downwards; where there is room beside them; and what lies over the text. Only for when you have to arrange something yourself: to put something beside words, `near` finds the room.",
			object(
				{
					blocks: {
						...array(id, 1, 20),
						description: "The ids of the blocks.",
					},
					phone: {
						type: "boolean",
						default: false,
						description: "As a phone shows it.",
					},
				},
				"blocks",
			),
			"looking",
			async (args, signal) => {
				const { blocks, phone } = args as { blocks: string[]; phone?: boolean };
				const page = await pageMap(desk, blocks, phone);
				goOn(signal);
				return page === null
					? notFound("There is no block with one of these ids.")
					: done(page, "looked");
			},
		);
	}

	function cropTool(crop: NonNullable<Desk["crop"]>): Tool {
		return common(
			"crop_picture",
			"cropping",
			async (args, signal) => {
				const { block: id, why: _, mark: __, ...cut } = args as Cut & Args;
				const block = desk.blocks().find((each) => each.id === id);
				const [src] = block ? filesOf(block) : [];
				if (!block) return notFound("There is no block with this id.");
				if (block.type !== "image" || !src)
					return wrong("This block is not a picture.");
				const made = await crop(src, cut, signal);
				goOn(signal);
				if (typeof made === "string") return wrong(made, "cropFailed");
				const next = `data:${made.mime};base64,${made.base64}`;
				const put = propose(
					args as unknown as WriteArgs,
					[{ do: "picture", picture: block.id, src: next }],
					[],
					signal,
				);
				if (put.wrong) return put;
				const look = desk.sees ? await lookAt(next, signal, 640) : null;
				const note = look
					? "This is what came of it. If it is not what was asked for, take it back (`withdraw_changes`) and cut again: percent are always of the picture as it is then."
					: desk.sees
						? undefined
						: "You cannot see what came of it. Say how much you cut, and ask the user to look.";
				return {
					...put,
					text: JSON.stringify({ ...JSON.parse(put.text), note }),
					said: {
						key: "cropped",
						detail: line(String(block.props.alt || args.why)),
					},
					...(look && { pictures: [look] }),
				};
			},
			{ more: { mark } },
		);
	}

	function stickerTools(stickers: Stickers): Tool[] {
		const nameOf = ({ name }: Sticker) => line(name) || "—";
		const all = [
			common("list_stickers", "looking", async (args, signal) => {
				const there = await stickers.all();
				goOn(signal);
				const { offset = 0, limit = 200 } = args as {
					offset?: number;
					limit?: number;
				};
				const found = findStickers(there, args);
				const shown = found.slice(offset, offset + limit);
				const nameless = found.some(({ name }) => isNameless(name));
				const next = offset + shown.length;
				return done(
					{
						stickers: shown.map(({ id, name, pack }) => ({
							id,
							name,
							pack,
							...(isNameless(name) && { unnamed: true }),
						})),
						total: found.length,
						...(next < found.length && { next }),
						...(!found.length &&
							there.length && {
								note: `None of the ${there.length} has these words. Try others, or look through all of them.`,
							}),
						...(nameless && !desk.sees && { note: UNSEEN }),
					},
					"stickers",
					{ count: found.length },
					shown.map(nameOf).join("\n"),
				);
			}),
			common("look_at_stickers", "looking", async (args, signal) => {
				if (!desk.sees) return wrong(UNSEEN, "unseen");
				const ids = [...new Set(args.stickers as string[])];
				const there = await stickers.all();
				const chosen = ids.flatMap(
					(id) => there.find((each) => each.id === id) ?? [],
				);
				if (chosen.length < ids.length)
					return wrong(
						"There is no such sticker. `list_stickers` has those that are there.",
					);
				const looks = await Promise.all(
					chosen.map((each) => stickers.look(each, signal)),
				);
				goOn(signal);
				const seen = chosen.filter((_, i) => looks[i]);
				const pictures = looks.filter((each) => each !== null);
				if (!pictures.length)
					return wrong("These pictures cannot be read from here.");
				return {
					...done(
						{
							// In the order of the pictures.
							stickers: seen.map(({ id, name }) => ({ id, name })),
							...(seen.length < chosen.length && {
								unreadable: chosen
									.filter((each) => !seen.includes(each))
									.map(({ id }) => id),
							}),
							note: `The pictures are in this order.${stickers.rename && seen.some(({ name }) => isNameless(name)) ? " Now name those without a name, with `name_stickers`." : ""}`,
						},
						"stickersSeen",
						{ count: seen.length },
						seen.map(nameOf).join("\n"),
					),
					pictures,
				};
			}),
			common(
				"add_sticker",
				"trying",
				async (args, signal) => {
					const {
						sticker: id,
						after,
						why,
						mark: _,
						near,
						side,
						...given
					} = args as unknown as Look &
						NearArgs &
						WriteArgs & { sticker: string; after?: string };
					const found = (await stickers.all()).find((each) => each.id === id);
					if (!found)
						return wrong(
							"There is no such sticker. `list_stickers` has those that are there.",
						);
					const copy = await stickers.copy(found, signal);
					goOn(signal);
					if (!copy) return wrong("This sticker cannot be read from here.");
					const blocks = desk.blocks();
					let place = after ?? blocks[blocks.length - 1]?.id ?? "start";
					let look: Look = given;
					const fits: Fitted[] = [];
					if (side && !near && !isCorner(side))
						return wrong(
							"Say what `side` is of in `near`: words, a cell, or `page`.",
						);
					if (near || side) {
						const at = await beside(desk, near, {
							// Beside words there is less room than on a line of its own.
							size: { w: given.width ?? 20, ratio: copy.ratio },
							...(given.width === undefined && { smaller: [15, 11, 8] }),
							side,
							given,
						});
						goOn(signal);
						if (typeof at === "string") return wrong(at);
						if (after !== undefined)
							return wrong("`near` says where it is: leave `after` out.");
						if (at.after !== undefined) place = at.after ?? "start";
						fits.push(at.fitted);
						look = { width: 20, ...given, ...at.look };
					}
					const made = {
						id: newId(),
						type: "sticker",
						props: stickerProps({ name: found.name, ...copy }),
					};
					const put = propose(
						args as unknown as WriteArgs,
						[
							{
								do: "insert",
								after: place === "start" ? null : place,
								markdown: "",
								blocks: [made],
							},
							...(Object.keys(look).length
								? [{ do: "look" as const, look: [made.id], as: look }]
								: []),
						],
						[],
						signal,
						copy.src,
					);
					if (put.wrong) return put;
					const isFree = look.place === "free";
					return {
						...(await whatBecame(desk, put, isFree ? [made.id] : [], signal, {
							fits,
						})),
						said: {
							key: "stickered",
							vars: { name: nameOf(found) },
							detail: why,
						},
					};
				},
				{
					more: { mark, ...(desk.measure && nearFields) },
					...(desk.measure && {
						and: "To put it beside words, say which ones in `near`: where there is room is found for you. You cannot see the page, so `x` and `y` would be a guess.",
					}),
				},
			),
		];
		const { rename } = stickers;
		if (rename)
			all.push(
				common("name_stickers", "naming", async (args, signal) => {
					const there = await stickers.all();
					const named: string[] = [];
					const kept: Args[] = [];
					for (const { sticker: id, name } of args.names as {
						sticker: string;
						name: string;
					}[]) {
						goOn(signal);
						const found = there.find((each) => each.id === id);
						const next = name.replace(/\s+/g, " ").trim();
						if (!found)
							kept.push({ sticker: id, why: "There is none with this id." });
						else if (!isNameless(found.name))
							kept.push({
								sticker: id,
								why: `It has a name already: ${found.name}`,
							});
						else if (isNameless(next))
							kept.push({ sticker: id, why: "This name says nothing either." });
						else {
							await rename(id, next);
							found.name = next;
							named.push(next);
						}
					}
					if (!named.length) return wrong(JSON.stringify({ named: 0, kept }));
					return done(
						{ named: named.length, ...(kept.length && { kept }) },
						"stickersNamed",
						{ count: named.length },
						named.join("\n"),
					);
				}),
			);
		return all;
	}

	/** Not one of the common ones: outside, agents have their own way for it. */
	function pictureTool(paint: NonNullable<Desk["paint"]>): Tool {
		return tool(
			"make_picture",
			"Have a picture made and put it into the note, for the user to accept. `prompt` describes it in full: what is to be seen, the style, the light, the colours, and words in it exactly as they are to be written. To change a picture that is in the note, give its block as `from`: the new one takes its place.",
			object(
				{
					prompt: string(4000, undefined, 1),
					shape: { type: "string", enum: [...SHAPES] },
					alt: string(300, "What is to be seen, in a few words.", 1),
					after: {
						...id,
						description:
							"The block that it comes after; `start` for the beginning. Default: the end.",
					},
					from: id,
					why: string(300, undefined, 1),
					mark,
				},
				"prompt",
				"alt",
				"why",
			),
			"painting",
			async (args, signal) => {
				const about = args as { prompt: string; shape?: Shape; alt: string };
				let from: Picture | undefined;
				if (args.from) {
					const block = desk.blocks().find((each) => each.id === args.from);
					const [src] = block ? filesOf(block) : [];
					if (block?.type !== "image" || !src)
						return notFound("`from` is not a picture in this note.");
					const got = await getFile(src, true, signal);
					goOn(signal);
					if (typeof got === "string") return wrong(got);
					if (!got.picture) return wrong("This picture cannot be changed.");
					from = got.picture;
				}
				const made = await paint(
					{ prompt: about.prompt, shape: about.shape ?? "square", from },
					signal,
				);
				goOn(signal);
				if (typeof made === "string") return wrong(made, "paintFailed");
				const blocks = desk.blocks();
				const linked = "url" in made ? made.url : undefined;
				const src =
					"url" in made ? made.url : `data:${made.mime};base64,${made.base64}`;
				const old = blocks.find((each) => each.id === args.from);
				let put: Result;
				if (old) {
					// In its place, as one change.
					const next = blocks.map((each) =>
						each === old
							? { ...old, props: { ...old.props, src, alt: about.alt } }
							: each,
					);
					const why = aboutOf(args as unknown as WriteArgs);
					if ("text" in why) return why;
					const changes = makeChanges(blocks, next);
					put = proposed(why, blocks, {
						next,
						changes,
						touched: {},
						moved: [],
					});
				} else {
					const last = blocks[blocks.length - 1]?.id ?? "start";
					const after = (args.after as string | undefined) ?? last;
					put = propose(
						args as unknown as WriteArgs,
						[
							{
								do: "insert",
								after: after === "start" ? null : after,
								markdown: "",
								blocks: [
									{
										id: newId(),
										type: "image",
										props: { src, alt: about.alt },
									},
								],
							},
						],
						[],
						signal,
						linked,
					);
				}
				if (put.wrong) return put;
				const said = { key: "painted", detail: about.prompt };
				if (!linked) return { ...put, said };
				const note =
					"The picture is there, but only as a link: the service that made it does not let a web page copy it into the note, and it may be gone from there some day. Tell the user in one short sentence: to keep it, they can download it and put it in themselves. Do not make it again.";
				return {
					...put,
					text: JSON.stringify({ ...JSON.parse(put.text), note }),
					said: { ...said, key: "linked" },
				};
			},
		);
	}

	/** Of all to-dos at once; what is known of their dates is the plugin's. */
	function todoTools(rules: TaskRules): Tool[] {
		const each = (args: Args) => args.todos as Record<string, unknown>[];
		return [
			common("list_todos", "looking", (args) => {
				const {
					view = "all",
					done: finished = false,
					offset = 0,
					limit = 100,
				} = args as {
					view?: string;
					done?: boolean;
					offset?: number;
					limit?: number;
				};
				const today = desk.today();
				const text = desk.blocks().filter((block) => !floats(block));
				const found = rules.list(text, {
					view,
					done: finished,
					today,
				});
				const next = offset + limit;
				return done(
					{
						todos: found.slice(offset, next),
						total: found.length,
						today,
						...(next < found.length && { next }),
					},
					"todos",
					{ count: found.length },
					found.map(({ text }) => line(text)).join("\n"),
				);
			}),
			common(
				"add_todos",
				"trying",
				(args, signal) => {
					const todos = [];
					for (const todo of each(args)) {
						const props = rules.props(todo);
						if (typeof props === "string") return wrong(props);
						todos.push({ text: todo.text as string, props });
					}
					return propose(
						args as unknown as WriteArgs,
						[{ do: "todos", todos }],
						[],
						signal,
					);
				},
				{
					and: "They go after the last one in the note, or at its end.",
					more: { mark },
				},
			),
			common(
				"update_todos",
				"trying",
				(args, signal) => {
					const edits: Edit[] = [];
					for (const todo of each(args)) {
						const props = rules.props(todo);
						if (typeof props === "string") return wrong(props);
						const { todo: id, text } = todo;
						edits.push({
							do: "todo",
							todo: id as string,
							text: text as string | undefined,
							props,
						});
					}
					return propose(args as unknown as WriteArgs, edits, [], signal);
				},
				{ more: { mark } },
			),
			common(
				"delete_todos",
				"trying",
				(args, signal) =>
					propose(
						args as unknown as WriteArgs,
						[{ do: "deleteTodos", todos: args.todos as string[] }],
						[],
						signal,
					),
				{ more: { mark } },
			),
		];
	}

	/** Brought by a plugin of the editor, which knows what it says and checks. */
	function ofBlocks(offered: OfferedTool): Tool {
		const { name, about, fields, required, writes, said } = offered;
		const made = (
			begin: string,
			run: Parameters<typeof tool>[4],
			more?: Record<string, Schema>,
		) =>
			tool(
				name,
				inHere(about),
				object({ ...fieldsHere(fields), ...more }, ...required),
				begin,
				run,
			);
		if (writes) {
			const change = made(
				"trying",
				(args, signal) => {
					const { block, new: another, after, why, mark, ...rest } = args;
					const edit: Edit = {
						do: "tool",
						tool: name,
						block: another ? null : (block as string | undefined),
						after: after as string | undefined,
						args: { ...rest, today: desk.today() },
					};
					const given = { why, mark } as unknown as WriteArgs;
					return propose(given, [edit], [], signal);
				},
				{ mark },
			);
			return { ...change, does: "writes" };
		}
		const read = made("looking", ({ block, ...rest }) => {
			const today = desk.today();
			const asked = { ...rest, today };
			const found = askBlocks(
				desk.blocks(),
				name,
				asked,
				block as string | undefined,
			);
			if ("wrong" in found) return wrong(found.wrong);
			return done({ found: found.told, today }, said ?? "read");
		});
		return { ...read, does: "reads" };
	}

	/** A sticker lies over the text as a drawing does, but is moved another way. */
	function notDrawn(edits: unknown, type: string): string | undefined {
		if (!Array.isArray(edits)) return;
		for (const { item } of edits) {
			const block = desk.blocks().find(({ id }) => id === item);
			if (!block || block.type === type) continue;
			return block.type === "sticker"
				? `[${item}] is a sticker. Move it with \`format_blocks\`: \`side\` alone for that side of the page, \`near\` for beside something, \`width\` for its size.`
				: `[${item}] is a block of the note, and not drawn over it.`;
		}
	}

	/** Brought by a plugin as well: it says what, and where there is room is found here. */
	function ofPage(offered: ReturnType<typeof pageTools>[number]): Tool {
		const { name, about, fields, required = [], said } = offered.tool;
		const { why } = DOCUMENT_TOOLS.update_blocks.fields;
		const marked = withMarks({ type: "object", properties: fields }).properties;
		const made = tool(
			name,
			inHere(about),
			object({ ...fieldsHere({ ...marked, why }), mark }, ...required, "why"),
			"trying",
			async (args, signal) => {
				const { why, mark, ...rest } = args;
				const other = notDrawn(rest.edits, offered.type);
				if (other) return wrong(other);
				const drawn = await drawOn(desk, offered, rest, signal);
				goOn(signal);
				if (typeof drawn === "string") return wrong(drawn);
				const given = { why, mark } as unknown as WriteArgs;
				const put = propose(given, drawn.edits, [], signal);
				if (put.wrong) return put;
				const ids = Object.keys(drawn.parts);
				return {
					...(await whatBecame(desk, put, ids, signal, drawn)),
					...(said && { said: { key: said, detail: String(why) } }),
				};
			},
		);
		return { ...made, does: "writes" };
	}

	function versionTools(versions: Versions): Tool[] {
		return [
			common("list_versions", "looking", async (args, signal) => {
				const { offset = 0, limit = 50 } = args as {
					offset?: number;
					limit?: number;
				};
				const found = await versions.list();
				goOn(signal);
				const next = offset + limit;
				const said = found.slice(offset, next).map((version) => ({
					id: version.id,
					time: new Date(version.createdAt).toISOString(),
					automatic: version.kind === "auto",
					characters: version.characters,
					...(version.name && { name: version.name }),
					...(version.trigger && { trigger: version.trigger }),
					...(version.note && { note: inShort(version.note, 500) }),
				}));
				return done(
					{
						versions: said,
						total: found.length,
						...(next < found.length && { next }),
					},
					"history",
					{ count: found.length },
					said.map(({ name, time }) => name ?? time).join("\n"),
				);
			}),
			common("compare_versions", "looking", async (args, signal) => {
				const before = await blocksAt(args.before, signal);
				if (!Array.isArray(before)) return before;
				const after = await blocksAt(args.after, signal);
				if (!Array.isArray(after)) return after;
				const offset = (args.offset as number | undefined) ?? 0;
				const changes = makeChanges(before, after);
				const { items, next } = fitting(
					changes.slice(offset).map((change) => differs(change)),
				);
				return done(
					{
						changes: items,
						total: changes.length,
						...(next && { next: offset + items.length }),
					},
					"compared",
					{ count: changes.length },
					shown(changes),
				);
			}),
			common(
				"save_version",
				"saving",
				async (args) => {
					const { name, note } = args as { name: string; note?: string };
					const version = await versions.save(name, note);
					return done({ version }, "saved", { name }, name);
				},
				{ and: "What is only proposed is not in it." },
			),
			common(
				"restore_version",
				"trying",
				async (args, signal) => {
					const was = await blocksAt(args.version, signal);
					if (!Array.isArray(was)) return was;
					const about = aboutOf(args as unknown as WriteArgs);
					if ("text" in about) return about;
					const blocks = desk.blocks();
					const only = args.blocks as string[] | undefined;
					const next = only
						? (applyChanges(blocks, makeChanges(blocks, was), (change) =>
								only.includes(blockIdOf(change)),
							) as DocBlock[])
						: was;
					const changes = makeChanges(blocks, next);
					return proposed(about, blocks, {
						next,
						changes,
						touched: {},
						moved: changes.filter(({ moved }) => moved).map(blockIdOf),
					});
				},
				{ more: { mark } },
			),
		];
	}
}
