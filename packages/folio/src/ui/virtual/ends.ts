/**
 * What lies over the text before the first row that has a height, or after the
 * last: no offset of the list is in it, so that it has to be pinned.
 */
export function floatsAtEnds(
	size: number,
	isFloating: (index: number) => boolean,
): number[] {
	const found: number[] = [];
	for (let i = 0; i < size && isFloating(i); i++) found.push(i);
	for (let i = size - 1; i >= found.length && isFloating(i); i--) found.push(i);
	return found;
}
