/**
 * What an agent wrote that cannot be shown, such as a formula or a diagram with
 * a mistake in it: only whoever draws it knows (`wrong` of a block and of a
 * piece in a text).
 */
import { pieceOf } from "../model/pieces";
import { getSchema } from "../model/schema";
import type { Block, Run } from "../model/types";

function* runsOf(value: unknown): Generator<Run> {
	if (!Array.isArray(value)) return;
	for (const each of value) {
		if (Array.isArray(each)) yield* runsOf(each);
		else if (typeof each?.text === "string") yield each;
	}
}

function* wrongIn(block: Block): Generator<string> {
	const whole = getSchema(block.type)?.wrong?.(block);
	if (whole) yield whole;
	// Of a table, the cells.
	for (const { text, marks } of runsOf([block.content, block.props.rows])) {
		const piece = pieceOf(marks)?.wrong?.(text);
		if (piece) yield piece;
	}
}

/** Only what these blocks have and the ones before did not have already. */
export function wrongWith(made: Block[], before: Block[]): string | undefined {
	const found = made.flatMap((block) => [...wrongIn(block)]);
	if (!found.length) return undefined;
	const known = new Set(before.flatMap((block) => [...wrongIn(block)]));
	const now = [...new Set(found)].filter((each) => !known.has(each));
	return now.length ? now.slice(0, 5).join("\n") : undefined;
}
