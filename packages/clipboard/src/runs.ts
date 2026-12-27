/** Text with formatting, as the editor keeps it. */
import type { Marks, Run } from "./editor";

export const textOf = (runs: readonly Run[] | undefined) =>
	(runs ?? []).map((run) => run.text).join("");
export const lengthOf = (runs: readonly Run[] | undefined) =>
	(runs ?? []).reduce((n, run) => n + run.text.length, 0);

const keyOf = (marks: Marks) => JSON.stringify(Object.entries(marks).sort());

/** Without empty runs and marks that are off; equal neighbours are one. */
export function normalize(runs: readonly Run[]): Run[] {
	const out: Run[] = [];
	let last = "";
	for (const { text, marks } of runs) {
		if (!text) continue;
		const on = Object.fromEntries(
			Object.entries(marks ?? {}).filter(([, value]) => value),
		) as Marks;
		const key = keyOf(on);
		if (out.length && key === last) out[out.length - 1].text += text;
		else out.push(key === "[]" ? { text } : { text, marks: on });
		last = key;
	}
	return out;
}

export function sliceRuns(
	runs: readonly Run[],
	from: number,
	to = Number.POSITIVE_INFINITY,
): Run[] {
	const out: Run[] = [];
	let at = 0;
	for (const run of runs) {
		const text = run.text.slice(Math.max(0, from - at), Math.max(0, to - at));
		if (text) out.push({ ...run, text });
		at += run.text.length;
	}
	return out;
}
