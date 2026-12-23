import { useSyncExternalStore } from "react";

/**
 * The look of the whole site: 浮岛 (`@yumg/float-glass`), or the editor's own.
 * `<html data-skin>` says which one is on; without it, it is the default look.
 * Light and dark are a separate choice (theme.ts).
 */
export type SiteSkin = "float-glass" | "default";

/** For a first visit. */
export const FIRST_SKIN: SiteSkin = "float-glass";

/**
 * Runs in <head>, before anything is painted: theme and look are right from the
 * first frame. `?skin=` shows a look without storing it, and the benchmark
 * always measures the editor's own.
 */
export const APPEARANCE_INIT_SCRIPT = `(function(){var root=document.documentElement;var get=function(key){try{return window.localStorage.getItem(key)}catch(e){return null}};var stored=get('theme');var mode=(stored==='light'||stored==='dark'||stored==='auto')?stored:'auto';var prefersDark=window.matchMedia('(prefers-color-scheme: dark)').matches;var resolved=mode==='auto'?(prefersDark?'dark':'light'):mode;root.classList.remove('light','dark');root.classList.add(resolved);if(mode==='auto'){root.removeAttribute('data-theme')}else{root.setAttribute('data-theme',mode)}root.style.colorScheme=resolved;var params=new URLSearchParams(window.location.search);var skins=['float-glass','default'];var skin=params.has('bench')?'default':[params.get('skin'),get('skin')].filter(function(name){return skins.indexOf(name)>=0})[0]||'${FIRST_SKIN}';if(skin==='default'){root.removeAttribute('data-skin')}else{root.setAttribute('data-skin',skin)}})();`;

const listeners = new Set<() => void>();

const currentSkin = (): SiteSkin =>
	document.documentElement.dataset.skin === "float-glass"
		? "float-glass"
		: "default";

function subscribe(listener: () => void) {
	listeners.add(listener);
	return () => {
		listeners.delete(listener);
	};
}

/** The look that is on; null while rendering on the server, which cannot know. */
export const useSkin = (): SiteSkin | null =>
	useSyncExternalStore(subscribe, currentSkin, () => null);

/** Change the look of the page that is open, and remember it. */
export function changeSkin(skin: SiteSkin) {
	const root = document.documentElement;
	if (skin === "default") root.removeAttribute("data-skin");
	else root.setAttribute("data-skin", skin);
	try {
		window.localStorage.setItem("skin", skin);
	} catch {
		// Private mode or a full disk: it holds until the page closes.
	}
	// A link that asks for a look has done its part.
	const url = new URL(window.location.href);
	if (url.searchParams.has("skin")) {
		url.searchParams.delete("skin");
		window.history.replaceState(window.history.state, "", url);
	}
	for (const listener of listeners) listener();
}

export const otherSkin = (skin: SiteSkin): SiteSkin =>
	skin === "default" ? "float-glass" : "default";

/** A palette, in the line of the editor's icons. */
export const SKIN_ICON = `<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3.5a8.5 8.5 0 1 0 0 17c1.3 0 2-.8 2-1.8 0-1.2-.9-1.6-.9-2.7 0-.9.7-1.6 1.7-1.6h2a3.7 3.7 0 0 0 3.7-3.7c0-4-3.8-7.2-8.5-7.2z"/><g fill="currentColor" stroke="none"><circle cx="7.9" cy="12" r="1.25"/><circle cx="10" cy="8.1" r="1.25"/><circle cx="14.4" cy="7.9" r="1.25"/></g></svg>`;
