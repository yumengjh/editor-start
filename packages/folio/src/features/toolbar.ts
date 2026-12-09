import type { EditorExtension } from "../modular";
import { retryableImport } from "../ui/lazyImport";

// A failed download can be retried: see retryableImport.
const importToolbar = retryableImport(
	() => import("../modular/plugins/toolbar"),
);

export interface ToolbarItem {
	command: string;
	label: string;
	/** Built-in command icon by default. Set "text" for a visible text label. */
	appearance?: "icon" | "text";
	/** Optional fixed command argument, e.g. a URL for the link command. */
	value?: string;
}
export function toolbar(items: readonly ToolbarItem[]): EditorExtension {
	return {
		id: "toolbar",
		async setup(editor) {
			const { mountToolbar } = await importToolbar();
			return mountToolbar(editor, items);
		},
	};
}
