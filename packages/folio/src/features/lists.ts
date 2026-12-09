import type { EditorExtension } from "../modular";
import { lazyCommands } from "../modular/lazy-command";
import { retryableImport } from "../ui/lazyImport";

// A failed download can be retried: see retryableImport.
const importLists = retryableImport(() => import("../modular/plugins/lists"));

export function lists(
	kinds: readonly ("bulletList" | "orderedList")[] = [
		"bulletList",
		"orderedList",
	],
): EditorExtension {
	return lazyCommands("lists", [...new Set(kinds)], kinds.length > 0, () =>
		importLists().then((module) => module.runList),
	);
}
