/** Diagrams as the page's documents have them, with how they are shown. */
import { mermaidError, mermaidHtml } from "./engine";
import { type Block, codeOf, mermaidFormat } from "./format";
import { mermaidTools } from "./tools";

export const mermaidSchema = {
	...mermaidFormat,
	toView: (block: Block) => mermaidHtml(codeOf(block)),
	/** For whoever writes without looking at it. */
	wrong(block: Block) {
		const error = mermaidError(codeOf(block));
		if (!error) return undefined;
		const { line, column, message } = error;
		const source = codeOf(block).split("\n")[line - 1]?.trim();
		return `The Mermaid diagram cannot be drawn. ${line ? `Line ${line}, column ${column}: ` : ""}${message}${source ? `\nThat line is: ${source.slice(0, 200)}` : ""}`;
	},
	tools: mermaidTools,
};
