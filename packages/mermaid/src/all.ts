/**
 * All of Mermaid at once, for servers and wherever nothing can be loaded later:
 * after `import "@yumg/yuemermaid/all"` every diagram is drawn without waiting.
 */
import { whole } from "./whole";

await whole;

export { mermaidError, mermaidHtml } from "./engine";
export { mermaidReader } from "./reader";
