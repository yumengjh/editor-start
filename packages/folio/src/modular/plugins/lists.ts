import type { ModularEditor } from "../../modular";
export function runList(editor: ModularEditor, command: string) {
	return editor.native(
		command === "orderedList" ? "insertOrderedList" : "insertUnorderedList",
	);
}
