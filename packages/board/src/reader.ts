/**
 * What a page needs that only shows documents: `installPlugin(boardReader())`
 * and `installPlugin(pageInkReader)` from `@yumg/yueditor/core`. The drawings
 * need no stylesheet. For servers too.
 */
import { INK_TYPE, inkSchema } from "./page/data";
import { handStyle } from "./page/hand";
import { boardSchema } from "./schema";

/** `type`: as in `boardBlock`. */
export function boardReader(type = "board") {
	const schema = boardSchema(type);
	return { name: type, blocks: [{ type, defaults: schema.defaults, schema }] };
}

/** Ink over the text and what is drawn around words, as `pageInk()` from `./page` has it. */
export const pageInkReader = {
	name: "page-ink",
	blocks: [{ type: INK_TYPE, defaults: inkSchema.defaults, schema: inkSchema }],
	textStyles: [handStyle],
};
