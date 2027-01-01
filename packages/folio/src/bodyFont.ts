/**
 * The fonts of the text that a reader can choose from. The root carries the
 * chosen one in `data-font`; render.css says what draws it.
 */

/**
 * "sans" is the device's own. "pingfang" has the Latin letters of the Chinese
 * font as well, instead of the system's: as 语雀 shows a text. The others are drawn by what the device has nearest.
 */
export const BUILT_IN_FONTS = [
	"sans",
	"pingfang",
	"serif",
	"fangsong",
	"kai",
	"mono",
] as const;
export type BuiltInFont = (typeof BUILT_IN_FONTS)[number];

/** Those no device needs files for. */
export const needsFiles = (id: string) => id !== "sans" && id !== "pingfang";

/** One of the host's own. */
export interface BodyFont {
	/** Kept in the settings; letters, digits, "-" and "_". */
	id: string;
	/** What people read. */
	label: string;
	/** The CSS `font-family`; the text's usual fonts stand in for what it lacks. */
	family: string;
}

export const isBuiltInFont = (id: string): id is BuiltInFont =>
	(BUILT_IN_FONTS as readonly string[]).includes(id);

/** Whether it can be the name of one, here or on another device. */
export const isFontId = (id: unknown): id is string =>
	typeof id === "string" && /^[\w-]{1,40}$/.test(id);

/** Only a list of font names: nothing that ends the declaration. */
export const familyList = (family: string) =>
	family.replace(/[;{}<>\\]/g, "").trim();

/** Puts the font on a root. One that is not known here is drawn as "sans". */
export function applyBodyFont(
	root: HTMLElement,
	id: string | undefined,
	fonts?: readonly (BuiltInFont | BodyFont)[],
) {
	if (id) root.dataset.font = id;
	else delete root.dataset.font;
	const own = fonts?.find(
		(font): font is BodyFont => typeof font === "object" && font.id === id,
	);
	if (own) {
		root.setAttribute("data-own-font", "");
		root.style.setProperty("--fo-font-own", familyList(own.family));
	} else {
		root.removeAttribute("data-own-font");
		root.style.removeProperty("--fo-font-own");
	}
}

/** What a choice is drawn with, to show what it looks like. */
export const sampleFamily = (font: BuiltInFont | BodyFont) =>
	typeof font === "string"
		? `var(--fo-font-${font})`
		: `${familyList(font.family)}, var(--fo-font-sans)`;
