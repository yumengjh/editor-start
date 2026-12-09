import type { EditorExtension } from "../modular";
import { lazyCommands } from "../modular/lazy-command";

export function markdown(): EditorExtension {
	return lazyCommands("markdown", ["exportMarkdown"], false, () =>
		import("../modular/plugins/markdown").then(
			(module) => module.exportMarkdown,
		),
	);
}
