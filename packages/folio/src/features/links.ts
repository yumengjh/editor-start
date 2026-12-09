import type { EditorExtension } from "../modular";
import { lazyCommands } from "../modular/lazy-command";
import { retryableImport } from "../ui/lazyImport";

// A failed download can be retried: see retryableImport.
const importLinks = retryableImport(() => import("../modular/plugins/links"));

export function links(): EditorExtension {
	return lazyCommands("links", ["link", "unlink"], true, () =>
		importLinks().then((module) => module.runLink),
	);
}
