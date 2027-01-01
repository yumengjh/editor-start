/** What is shown where, of how much room there is. Only numbers. */

/** From the edge of the editor to the text: 244px wide, 14 from the edge, 30 to the text. */
export const LIST = 288;
/** At the edge; the text is further away from it anyhow, by its margin. */
export const DASHES = 40;
/** Pages of the host at the left: 12px from the edge, 256 wide, 12 to the text. */
export const PANEL = 280;
/** As wide as the text is to stay, px. A wider one makes room first. */
const TEXT = 736;
/** What is left beside the text when there is nothing. */
const MARGIN = 24;
/** Between the text and a card beside it, and the card at its narrowest. */
const CARD = 28 + 168;

export interface Prefs {
	/** Beside the text, where there is room for it. */
	outline: "list" | "dashes" | "off";
	/** The side that the drawer comes out of, and its button is on. */
	drawer: "left" | "right";
	/** Whether the pages of the host stay beside the text. */
	pages: boolean;
	/** The one that was chosen last. */
	page: string;
}

export interface Situation {
	/** Of the editor, without a docked panel. */
	width: number;
	/** Cards are shown beside the text, at its right. */
	cards: boolean;
	/** One page of text: neither the split view nor a compact box. */
	single: boolean;
	/** A phone, or a window as narrow as one. */
	narrow: boolean;
	/** More than one heading: a title alone is no outline. */
	some: boolean;
	/** The host has pages of its own. */
	pages: boolean;
}

export interface Fit {
	beside: "list" | "dashes" | null;
	/** The pages of the host are beside the text. */
	panel: boolean;
	/** There is room for the whole list, if somebody wants it. */
	canList: boolean;
	/** What the button does: these pages, the list, or the drawer. */
	button: "panel" | "list" | "drawer";
}

export function fit(
	{ width, cards, single, narrow, some, pages }: Situation,
	prefs: Pick<Prefs, "outline" | "pages">,
): Fit {
	const roomy = single && !narrow;
	const canPanel = roomy && pages && width >= PANEL + TEXT + MARGIN + 16;
	const panel = canPanel && prefs.pages;
	const left = panel ? PANEL : MARGIN;
	const canList =
		roomy &&
		some &&
		width >= left + TEXT + LIST &&
		// The text is in the middle: a card fits only if it does on both sides.
		(!cards || width >= TEXT + 2 * (LIST + CARD));
	return {
		beside:
			!roomy || !some || prefs.outline === "off"
				? null
				: canList && prefs.outline === "list"
					? "list"
					: "dashes",
		panel,
		canList,
		button: canPanel ? "panel" : canList && !pages ? "list" : "drawer",
	};
}
