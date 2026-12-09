import type { ModularEditor } from "../../modular";
export function runMark(editor: ModularEditor, command: string) {
	return editor.native(command === "strike" ? "strikeThrough" : command);
}
