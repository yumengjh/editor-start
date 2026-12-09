import type * as SourceCommands from "./sourceCommands";

/** Commands become available before the lazy view mounts its textarea. */
export let sourceCommands: typeof SourceCommands | undefined;

export async function loadSourceViews() {
	// Defer the source views and toolbar commands until source or split mode renders.
	const views = await import("./SourceViews");
	sourceCommands = views.sourceCommands;
	return views;
}
