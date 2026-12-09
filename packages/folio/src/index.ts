/**
 * Folio — a block-based Markdown editor.
 *
 * Full entry: `createEditor(element, options)` mounts the React-backed UI
 * into any page. For an editor without React use `@yumg/yueditor/modular`.
 */
export * from "./core";
export {
	type BlockDefinition,
	type DomBlockContext,
	type DomBlockInstance,
	defineBlock,
} from "./define";
export * from "./options";
export { createEditor, type FolioInstance } from "./vanilla";
