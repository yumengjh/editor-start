/** For an app's own page of settings: what the plugin shows in an editor, without one. */
import { hostingFor, type PlaceState, type Storage } from "./hosting";
import { type Translate, translator } from "./locale";
import { drawSettings } from "./settings";
import type { ImageProvider } from "./types";

export interface ImageSettingsOptions {
	/** The same that the editors are given. */
	storage: Storage;
	providers: readonly ImageProvider[];
	/** "zh", "en". Default: of the page. */
	locale?: string;
	/** Words from elsewhere, asked for as "images.title". */
	translate?: Translate;
}

/**
 * Where pictures go. What is chosen there counts in every open editor of that
 * storage. The pictures themselves are `imageManager`.
 */
export function imageSettings(
	el: HTMLElement,
	{ storage, providers, ...options }: ImageSettingsOptions,
): { destroy(): void } {
	const locale = options.locale ?? (document.documentElement.lang || "en");
	const t = options.translate ?? translator(locale);
	const hosting = hostingFor(storage, providers);
	return { destroy: drawSettings(el, hosting, locale, t) };
}

/** How it stands, for rows in an app's settings: asks nobody, and tells of changes. */
export function imagePlace({
	storage,
	providers,
}: Pick<ImageSettingsOptions, "storage" | "providers">): {
	/** The same object until something changes, as `useSyncExternalStore` wants it. */
	get(): PlaceState;
	subscribe(listener: () => void): () => void;
} {
	const hosting = hostingFor(storage, providers);
	return {
		get: () => hosting.state,
		subscribe: (listener) => hosting.subscribe(listener),
	};
}
