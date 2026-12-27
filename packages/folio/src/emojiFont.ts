/**
 * A font for emoji, in place of the device's own. The roots carry its name in
 * `--fo-emoji-font`; render.css puts it before the text fonts.
 */

/** The font of `@yumg/yueditor-emoji`. */
export const ANDROID_EMOJI = "Folio Emoji";

/** Only a list of font names: nothing that ends the declaration or the attribute. */
function fontList(font: string | undefined): string {
	return (font ?? "").replace(/[;{}<>\\]/g, "").trim();
}

/** The first font of the list, for people to read. */
export function emojiFontName(font: string | undefined): string {
	return fontList(font).split(",")[0].replace(/["']/g, "").trim();
}

/** The root's inline style for it, as text. */
export function emojiFontStyle(font: string | undefined): string {
	const list = fontList(font);
	return list ? `--fo-emoji-font:${list}` : "";
}

/** Set it on an element, or take it away. */
export function applyEmojiFont(element: HTMLElement, font?: string) {
	const list = fontList(font);
	if (list) {
		// The device's own, for titles until a file is there (render.css). Firefox
		// does not begin with a font while it waits for one before it in the list.
		void document.fonts
			?.load(`1em "${ANDROID_EMOJI} Large"`, "😀")
			.catch(() => {});
		element.setAttribute("data-emoji-font", "");
		element.style.setProperty("--fo-emoji-font", list);
	} else {
		element.removeAttribute("data-emoji-font");
		element.style.removeProperty("--fo-emoji-font");
	}
}
