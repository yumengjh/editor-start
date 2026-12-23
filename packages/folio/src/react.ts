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
export {
	type BlockDefinition,
	type DomBlockContext,
	type DomBlockInstance,
	defineBlock,
} from "./define";
export { FolioEditor, type FolioEditorProps } from "./FolioEditor";
export * from "./options";
export { type PrepareStickersOptions, prepareStickers } from "./stickers";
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
