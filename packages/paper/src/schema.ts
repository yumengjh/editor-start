/** The block that says what is behind the text: no page is needed here. */
import type { Block } from "./editor";

export const TYPE = "paper";

export const PATTERNS = ["dots", "grid", "lines"] as const;
/** What a document can have behind its text; "none" is not written in it. */
export type Paper = "none" | (typeof PATTERNS)[number];

/** It comes from a file or from a model: what is not known is blank. */
export const paperOfBlock = ({ props }: Pick<Block, "props">): Paper =>
	PATTERNS.find((pattern) => pattern === props.pattern) ?? "none";

/** What a document has. The last one counts, as for the editor. */
export function paperOf(blocks: readonly Block[]): Paper {
	for (let i = blocks.length - 1; i >= 0; i--)
		if (blocks[i].type === TYPE) return paperOfBlock(blocks[i]);
	return "none";
}

export const paperSchema = {
	/** It takes no room, wherever it is. */
	floats: () => true,
	pageClass(block: Block) {
		const paper = paperOfBlock(block);
		return paper === "none" ? "" : `yp-${paper}`;
	},
	plainText: () => "",
	toHtml: () => "",
	/** For agents: they are told, and nothing is changed. */
	wrong: (block: Block) =>
		paperOfBlock(block) === "none"
			? `"pattern" has to be one of ${PATTERNS.join(", ")}; for a blank page delete the block`
			: undefined,
};
