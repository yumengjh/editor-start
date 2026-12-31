import { getSchema } from "./schema";
import type { Block } from "./types";

/**
 * Everything that has to be there before these blocks can be drawn
 * (`BlockSchema.load`). It does not matter whether some of it fails: those
 * blocks show what they can. For servers, exports and agents; pages that are
 * open do it by themselves.
 */
export async function loadBlocks(blocks: readonly Block[]): Promise<void> {
	const waiting = blocks.flatMap(
		(block) => getSchema(block.type)?.load?.(block) ?? [],
	);
	if (waiting.length) await Promise.allSettled(waiting);
}
