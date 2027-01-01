/**
 * How heavy text can be. Only the four that differ on most devices: of 600 and
 * 700 the Chinese fonts of Apple, Android and Windows draw the same.
 */
export const TEXT_WEIGHTS = [300, 400, 500, 700] as const;
/** Of headings, where nothing else is said. */
export const HEADING_WEIGHT = 700;

export const isWeight = (value: unknown): value is number =>
	(TEXT_WEIGHTS as readonly unknown[]).includes(value);

/** What the root says about its headings; nothing for the usual. render.css does the rest. */
export const headingWeightOf = (weight: unknown): string | undefined =>
	isWeight(weight) && weight !== HEADING_WEIGHT ? String(weight) : undefined;

export function applyHeadingWeight(root: HTMLElement, weight: unknown) {
	const own = headingWeightOf(weight);
	if (own) root.dataset.headingWeight = own;
	else delete root.dataset.headingWeight;
}

/** One of CSS, kept as it is: a document may come from elsewhere. */
export const SAFE_WEIGHT = /^[1-9]00$/;
