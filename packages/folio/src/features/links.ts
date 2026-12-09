import type { EditorExtension } from "../modular";
import { lazyCommands } from "../modular/lazy-command";

export function links(): EditorExtension {
	return lazyCommands("links", ["link", "unlink"], true, () =>
		import("../modular/plugins/links").then((module) => module.runLink),
	);
}
