import { newId } from "../model/schema";
import type { Block } from "../model/types";
import type { ReviewChange } from "./changes";
import type { ReviewRecord } from "./types";

/** A picture in a block is longer than this; text that long is not. */
const LONG = 20_000;

/** A block without the files in it, for a record: those would be kept twice. */
function withoutFiles(block: Block | undefined): [Block | undefined, boolean] {
	if (!block) return [block, false];
	let cut = false;
	const copy = JSON.parse(
		JSON.stringify(block, (_, value) => {
			if (
				typeof value !== "string" ||
				value.length < LONG ||
				!value.startsWith("data:")
			)
				return value;
			cut = true;
			return "";
		}),
	);
	return [copy, cut];
}

/**
 * The record of a change, as the editor keeps them; for what a host decides on
 * while no editor is open, or did at once. Give an `id` that is made from the
 * change where several devices may remember the same.
 */
export function makeRecord(
	change: ReviewChange,
	about: Omit<ReviewRecord, "id" | "change" | "cut"> & { id?: string },
): ReviewRecord {
	const [before, less] = withoutFiles(change.before);
	const [after, more] = withoutFiles(change.after);
	return {
		...about,
		id: about.id ?? newId(),
		change: { ...change, before, after },
		cut: less || more || undefined,
	};
}
