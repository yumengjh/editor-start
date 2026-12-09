import type { EditorExtension } from "../modular";
import { lazyCommands } from "../modular/lazy-command";

export function lists(
	kinds: readonly ("bulletList" | "orderedList")[] = [
		"bulletList",
		"orderedList",
	],
): EditorExtension {
	return lazyCommands("lists", [...new Set(kinds)], kinds.length > 0, () =>
		import("../modular/plugins/lists").then((module) => module.runList),
	);
}
