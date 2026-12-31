import type { Block, BlockContext, Change, Editor } from "./editor";
import { messages } from "./locale";
import {
	PATTERNS,
	type Paper,
	paperOf,
	paperOfBlock,
	paperSchema,
	TYPE,
} from "./schema";

const isPaper = ({ type }: Block) => type === TYPE;

/** What each editor's document has, to put it back: see `onChange`. */
const kept = new WeakMap<object, Block[]>();

/** Change what is behind the text: one step to undo. "none" is a blank page. */
export function setPaper(editor: Editor, paper: Paper) {
	const blocks = editor.getBlocks();
	if (paperOf(blocks) === paper) return;
	const id =
		blocks.find(isPaper)?.id ??
		`paper${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
	const rest = blocks.filter((block) => !isPaper(block));
	kept.delete(editor.store);
	editor.store.commit(
		paper === "none"
			? rest
			: // Last: the first block looks different from the others, and in
				// Markdown it is out of the way there.
				[...rest, { id, type: TYPE, props: { pattern: paper } }],
	);
}

/** In a comparison, where there is no page to show it on: in words. */
function draw(el: HTMLElement, first: BlockContext) {
	const note = document.createElement("div");
	note.className = "yp-note";
	note.dataset.floatBox = "";
	el.append(note);
	const show = ({ block, was, side, editor: { t } }: BlockContext) => {
		const name = (of: Block) => t(`paper.${paperOfBlock(of)}`);
		const paper =
			was && side === "before"
				? name(was)
				: was && !side
					? `${name(was)} → ${name(block)}`
					: name(block);
		note.textContent = t("paper.is", { paper });
	};
	show(first);
	return { update: show };
}

export type PaperPlugin = ReturnType<typeof paperPlugin>;

/**
 * ```ts
 * createEditor("#editor", { plugins: [paperPlugin()] });
 * ```
 */
export function paperPlugin() {
	/** It is chosen in the settings: in the text there is nothing to see of it. */
	const hide = (editor: Editor) => {
		const blocks = editor.getBlocks().filter(isPaper);
		kept.set(editor.store, blocks);
		editor.setHidden(
			TYPE,
			blocks.map(({ id }) => id),
		);
	};
	return {
		name: TYPE,
		messages,
		blocks: [
			{
				type: TYPE,
				schema: paperSchema,
				slash: false as const,
				render: draw,
				compare: draw,
			},
		],
		settings: [
			{
				label: "paper.title",
				visible: (editor: Editor) => !editor.isReadOnly(),
				choices: (["none", ...PATTERNS] as const).map((value) => ({
					value,
					label: `paper.${value}`,
				})),
				value: (editor: Editor): string => paperOf(editor.getBlocks()),
				choose: (editor: Editor, value: string) =>
					setPaper(editor, value as Paper),
			},
		],
		setup: hide,
		onChange({ origin, blockIds }: Change, editor: Editor) {
			const before = kept.get(editor.store) ?? [];
			// Writing: a long document is not gone through with every key.
			if (
				blockIds?.every((id) => {
					const block = editor.getBlock(id);
					return block && !isPaper(block);
				})
			)
				return;
			// Everything was selected and deleted, and nobody saw that this was among
			// it. It goes in the settings, in the source, or with the document.
			if (origin === "edit" && before.length) {
				const blocks = editor.getBlocks();
				if (!blocks.some(isPaper))
					return editor.store.commit([...blocks, ...before], {
						history: false,
					});
			}
			hide(editor);
		},
		/** The page it is pasted into has its own. */
		transformPasted: <B extends { type: string }>(blocks: B[]) =>
			blocks.some(({ type }) => type === TYPE)
				? blocks.filter(({ type }) => type !== TYPE)
				: blocks,
		/** All of the document was copied: this is nothing to read elsewhere. */
		transformCopied: <C extends { text: string }>(
			copied: C,
			blocks: readonly { type: string }[],
		): C =>
			blocks.some(({ type }) => type === TYPE)
				? {
						...copied,
						text: copied.text.replace(
							/\n*^```block:paper\n[\s\S]*?\n```$/gm,
							"",
						),
					}
				: copied,
	};
}
