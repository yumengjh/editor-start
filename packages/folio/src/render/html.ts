import { type ParagraphIndent, withParagraphIndent } from "../markdown";
import { tidied } from "../model/tidy";
import type { Block } from "../model/types";
import { highlightCode } from "../ui/highlight";
import { blocksOfMarkdown } from "./content";
import type { RenderContent } from "./options";
import {
	type RenderHtmlResult,
	renderFragment,
	renderShell,
	type ShellOptions,
} from "./shell";

export type { RenderHtmlResult } from "./shell";

export type RenderHtmlInput = RenderContent;

export interface RenderHtmlOptions extends Omit<ShellOptions, "highlight"> {
	highlight?: boolean;
	/** As `renderDocument`'s. */
	paragraphIndent?: ParagraphIndent;
	/** Output a renderer root that `renderDocument` can adopt. Default false. */
	shell?: boolean;
}

/** Serialize a document in Node or a browser, with an optional adoptable shell. */
export function renderToHtml(
	input: RenderHtmlInput,
	options: RenderHtmlOptions = {},
): RenderHtmlResult {
	const blocks = withParagraphIndent(
		input.markdown === undefined
			? (input.blocks as Block[]).map(tidied)
			: blocksOfMarkdown(input.markdown),
		options.paragraphIndent,
	);
	const settings = {
		...options,
		highlight: options.highlight === false ? null : highlightCode,
	};
	return options.shell
		? renderShell(blocks, settings)
		: renderFragment(blocks, settings);
}
