/**
 * What a page needs that only shows documents: `installPlugin(mathReader)` from
 * `@yumg/yueditor/core`, and `style.css`. No document is needed: for servers too.
 */
import { TYPE } from "./format";
import { mathPiece, mathSchema } from "./schema";

export {
	type MathError,
	type MathOptions,
	mathError,
	mathHtml,
} from "./engine";
export { mathFormats } from "./format";

export const mathReader = {
	name: TYPE,
	blocks: [{ type: TYPE, defaults: mathSchema.defaults, schema: mathSchema }],
	inline: [mathPiece],
};
