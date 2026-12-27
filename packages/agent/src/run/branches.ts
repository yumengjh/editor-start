/** Which of the versions of a conversation is open. Nothing is ever replaced. */
import type { Run } from "./types";

const FIRST = "";

/** By the id of a run of the conversation: the one it comes after. */
function parentsOf(own: readonly Run[]): Map<string, string> {
	const parents = new Map<string, string>();
	const known = new Set<string>();
	let before = FIRST;
	for (const { id, where, parent } of own) {
		if (where !== "side") continue;
		// Only an earlier one: what was stored may be wrong, but never goes round.
		parents.set(
			id,
			parent === undefined
				? before
				: parent !== null && known.has(parent)
					? parent
					: FIRST,
		);
		known.add(id);
		before = id;
	}
	return parents;
}

/**
 * The runs of one conversation, in time, as they are shown: of several versions
 * the chosen one, else the newest, and what came after it. `chosen`: by the one
 * they come after.
 */
export function lineOfRuns(
	own: readonly Run[],
	chosen?: ReadonlyMap<string, string>,
): Run[] {
	const parents = parentsOf(own);
	const next = new Map<string, string[]>();
	for (const [id, parent] of parents) {
		const all = next.get(parent);
		if (all) all.push(id);
		else next.set(parent, [id]);
	}
	const line = new Set<string>();
	let at = FIRST;
	for (;;) {
		const all = next.get(at);
		if (!all) break;
		const wanted = chosen?.get(at);
		at = wanted && all.includes(wanted) ? wanted : all[all.length - 1];
		line.add(at);
	}
	return own.filter(({ id, where, parent }) =>
		where === "side"
			? line.has(id)
			: // Beside the text it was said in the course of one of them.
				!parent || line.has(parent) || !parents.has(parent),
	);
}

/** All versions of one, itself among them, the oldest first. */
export function versionsOf(own: readonly Run[], id: string): string[] {
	const parents = parentsOf(own);
	const parent = parents.get(id);
	if (parent === undefined) return [];
	return [...parents].flatMap(([each, of]) => (of === parent ? each : []));
}

export const parentOf = (own: readonly Run[], id: string): string | null =>
	parentsOf(own).get(id) || null;
