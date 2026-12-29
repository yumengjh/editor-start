import type { FolioOptions } from "./options";
import type { IconName } from "./ui/icons";

/**
 * A skin is a whole look, given from outside: a stylesheet, and this object
 * for what CSS cannot do. Light and dark stay with the `theme` option.
 */
export interface Skin {
	/**
	 * Written as `data-skin` on the editor and on the container of its menus.
	 * Scope the stylesheet to `[data-skin="…"]`: several skins can then be on a
	 * page, and changing the option changes the look at once.
	 */
	name: string;
	/**
	 * Icons to draw in place of the built-in ones, by name (see `Icons`): the
	 * inside of an SVG with `viewBox="0 0 24 24"`, stroked with `currentColor`.
	 */
	icons?: Partial<Record<IconName, string>>;
	/** Options the look counts on. What the host passes itself always wins. */
	defaults?: SkinDefaults;
}

export type SkinDefaults = Pick<
	FolioOptions,
	| "header"
	| "toolbar"
	| "toolbarPlacement"
	| "imageToolbar"
	| "logo"
	| "statusbar"
	| "toolbarDivider"
	| "keyboardToolbar"
	| "keyboardPanels"
	| "keyboardPullDown"
	| "restingToolbar"
>;

/** The host's options, with the skin's where the host leaves them open. */
export function withSkin<T extends FolioOptions>(options: T): T {
	const defaults = options.skin?.defaults;
	if (!defaults) return options;
	const merged = { ...options };
	for (const key of Object.keys(defaults) as (keyof SkinDefaults)[]) {
		const own = options[key];
		const value = defaults[key];
		// `true` asks for the standard items, and a skin may have its own.
		if (own === undefined || (own === true && Array.isArray(value)))
			Object.assign(merged, { [key]: value });
	}
	return merged;
}
