/**
 * The diagrams of `@yumg/yuemermaid` for what `script.rs` runs. As the
 * timetable; Mermaid itself is loaded to check one that an agent wrote.
 */
import { mermaidSchema } from "../../script-rs/js/library.js";

globalThis.yueditor.installPlugin({
	name: "mermaid",
	blocks: [{ type: mermaidSchema.type, schema: mermaidSchema }],
});
