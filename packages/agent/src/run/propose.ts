import {
	blockIdOf,
	makeChanges,
	type ReviewChange,
} from "@yumg/yueditor/review";
import type { DocBlock } from "../types";
import type { Proposal } from "./host";

export function changesOf(
	base: DocBlock[],
	next: DocBlock[],
	about: Proposal[],
): ReviewChange[] {
	const moved = new Set<string>();
	const byBlock = new Map<string, Proposal>();
	const versions = new Map<string, ReviewChange[]>();
	for (const proposal of about) {
		for (const id of proposal.moved) {
			moved.delete(id);
			moved.add(id);
		}
		for (const id of [
			...Object.keys(proposal.reasons),
			...Object.keys(proposal.together),
			...proposal.moved,
		]) {
			byBlock.set(id, proposal);
			versions.delete(id);
		}
		const offered = new Map<string, ReviewChange[]>();
		for (const version of proposal.versions ?? []) {
			const id = blockIdOf(version);
			const list = offered.get(id);
			if (list) list.push(version);
			else offered.set(id, [version]);
		}
		for (const [id, list] of offered) {
			versions.set(id, list);
			byBlock.set(id, proposal);
		}
	}

	const whyFor = (id: string) => {
		const proposal = byBlock.get(id) ?? about[about.length - 1];
		return proposal && (own(proposal.reasons, id) ?? proposal.why);
	};
	const changes = makeChanges(base, next, moved);
	const old = new Map(base.map((block) => [block.id, block]));
	const result: ReviewChange[] = [];
	function addVersions(
		id: string,
		alternatives: ReviewChange[],
		change?: ReviewChange,
	) {
		for (const version of alternatives) {
			const position = change ?? version;
			const key = JSON.stringify([id, version.option]);
			result.push({
				id: `version ${key}`,
				group: `version ${key}`,
				option: version.option,
				why: version.why ?? whyFor(id),
				before: old.get(id),
				after: version.after,
				place: position.place,
				...(position.moved && { moved: true }),
			});
		}
	}
	// "g1" is another one as soon as something above it is changed as well.
	const groups = new Map<string, string>();
	for (const change of changes)
		if (!groups.has(change.group))
			groups.set(change.group, `block ${blockIdOf(change)}`);
	for (const change of changes) {
		change.group = groups.get(change.group) ?? change.group;
		if (change.loose) change.loose = groups.get(change.loose) ?? change.loose;
	}
	for (const change of changes) {
		const id = blockIdOf(change);
		const alternatives = versions.get(id);
		if (alternatives) {
			addVersions(id, alternatives, change);
			versions.delete(id);
			continue;
		}
		change.id = `block ${id}`;
		change.why = whyFor(id);
		const proposal = byBlock.get(id);
		const together = proposal && own(proposal.together, id);
		if (together) {
			change.group = `together ${together}`;
			delete change.loose;
		}
		result.push(change);
	}
	for (const [id, alternatives] of versions) addVersions(id, alternatives);
	return result;
}

const own = (record: Record<string, string>, id: string) =>
	Object.getOwnPropertyDescriptor(record, id)?.value as string | undefined;
