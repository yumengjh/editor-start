/**
 * Read-only document renderer: no editor, no React. Short documents render
 * whole; long ones in sections, of which only those near the viewport are in
 * the DOM (that part and the code highlighter are chunks downloaded only
 * when a document needs them).
 *
 * ```ts
 * import { renderDocument } from "@yumg/yueditor/render";
 * const view = renderDocument(element, { markdown, scroller: "window" });
 * view.scrollToHeading(3);
 * ```
 */

export type { ImageOptions } from "./model/media";
export type { Block } from "./model/types";
export { blocksOfMarkdown } from "./render/content";
export { renderDocument } from "./render/document";
export { loadHighlighter } from "./render/dom";
export type {
	LinkOptions,
	RenderCodeOptions,
	RenderContent,
	RenderHandle,
	RenderOptions,
	RenderOutlineItem,
	RenderSettings,
	RenderTheme,
	RenderUpdate,
} from "./render/options";
export type { Typography, TypographyOptions } from "./typography";
export type {
	PreloadTiming,
	VirtualOptions,
	VirtualSwitch,
} from "./virtualConfig";
