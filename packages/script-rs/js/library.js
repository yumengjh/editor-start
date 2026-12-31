/**
 * For the bundles of other crates: diagrams, with Mermaid itself only once
 * there is one to be drawn.
 */
import { setEngine } from "../../mermaid/src/engine.ts";

export { mermaidSchema } from "../../mermaid/src/schema.ts";

setEngine({
	renderSync(text, options) {
		globalThis.loadLibrary("mermaid");
		return globalThis.yueditorMermaid.renderSync(text, options);
	},
});
