import type { EditorExtension } from "../modular";
import { lazyCommands } from "../modular/lazy-command";

export type Mark = "bold" | "italic" | "strike" | "underline";
export function formatting(
	marks: readonly Mark[] = ["bold", "italic", "strike"],
): EditorExtension {
	return lazyCommands("formatting", [...new Set(marks)], marks.length > 0, () =>
		import("../modular/plugins/marks").then((module) => module.runMark),
	);
}
