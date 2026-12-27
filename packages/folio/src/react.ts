/**
 * React entry: `<FolioEditor />` plus the pieces for writing custom block
 * views as React components.
 */

export {
	type BlockTap,
	type BlockViewProps,
	registerBlockView,
	registerSlashItem,
	registerTextBlock,
	type SlashItem,
	type TextBlockDecoration,
} from "./blocks/registry";
export * from "./core";
export { defineBlock, extendBlock } from "./define";
export { htmlToBlocks } from "./dom/pasteHtml";
export { FolioEditor, type FolioEditorProps } from "./FolioEditor";
export * from "./options";
export { type PrepareStickersOptions, prepareStickers } from "./stickers";
export { ModeSwitch, OutlineList, SettingsPanel } from "./ui/Chrome";
export {
	type Runtime,
	useEditor,
	useIsActive,
	useIsSelected,
	useRuntime,
	useStore,
	useT,
} from "./ui/context";
export { type IconComponent, Icons } from "./ui/icons";
export { RichText } from "./ui/RichText";
export { listShortcuts } from "./ui/shortcuts";
