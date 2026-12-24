import type { CodeBlockOptions } from "../../code/info";
import { type CodeToolLabels, enhanceCode } from "../../render/code";
import { highlightCode } from "../highlight";

/** Finish the code blocks and open links in a new tab, inside freshly rendered preview HTML. */
export function enhancePreview(
	root: ParentNode,
	options: CodeBlockOptions,
	tools: CodeToolLabels,
): void {
	enhanceCode(root, { highlight: highlightCode, options, tools });
	for (const a of root.querySelectorAll<HTMLAnchorElement>("a[href]")) {
		a.target = "_blank";
		a.rel = "noreferrer noopener";
	}
}
