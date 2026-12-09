import type { EditorExtension } from "../modular";
import { lazyCommands } from "../modular/lazy-command";
import { retryableImport } from "../ui/lazyImport";

// A failed download can be retried: see retryableImport.
const importMarkdown = retryableImport(
	() => import("../modular/plugins/markdown"),
);

export function markdown(): EditorExtension {
	return lazyCommands("markdown", ["exportMarkdown"], false, () =>
		importMarkdown().then((module) => module.exportMarkdown),
	);
}
