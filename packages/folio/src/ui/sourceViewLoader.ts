import { lazyPart } from "./LazyPart";
import { retryableImport } from "./lazyImport";
import type * as SourceCommands from "./sourceCommands";

const importViews = retryableImport(() => import("./SourceViews"));

/** Commands become available before the lazy view mounts its editor. */
export let sourceCommands: typeof SourceCommands | undefined;

export async function loadSourceViews() {
	// Defer the source views and toolbar commands until source or split mode renders.
	const views = await importViews();
	sourceCommands = views.sourceCommands;
	return views;
}

/** The source and split views, downloaded when one of them first renders. */
export const SourceViews = lazyPart(() =>
	loadSourceViews().then((module) => module.default),
);

/**
 * Start downloading the source and split views, plus CodeMirror when requested.
 */
export function preloadSourceViews(virtual: boolean) {
	SourceViews.preload();
	if (virtual)
		loadSourceViews().then(
			(views) => views.preloadCmSource(),
			() => {
				// Retried when the view renders.
			},
		);
}
