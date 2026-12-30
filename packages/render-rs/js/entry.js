/**
 * What the crate runs: the editor's own renderer, with the plugins whose
 * blocks it is to know. It writes what is inside `<body>`; the page around it
 * is made in Rust.
 */
import "../../script-rs/js/globals.js";
import { extendSchema, installPlugin } from "@yumg/yueditor/core";
import { forgiving } from "@yumg/yueditor/edit";
import { renderToHtml } from "@yumg/yueditor/render-server";
import { boardSchema } from "../../board/src/schema.ts";
import { toTimetable } from "../../timetable/src/model.ts";
import { timetableSchema } from "../../timetable/src/schema.ts";
import { timetableHtml } from "../../timetable/src/still.ts";
import { factsHtml } from "../../todo/src/still.ts";

let language = "en";

installPlugin({
	name: "timetable",
	blocks: [
		{
			type: timetableSchema.type,
			schema: {
				...timetableSchema,
				// As the editor shows it, not as rows for whoever pastes it.
				toHtml: ({ props }) => timetableHtml(toTimetable(props), language),
			},
		},
	],
});
installPlugin({
	name: "todo",
	extend: { todo: { toHtml: (html, block) => html + factsHtml(block, language) } },
});
installPlugin({ name: "board", blocks: [{ type: "board", schema: boardSchema("board") }] });

/** For an application with blocks of its own: `yueditorPage.installPlugin(…)`. */
export { extendSchema, installPlugin };

/** As the renderer has them; whatever else is given is not for it. */
const LOOKS = ["theme", "typography", "font", "emojiFont", "paragraphIndent", "codeBlock"];

export function page({ blocks, language: said, look = {} }) {
	language = said || "en";
	const options = Object.fromEntries(
		LOOKS.filter((name) => look[name] != null).map((name) => [name, look[name]]),
	);
	// A block that is damaged does not take the others with it.
	return forgiving(
		blocks,
		(sound) =>
			renderToHtml(
				{ blocks: sound },
				{ ...options, shell: true, scroller: "window", virtualize: false },
			).html,
	);
}
