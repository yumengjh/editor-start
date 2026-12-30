/**
 * What a page needs that only shows documents: `installPlugin(boardReader())`
 * from `@yumg/yueditor/core`. The drawing needs no stylesheet. For servers too.
 */
import { boardSchema } from "./schema";

/** `type`: as in `boardBlock`. */
export function boardReader(type = "board") {
	const schema = boardSchema(type);
	return { name: type, blocks: [{ type, defaults: schema.defaults, schema }] };
}
