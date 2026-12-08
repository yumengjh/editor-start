/**
 * Folio — a block-based Markdown editor.
 *
 * Main entry, framework-free: `createEditor(element, options)` mounts an
 * editor into any page. React apps can use `@folio/editor/react` instead.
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
