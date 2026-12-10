/**
 * TEMPORARY placeholder: the real `renderToHtml` (highlighting, link
 * attributes, server markup for long documents) comes from feat/render-infra
 * and replaces this file when the branches are merged.
 */
import "../blocks/schemas";
import { serializeHtml } from "../markdown";
import type { Block } from "../model/types";
import { blocksOfMarkdown } from "./content";
import type { RenderContent } from "./options";

/** The document's HTML (placeholder: `serializeHtml` only). */
export function renderToHtml(
	input: RenderContent,
	_options: object = {},
): string {
	const blocks =
		input.markdown !== undefined
			? blocksOfMarkdown(input.markdown)
			: input.blocks;
	return serializeHtml(blocks as Block[]);
}
