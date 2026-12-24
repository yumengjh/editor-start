/**
 * Folio — a block-based Markdown editor.
 *
 * Full entry: `createEditor(element, options)` mounts the React-backed UI
 * into any page. For an editor without React use `@yumg/yueditor/modular`.
 */
export type { BlockTap } from "./blocks/registry";
export * from "./core";
export { defineBlock, extendBlock } from "./define";
export { htmlToBlocks } from "./dom/pasteHtml";
export * from "./options";
export { type PrepareStickersOptions, prepareStickers } from "./stickers";
export { listShortcuts } from "./ui/shortcuts";
export { createEditor, type FolioInstance } from "./vanilla";
