import type { EditorExtension } from "../modular";

export interface ToolbarItem {
	command: string;
	label: string;
	/** Optional fixed command argument, e.g. a URL for the link command. */
	value?: string;
}
export function toolbar(items: readonly ToolbarItem[]): EditorExtension {
	return {
		id: "toolbar",
		async setup(editor) {
			const { mountToolbar } = await import("../modular/plugins/toolbar");
			return mountToolbar(editor, items);
		},
	};
}
