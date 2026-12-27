/**
 * Long documents in Yueditor:
 *
 * ```ts
 * import { createEditor } from "@yumg/yueditor";
 * import { documentPlugin } from "@yumg/yuedoc";
 * import "@yumg/yuedoc/style.css";
 *
 * createEditor("#editor", { plugins: [documentPlugin()] });
 * ```
 */
export { type DocumentPlugin, documentPlugin } from "./plugin";
export type {
	DocBlock,
	DocumentProps,
	Numbering,
	PageSetup,
	StyleRule,
} from "./types";
