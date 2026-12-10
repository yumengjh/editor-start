import type { SourceEdit } from "../../source";

/** One edit turning `a` into `b` (common prefix and suffix kept), or none. */
export function diffText(a: string, b: string): SourceEdit[] {
	if (a === b) return [];
	const max = Math.min(a.length, b.length);
	let start = 0;
	while (start < max && a.charCodeAt(start) === b.charCodeAt(start)) start++;
	let end = 0;
	while (
		end < max - start &&
		a.charCodeAt(a.length - 1 - end) === b.charCodeAt(b.length - 1 - end)
	)
		end++;
	return [
		{ from: start, to: a.length - end, insert: b.slice(start, b.length - end) },
	];
}
