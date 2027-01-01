import { editorIcons } from "./editorIcons";

/**
 * For the `skin` option of @yumg/yueditor. Its styles are in `style.css` (or
 * `editor.css`, after `tokens.css`).
 */
export const floatGlass = {
	name: "float-glass",
	icons: editorIcons,
	/** What the editor starts with; a host's own options win. */
	defaults: {
		/** Each "spacer" starts a new island. */
		header: [
			"outline" as const,
			"undo" as const,
			"redo" as const,
			"title" as const,
			"spacer" as const,
			"mode" as const,
			"spacer" as const,
			"file" as const,
			"history" as const,
			"settings" as const,
			"help" as const,
			"theme" as const,
		],
		/**
		 * One island. Undo and redo are in the header; the blocks without a button
		 * are in "+", and in the menu that "/" opens.
		 */
		toolbar: [
			"insert" as const,
			"blockType" as const,
			"fontSize" as const,
			"fontWeight" as const,
			"|" as const,
			"bold" as const,
			"italic" as const,
			"underline" as const,
			"strike" as const,
			"color" as const,
			"highlight" as const,
			"link" as const,
			"|" as const,
			"bulleted" as const,
			"numbered" as const,
			"todo" as const,
			"indent" as const,
			"align" as const,
			"lineHeight" as const,
			"|" as const,
			"image" as const,
			"table" as const,
			"emoji" as const,
			"|" as const,
			"painter" as const,
			"clearFormat" as const,
		],
		toolbarPlacement: "bottom" as const,
		keyboardPanels: "popover" as const,
	},
};
