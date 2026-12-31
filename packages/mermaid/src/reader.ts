/**
 * What a page needs that only shows documents: `installPlugin(mermaidReader)`
 * from `@yumg/yueditor/core`, and `style.css`. Mermaid is loaded when there is
 * a diagram; on a server, wait for that with `loadBlocks`, or import `./all`,
 * which has all of it at once.
 */
import { type Block, codeOf, TYPE } from "./format";
import { loadFor } from "./load";
import { mermaidSchema } from "./schema";

export { type MermaidError, mermaidError, mermaidHtml } from "./engine";
export { mermaidFormats } from "./format";

export const mermaidReader = {
	name: TYPE,
	blocks: [
		{
			type: TYPE,
			defaults: mermaidSchema.defaults,
			schema: {
				...mermaidSchema,
				load: (block: Block) => loadFor(codeOf(block)),
			},
		},
	],
};
