import { hasText, textOf } from "../text";
import type { DocBlock, Place } from "../types";

/**
 * Where places of the document are in it as it would be, with what is proposed:
 * what was said about a sentence goes on being about what came in its stead.
 * `added`: blocks that were proposed for the same place.
 */
export function placesIn(
	places: readonly Place[],
	before: readonly DocBlock[],
	after: readonly DocBlock[],
	added: readonly string[] = [],
): Place[] {
	const was = new Map(before.map((block) => [block.id, block]));
	const is = new Map(after.map((block) => [block.id, block]));
	const found = places.flatMap((place): Place[] => {
		const old = was.get(place.block);
		const now = is.get(place.block);
		if (!now) return [];
		if (place.kind !== "text" || !old || old === now) return [place];
		if (!hasText(now)) return [{ kind: "block", block: place.block }];
		const from = textOf(old);
		const to = textOf(now);
		if (from === to) return [place];
		const most = Math.min(from.length, to.length);
		let head = 0;
		while (head < most && from[head] === to[head]) head++;
		let tail = 0;
		while (
			tail < most - head &&
			from[from.length - 1 - tail] === to[to.length - 1 - tail]
		)
			tail++;
		const end = from.length - tail;
		const by = to.length - from.length;
		const start =
			place.from <= head
				? place.from
				: place.from >= end
					? place.from + by
					: head;
		const stop =
			place.to >= end ? place.to + by : place.to <= head ? place.to : end + by;
		return [
			stop > start
				? { ...place, from: start, to: stop }
				: // Nothing is left of it: the sentence it was in.
					{ ...place, from: Math.max(0, start - 1), to: Math.max(1, start) },
		];
	});
	const has = new Set(found.map(({ block }) => block));
	return [
		...found,
		...added.flatMap((block): Place[] =>
			has.has(block) || was.has(block) || !is.has(block)
				? []
				: [{ kind: "block", block }],
		),
	];
}
