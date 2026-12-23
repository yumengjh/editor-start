/** Chinese (or Japanese) and Latin text in one line: how it is shown, never what is stored. */
export interface TypographyOptions {
	/**
	 * A small gap between Chinese characters and the Latin letters or digits
	 * next to them. Default true. Nothing is added to the text, and where
	 * someone typed a space there is no second gap. Code is left alone.
	 */
	autospace?: boolean;
	/**
	 * Full-width punctuation. "auto" (default): the browser's way, which closes
	 * up marks that follow each other. "trim": also an opening mark at the start
	 * of a line. "full": every mark keeps its full width.
	 */
	punctuation?: "auto" | "trim" | "full";
}

/** `false`: all as the browser does it. */
export type Typography = boolean | TypographyOptions;

/** What the root says about it; render.css does the rest. */
export function typographyAttributes(option: Typography = true): {
	"data-autospace"?: "off";
	"data-punctuation"?: "trim" | "full";
} {
	const { autospace = true, punctuation } =
		typeof option === "object" ? option : { autospace: option };
	return {
		"data-autospace": autospace ? undefined : "off",
		"data-punctuation":
			punctuation === "trim" || punctuation === "full"
				? punctuation
				: undefined,
	};
}

/** The host's choice, with the gap taken away when the reader does not want it. */
export function withSpacing(
	option: Typography | undefined,
	spacing: boolean,
): Typography | undefined {
	if (spacing) return option;
	return typeof option === "object" ? { ...option, autospace: false } : false;
}

/** Set those on an element, and take away what no longer holds. */
export function applyTypography(element: Element, option?: Typography) {
	for (const [name, value] of Object.entries(typographyAttributes(option)))
		if (value) element.setAttribute(name, value);
		else element.removeAttribute(name);
}
