/**
 * Server markup of a long document: its first sections, then a placeholder
 * of about the height of the rest. In the browser the sectioned renderer
 * takes the sections over (by `data-key`) and replaces the placeholder.
 */
import { serializeHtml } from "../markdown";
import { HtmlSections } from "../markdown/sections";
import { escapeHtml } from "../model/inline";
import type { Block } from "../model/types";
import { type PreviewLayout, SectionHeights } from "../ui/preview/heights";
import {
	enhanceHtml,
	type Highlighter,
	PLACEHOLDER_CLASS,
	shellMarkup,
} from "./dom";
import type { LinkOptions, RenderTheme } from "./options";

/** The layout assumed on the server: a 720 px column of 16 px text. */
const SERVER_LAYOUT: PreviewLayout = {
	width: 720,
	font: 16,
	line: 28,
	unit: 8,
};
/** Estimated height of the sections the server writes out, px. */
const SERVER_HEIGHT = 3000;

export interface ShellOptions {
	virtual: boolean;
	highlight: Highlighter | null;
	links?: LinkOptions;
	theme?: RenderTheme;
	className?: string;
	scroller?: "self" | "window" | "element";
}

export function renderShell(
	blocks: readonly Block[],
	options: ShellOptions,
): string {
	const enhance = (html: string) =>
		enhanceHtml(html, { highlight: options.highlight, links: options.links });
	if (!options.virtual)
		return shellMarkup(enhance(serializeHtml(blocks as Block[])), options);
	const { sections } = new HtmlSections().build(blocks);
	const heights = new SectionHeights(SERVER_LAYOUT);
	let inner = "";
	let height = 0;
	let index = 0;
	for (; index < sections.length && height < SERVER_HEIGHT; index++) {
		const section = sections[index];
		let className = "fo-preview-section";
		if (index === 0) className += " fo-preview-first";
		if (index === sections.length - 1) className += " fo-preview-last";
		inner += `<div class="${className}" data-key="${escapeHtml(section.key)}">${enhance(section.html())}</div>`;
		height += heights.estimateOf(section);
	}
	let rest = 0;
	for (let i = index; i < sections.length; i++)
		rest += heights.estimateOf(sections[i]);
	if (rest > 0)
		inner += `<div class="${PLACEHOLDER_CLASS}" aria-hidden="true" style="height:${Math.round(rest)}px"></div>`;
	return shellMarkup(inner, options);
}
