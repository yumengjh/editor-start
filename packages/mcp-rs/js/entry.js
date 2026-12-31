/**
 * What `script.rs` runs: the editor's own functions, for blocks as plain data.
 * Files are addresses in them already, and what comes back goes out as JSON.
 */
import "../../script-rs/js/globals.js";
import { EditorStore, plainTextOf } from "@yumg/yueditor/core";
import { renderToHtml } from "@yumg/yueditor/render-server";
import { amountOf, askBlocks as ask, blockTools as offered, cutOf, edit as doEdits, forgiving, isLimit, isNameless, outlined, partsOf, stickerProps, styleFields as fields, Wrong, wordsFound } from "@yumg/yueditor/edit";
import { applyChanges, makeChanges } from "@yumg/yueditor/review";

/** For plugins: `yueditor.installPlugin({ name, blocks, extend })`. */
export { extendSchema, floats, installPlugin } from "@yumg/yueditor/core";

export const edit = ([blocks, edits]) => doEdits(blocks, edits);

/** The tools that installed blocks bring along, and what those say that read: `told` or `wrong`. */
export const blockTools = () => offered();
/** What installed plugins have for words, as arguments of `format_blocks`. */
export const styleFields = () => fields();
export const askBlocks = ([blocks, tool, args, id]) => ask(blocks, tool, args, id ?? undefined);

export const cut = ([size, wish]) => cutOf(size, wish);
/** Of names, which say nothing. */
export const nameless = (names) => names.map(isNameless);
/** What a sticker is in a document, with every number in its range. */
export const sticker = stickerProps;

/** The document in Markdown, cut before each block. */
export const markdown = (blocks) => partsOf(blocks);
/** For a file: also what nobody can read, such as the points of a drawing. */
export const wholeMarkdown = (blocks) => partsOf(blocks, true);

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
/** As much of that as one can take in: `null` where there is no such heading. */
export const headings = ([blocks, options]) =>
	outlined(blocks, outline(blocks), options);
/** What a rule for words comes to, before anything is changed. */
export function words([blocks, rule]) {
	try {
		return { found: wordsFound(blocks, rule) };
	} catch (error) {
		if (error instanceof Wrong) return { wrong: error.message };
		throw error;
	}
}
export const count = whole((blocks) => new EditorStore(blocks).getStats());
/** Of passages: the words of the blocks are known already. */
export const amount = ([passages, phrases, whole]) =>
	amountOf(passages, phrases, whole);
export const html = whole((blocks) => renderToHtml({ blocks }).html);

/** Blocks go back as their place among those that came in. */
export function compare([before, after, moved]) {
	const places = new Map([...before, ...after].map((block, i) => [block, i]));
	return makeChanges(before, after, new Set(moved)).map((change) => ({
		...change,
		before: places.get(change.before),
		after: places.get(change.after),
	}));
}

/**
 * The document with these changes made. A block comes back as its place among
 * those that came in, or as the place of the change it is the `after` of; or,
 * where both sides changed it, as what the two come to.
 */
export function apply([blocks, changes]) {
	const places = new Map(blocks.map((block, i) => [block, i]));
	const text = new Map(
		changes.map(({ after }, i) => [after && JSON.stringify(after), i]),
	);
	return applyChanges(blocks, changes).map((block) => {
		const place = places.get(block);
		if (place !== undefined) return { block: place };
		const change = text.get(JSON.stringify(block));
		return change === undefined ? { merged: block } : { change };
	});
}
