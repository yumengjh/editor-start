/**
 * What `script.rs` runs: the editor's own functions, for blocks as plain data.
 * Files are addresses in them already, and what comes back goes out as JSON.
 */
import "./globals.js";
import {
	EditorStore,
	getSchema,
	plainTextOf,
	serializeWithMap,
} from "@yumg/yueditor/core";
import { renderToHtml } from "@yumg/yueditor/render-server";
import { makeChanges } from "@yumg/yueditor/review";

/** For plugins: `yueditor.installPlugin({ name, blocks, extend })`. */
export { extendSchema, installPlugin } from "@yumg/yueditor/core";

/** Deeper than anyone nests a list; the core counts up to the number given. */
const MAX_LEVEL = 100;

/** A list item with a level and a start that the core can count with. */
function tidy(block) {
	if (!getSchema(block.type)?.list) return block;
	const { indent, start, ...props } = block.props;
	const level = typeof indent === "number" ? Math.trunc(indent) : 0;
	props.indent = Math.min(MAX_LEVEL, Math.max(0, level));
	if (start !== null && typeof start !== "object") props.start = start;
	return { ...block, props };
}

/** A table that says nothing about its columns, which the core counts on. */
function aligned(block) {
	const { rows, align } = block.props;
	if (block.type !== "table" || Array.isArray(align) || !Array.isArray(rows?.[0]))
		return block;
	return { ...block, props: { ...block.props, align: rows[0].map(() => null) } };
}

/** Out of time, memory or stack: that is not about one block. */
const isLimit = (error) =>
	!(error instanceof Error) ||
	error instanceof RangeError ||
	error.name === "InternalError";

/**
 * A block whose props are not what its type needs, as one of a type the
 * editor does not know: it is written as JSON, under its own name. The name
 * is an object, and so none that is registered.
 */
const foreign = (block) => ({ ...block, type: new String(block.type) });

/** One broken block must not hide the others. */
function forgiving(input, write) {
	const blocks = input.map((block) => aligned(tidy(block)));
	try {
		return write(blocks);
	} catch (error) {
		if (isLimit(error)) throw error;
	}
	return write(
		blocks.map((block) => {
			try {
				write([block]);
				return block;
			} catch (error) {
				if (isLimit(error)) throw error;
				return foreign(block);
			}
		}),
	);
}

const FILE = "yueditor:file/";

/** All files look the same: a name, and where to ask for them. */
function asPicture(block) {
	const { src, alt, name, caption } = block.props;
	if (typeof src !== "string" || !src.startsWith(FILE)) return block;
	const text = [alt, name].find((each) => typeof each === "string") ?? "";
	const props = { src, alt: text };
	if (typeof caption === "string") props.caption = caption;
	return { ...block, type: "image", props };
}
const FILES = new Set(["image", "attachment", "sticker"]);

/**
 * The document in Markdown, cut before each block: lists are numbered and
 * nested as a whole. Joined, the parts are the document.
 */
export function markdown(blocks) {
	const { markdown, ranges } = forgiving(
		blocks.map((block) => (FILES.has(block.type) ? asPicture(block) : block)),
		serializeWithMap,
	);
	const parts = [];
	let line = 0;
	let from = 0;
	let at = 0;
	for (let i = 1; i <= ranges.length; i++) {
		if (i === ranges.length) at = markdown.length;
		else
			for (; line < ranges[i].from; line++) at = markdown.indexOf("\n", at) + 1;
		parts.push(markdown.slice(from, at));
		from = at;
	}
	return parts;
}

export const text = (blocks) =>
	blocks.map((block) => {
		try {
			return String(plainTextOf(block) ?? "");
		} catch (error) {
			if (isLimit(error)) throw error;
			return "";
		}
	});

/** For what the whole document comes to. */
const whole = (write) => (blocks) => forgiving(blocks, write);

export const outline = whole((blocks) => new EditorStore(blocks).getOutline());
export const count = whole((blocks) => new EditorStore(blocks).getStats());
export const html = whole((blocks) => renderToHtml({ blocks }).html);

/** Blocks go back as their place among those that came in. */
export function compare([before, after]) {
	const places = new Map([...before, ...after].map((block, i) => [block, i]));
	return makeChanges(before, after).map((change) => ({
		...change,
		before: places.get(change.before),
		after: places.get(change.after),
	}));
}
