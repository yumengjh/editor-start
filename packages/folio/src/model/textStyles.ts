import { MARK_ORDER } from "./inline";
import { STYLE_MARKS, type StyleMark } from "./types";

/**
 * A style of text that the editor itself does not know, such as the font: one
 * CSS property, kept in `<span style="…">` beside the color and the size.
 */
export interface TextStyle {
	/** In `run.marks`, e.g. "x-font". */
	key: `x-${string}`;
	/** The property, e.g. "font-family". */
	css: string;
	/**
	 * What to keep for a value of the property; undefined for one that is not
	 * understood. `computed`: it is what the browser says of an element, which
	 * may just be how the page looks.
	 */
	read(value: string, computed: boolean): string | undefined;
	/** What draws it, for a value that was kept. Default: that value. */
	draw?(value: string): string;
	/** What becomes of a text's value when another is chosen for it. */
	merge?(old: string | undefined, chosen: string): string;
}

/** Its key among those that the types know. */
export const markOf = ({ key }: Pick<TextStyle, "key">) =>
	key as string as StyleMark;

const styles = new Map<string, TextStyle>();

/** For the whole page, like block types: a document means the same everywhere. */
export function addTextStyle(style: TextStyle) {
	styles.set(style.key, style);
	const key = markOf(style);
	if (STYLE_MARKS.includes(key)) return;
	STYLE_MARKS.push(key);
	MARK_ORDER.unshift(key);
}
export const textStyles = (): Iterable<TextStyle> => styles.values();
export const textStyle = (key: string) => styles.get(key);
