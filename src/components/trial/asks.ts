import { type Block, parseMarkdown } from "../../../packages/folio/src/index";
import {
	makeChanges,
	type ReviewChange,
} from "../../../packages/folio/src/review";
import type { Ask, Editing } from "./notes";

/** Changes a copy of the blocks; a block is found by some words in it. */
export function editing(blocks: Block[]): Editing {
	const at = (text: string) => {
		const index = blocks.findIndex((block) =>
			JSON.stringify(block).includes(text),
		);
		if (index < 0) throw new Error(`There is no block with: ${text}`);
		return index;
	};
	return {
		get: (text) => blocks[at(text)],
		say(text, next) {
			blocks[at(text)].content = parseMarkdown(next)[0].content;
		},
		swap(text, from, to) {
			for (const run of blocks[at(text)].content ?? [])
				if ("text" in run && run.text) run.text = run.text.replace(from, to);
		},
		remove(text) {
			blocks.splice(at(text), 1);
		},
		after(text, markdown) {
			blocks.splice(at(text) + 1, 0, ...parseMarkdown(markdown));
		},
		move(text, behind) {
			const [block] = blocks.splice(at(text), 1);
			blocks.splice(at(behind) + 1, 0, block);
		},
	};
}

export interface Asked {
	id: string;
	by: string;
	changes: ReviewChange[];
}
/** One decision: a change, in the set it came with. */
export const keyOf = (set: string, change: string) => `${set}/${change}`;
/** What is still to be decided on. */
export const dueOf = ({
	asked,
	decided,
}: {
	asked: Asked[];
	decided: ReadonlyMap<string, boolean>;
}): Asked[] =>
	asked
		.map((set) => ({
			...set,
			changes: set.changes.filter(({ id }) => !decided.has(keyOf(set.id, id))),
		}))
		.filter(({ changes }) => changes.length);

let made = 0;
export const newId = () => `ask-${++made}`;

/** What someone asks for in a note, as changes to it. */
export function propose(blocks: Block[], ask: Ask): Asked {
	const wanted = structuredClone(blocks);
	ask.edit(editing(wanted));
	const changes = makeChanges(blocks, wanted).map((change) => {
		const words = JSON.stringify(change.after ?? change.before);
		const said = ask.why?.find(([part]) => words.includes(part));
		const group = (ask.together ?? []).findIndex((parts) =>
			parts.some((part) => words.includes(part)),
		);
		return {
			...change,
			...(said && { why: said[1] }),
			...(group >= 0 && { group: `together-${group}` }),
		};
	});
	return { id: newId(), by: ask.by, changes };
}
