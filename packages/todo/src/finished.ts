import { endOf, isDone, isTodo, levelOf, type TodoBlock } from "./tasks";

/** To-dos that follow each other, with what is beneath them. */
export interface List {
	/** Id of the last block: the row about the finished ones comes after it. */
	last: string;
	/** The finished to-dos that are not beneath another finished one. */
	done: string[];
	/** Those and everything beneath them. */
	blocks: string[];
}

/**
 * Every list of a document that has something finished in it. What `stays`
 * holds for counts as not finished yet, but its steps may be.
 */
export function finishedLists(
	blocks: readonly TodoBlock[],
	stays?: (id: string) => boolean,
): List[] {
	const lists: List[] = [];
	for (let i = 0; i < blocks.length; ) {
		if (!isTodo(blocks[i])) {
			i++;
			continue;
		}
		const level = levelOf(blocks[i]);
		const list: List = { last: "", done: [], blocks: [] };
		while (
			i < blocks.length &&
			(isTodo(blocks[i]) || levelOf(blocks[i]) > level)
		) {
			const finished =
				isTodo(blocks[i]) && isDone(blocks[i]) && !stays?.(blocks[i].id);
			const end = finished ? endOf(blocks, i) : i + 1;
			if (finished) {
				list.done.push(blocks[i].id);
				for (const block of blocks.slice(i, end)) list.blocks.push(block.id);
			}
			i = end;
			list.last = blocks[i - 1].id;
		}
		if (list.done.length) lists.push(list);
	}
	return lists;
}
