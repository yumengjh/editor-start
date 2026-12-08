/** Document statistics shown in the status bar. */
export interface DocStats {
	/** Words; each CJK character counts as one. */
	words: number;
	/** Characters other than whitespace. */
	chars: number;
	/** Reading time in minutes at 300 words per minute; at least 1. */
	minutes: number;
}

/** One heading of the document outline. */
export interface OutlineItem {
	id: string;
	level: number;
	/** The heading's plain text (may be empty). */
	text: string;
}
