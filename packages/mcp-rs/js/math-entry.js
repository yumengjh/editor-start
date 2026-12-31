/**
 * The formulas of `@yumg/yuemath` for what `script.rs` runs: how they are
 * written and read, and whether they can be shown. As the timetable.
 */
import { mathPiece, mathSchema } from "../../math/src/schema.ts";

globalThis.yueditor.installPlugin({
	name: "math",
	blocks: [{ type: mathSchema.type, schema: mathSchema }],
	inline: [mathPiece],
});
