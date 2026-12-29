/**
 * The timetable of `@yumg/yuetimetable` for what `script.rs` runs: how it is
 * written in Markdown and read again. It runs after the core, and only for an
 * application whose editor has that plugin.
 */
import { timetableSchema } from "../../timetable/src/schema.ts";

globalThis.yueditor.installPlugin({
	name: "timetable",
	blocks: [{ type: timetableSchema.type, schema: timetableSchema }],
});
