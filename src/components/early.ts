import { beginLoading } from "../../packages/loading/src/index";

/*
 * Runs in the page itself, before the editor's code is there: `virtual:early`
 * in vite.config.ts makes one short script of it. The benchmark measures the
 * editor, without anything over it.
 */
if (!new URLSearchParams(location.search).has("bench")) {
	beginLoading(".app-editor", {
		label: document.querySelector(".app-loading")?.textContent ?? undefined,
	});
	// The words wait for it: where there is no room for it, they are seen.
	const { dataset } = document.documentElement;
	dataset.early = "";
	setTimeout(() => {
		delete dataset.early;
	}, 500);
}
