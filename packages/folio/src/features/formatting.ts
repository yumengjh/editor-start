import type { EditorExtension } from "../modular";
import { lazyCommands } from "../modular/lazy-command";
import { retryableImport } from "../ui/lazyImport";

// A failed download can be retried: see retryableImport.
const importMarks = retryableImport(() => import("../modular/plugins/marks"));

export type Mark = "bold" | "italic" | "strike" | "underline";
export function formatting(
	marks: readonly Mark[] = ["bold", "italic", "strike"],
): EditorExtension {
	return lazyCommands("formatting", [...new Set(marks)], marks.length > 0, () =>
		importMarks().then((module) => module.runMark),
	);
}
