/**
 * Server markup of a long document: its first sections, then a placeholder
 * of about the height of the rest. In the browser the sectioned renderer
 * takes the sections over (by `data-key`) and replaces the placeholder.
 */
import { serializeHtml } from "../markdown";
import { HtmlSections } from "../markdown/sections";
import { escapeHtml } from "../model/inline";
import type { Block } from "../model/types";
import type { Typography } from "../typography";
import { type PreviewLayout, SectionHeights } from "../ui/preview/heights";
import {
	isVirtual,
	resolveVirtual,
	VIRTUAL_PREVIEW_DEFAULTS,
	type VirtualSwitch,
} from "../virtualConfig";
import { PLACEHOLDER_CLASS, shellMarkup } from "./dom";
import { type EnhanceOptions, enhanceHtml } from "./enhance";
import type { RenderTheme } from "./options";

/** The layout assumed on the server: a 720 px column of 16 px text. */
const SERVER_LAYOUT: PreviewLayout = {
	width: 720,
	font: 16,
	line: 28,
	unit: 8,
};
/** Estimated height of the sections the server writes out, px. */
const SERVER_HEIGHT = 3000;

interface FragmentOptions extends EnhanceOptions {
	/** Maximum leading sections. For a sectioned shell, replaces the height budget. */
	maxSections?: number;
	/** As the renderer's; without it "en". */
	locale?: string;
}

export interface ShellOptions extends FragmentOptions {
	/** Use the same virtualization setting as the client when adopting the shell. */
	virtualize?: VirtualSwitch;
	theme?: RenderTheme;
	className?: string;
	scroller?: "self" | "window" | "element";
	typography?: Typography;
	font?: string;
	headingWeight?: number;
	emojiFont?: string;
	page?: boolean;
}

export interface RenderHtmlResult {
	html: string;
	/** Number of sections emitted, or one for a nonempty unsectioned document. */
	sections: number;
	truncated: boolean;
}

function renderWhole(
	blocks: readonly Block[],
	options: FragmentOptions,
): RenderHtmlResult {
	const html = enhanceHtml(serializeHtml(blocks as Block[], options), options);
	return { html, sections: html ? 1 : 0, truncated: false };
}

function renderSections(
	blocks: readonly Block[],
	options: FragmentOptions,
	heights?: SectionHeights,
): RenderHtmlResult {
	const { sections } = new HtmlSections({ view: options }).build(blocks);
	const max = options.maxSections;
	const limit =
		max === undefined
			? sections.length
			: Math.min(sections.length, Math.max(0, Math.floor(max || 0)));
	const fitHeight = max === undefined && heights !== undefined;
	const html: string[] = [];
	let height = 0;
	let index = 0;
	for (; index < limit && (!fitHeight || height < SERVER_HEIGHT); index++) {
		const section = sections[index];
		let className = "fo-preview-section";
		if (index === 0) className += " fo-preview-first";
		if (index === sections.length - 1) className += " fo-preview-last";
		html.push(
			`<div class="${className}" data-key="${escapeHtml(section.key)}">${enhanceHtml(section.html(), options)}</div>`,
		);
		if (fitHeight) height += heights.estimateOf(section);
	}
	if (heights && index < sections.length) {
		let rest = 0;
		for (let i = index; i < sections.length; i++)
			rest += heights.estimateOf(sections[i]);
		if (rest > 0)
			html.push(
				`<div class="${PLACEHOLDER_CLASS}" aria-hidden="true" style="height:${Math.round(rest)}px"></div>`,
			);
	}
	return {
		html: html.join(""),
		sections: index,
		truncated: index < sections.length,
	};
}

export function renderFragment(
	blocks: readonly Block[],
	options: FragmentOptions,
): RenderHtmlResult {
	return options.maxSections === undefined
		? renderWhole(blocks, options)
		: renderSections(blocks, options);
}

export function renderShell(
	blocks: readonly Block[],
	options: ShellOptions,
): RenderHtmlResult {
	const config = resolveVirtual(options.virtualize, VIRTUAL_PREVIEW_DEFAULTS);
	const virtual = isVirtual(config, blocks.length);
	const result = virtual
		? renderSections(blocks, options, new SectionHeights(SERVER_LAYOUT))
		: renderWhole(blocks, options);
	return {
		...result,
		html: shellMarkup(result.html, blocks, { ...options, virtual }),
	};
}
