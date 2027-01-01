/**
 * What the crate runs: the editor's own renderer, with the plugins whose
 * blocks it is to know. How a document looks is theirs to say: here is only
 * what is asked of them. It writes what is inside `<body>`; the page around it
 * is made in Rust.
 */
import "../../script-rs/js/globals.js";
import { extendSchema, installPlugin } from "@yumg/yueditor/core";
import { renderToHtml } from "@yumg/yueditor/render-server";
import { boardReader, pageInkReader } from "../../board/src/reader.ts";
import { mathReader } from "../../math/src/reader.ts";
import { paperReader } from "../../paper/src/reader.ts";
import { mermaidSchema } from "../../script-rs/js/library.js";
import { timetableReader } from "../../timetable/src/reader.ts";
import { todoReader } from "../../todo/src/reader.ts";

const mermaidReader = {
	name: "mermaid",
	blocks: [{ type: mermaidSchema.type, schema: mermaidSchema }],
};

for (const plugin of [timetableReader, todoReader, boardReader(), pageInkReader, mathReader, mermaidReader, paperReader])
	installPlugin(plugin);

/** For an application with blocks of its own: `yueditorPage.installPlugin(…)`. */
export { extendSchema, installPlugin };

/** As the renderer has them; whatever else is given is not for it. */
const LOOKS = ["theme", "typography", "font", "headingWeight", "emojiFont", "paragraphIndent", "codeBlock"];

export function page({ blocks, language, look = {} }) {
	const options = Object.fromEntries(
		LOOKS.filter((name) => look[name] != null).map((name) => [name, look[name]]),
	);
	return renderToHtml(
		{ blocks },
		{
			...options,
			locale: language || "en",
			page: true,
			shell: true,
			scroller: "window",
			virtualize: false,
		},
	).html;
}
