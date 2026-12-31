/**
 * What a page needs that only shows documents: `installPlugin(paperReader)`
 * from `@yumg/yueditor/core`, and `style.css`. For servers too.
 */
import { paperSchema, TYPE } from "./schema";

export { type Paper, paperOf } from "./schema";

export const paperReader = {
	name: TYPE,
	blocks: [{ type: TYPE, schema: paperSchema }],
};
