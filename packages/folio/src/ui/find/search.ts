import { plainTextOf } from "../../markdown";
import type { Block } from "../../model/types";

export interface FindMatch {
	block: Block;
	start: number;
	end: number;
}

const textCache = new WeakMap<Block, string>();

export function searchText(block: Block): string {
	let text = textCache.get(block);
	if (text === undefined) {
		text = plainTextOf(block) ?? "";
		textCache.set(block, text);
	}
	return text;
}

export function findMatches(
	blocks: readonly Block[],
	query: string,
): FindMatch[] {
	const matches: FindMatch[] = [];
	if (!query) return matches;
	// Match the original string so Unicode case folding cannot shift DOM offsets.
	const pattern = new RegExp(
		query.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"),
		"giu",
	);
	for (const block of blocks) {
		const text = searchText(block);
		let match = pattern.exec(text);
		while (match) {
			matches.push({ block, start: match.index, end: pattern.lastIndex });
			match = pattern.exec(text);
		}
	}
	return matches;
}
