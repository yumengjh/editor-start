import { MARK_ORDER } from "./inline";
import type { ToolSchema } from "./tool";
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
	/**
	 * What draws it, for a value that was kept. Default: that value. Several
	 * properties: they are drawn beside the one that is kept, which can then be
	 * one of your own, such as "--hand". A `url()` may only be a picture that is
	 * in it: `url(data:image/svg+xml,…)`, encoded.
	 */
	draw?(value: string): string | Record<string, string>;
	/**
	 * It goes around the words: those next to each other with the same value are
	 * one, also where some of them are bold.
	 */
	joined?: true;
	/** How agents set it, as one more argument of what changes how words look. */
	tool?: {
		/** In small letters, and of its own among those there are. */
		name: string;
		schema: ToolSchema;
		/** The value to keep, `null` for none. Text: what is wrong with it. */
		read(said: unknown): { value: string | null } | string;
	};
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
/** Those that agents can set, by the argument that does it. */
export const styleTools = () =>
	[...styles.values()].flatMap((style) =>
		style.tool ? [{ key: markOf(style), ...style.tool }] : [],
	);
/** All that is drawn for a value, by the property. */
export function drawnStyle(
	{ css, draw }: Pick<TextStyle, "css" | "draw">,
	value: string,
): Record<string, string> {
	const drawn = draw?.(value) ?? value;
	return typeof drawn === "string"
		? { [css]: drawn }
		: { [css]: value, ...drawn };
}
export const textStyles = (): Iterable<TextStyle> => styles.values();
export const textStyle = (key: string) => styles.get(key);
