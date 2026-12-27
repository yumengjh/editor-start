/**
 * Pastes what pages, AI chats, office apps, code editors and phones copy with
 * its structure, and copies with a look that other programs keep:
 *
 * ```ts
 * import { createEditor } from "@yumg/yueditor";
 * import { clipboardPlugin } from "@yumg/yueclipboard";
 *
 * createEditor("#editor", { plugins: [clipboardPlugin()] });
 * ```
 */
export {
	type ClipboardPlugin,
	type ClipboardPluginOptions,
	clipboardPlugin,
} from "./plugin";
