import { withLooks } from "./copy";
import type { CopiedData, Pasted, PastedData, PasteTools } from "./editor";
import { read } from "./read";

export interface ClipboardPluginOptions {
	/**
	 * Text that is HTML, such as `<p>…</p>`, becomes what it says, and the source
	 * of a page a code block. False: it is pasted as it is written. Default true.
	 */
	htmlSource?: boolean;
	/** Give copied tables, code and quotes a look of their own. Default true. */
	copyLooks?: boolean;
}

export interface ClipboardPlugin {
	name: string;
	readPasted(data: PastedData, tools: PasteTools): Pasted | null;
	transformCopied(copied: CopiedData): CopiedData;
}

export function clipboardPlugin({
	htmlSource = true,
	copyLooks = true,
}: ClipboardPluginOptions = {}): ClipboardPlugin {
	return {
		name: "clipboard",
		readPasted: (data, tools) => read(data, tools, { source: htmlSource }),
		transformCopied: (copied) =>
			copyLooks ? { ...copied, html: withLooks(copied.html) } : copied,
	};
}
