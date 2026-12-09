import { retryableImport } from "./lazyImport";
import type * as SourceCommands from "./sourceCommands";

const importViews = retryableImport(() => import("./SourceViews"));

/** Commands become available before the lazy view mounts its textarea. */
export let sourceCommands: typeof SourceCommands | undefined;

export async function loadSourceViews() {
	// Defer the source views and toolbar commands until source or split mode renders.
	const views = await importViews();
	sourceCommands = views.sourceCommands;
	return views;
}
