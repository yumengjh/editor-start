/** Takes a Word file into the editor. */
import type { DocEditor } from "./editor";
import { fromDocx, type LeftOut } from "./fromDocx";
import { OldWord } from "./office";
import type { DocumentState } from "./state";
import { isBlank, isEmpty } from "./types";

/**
 * Into an empty document, or with `replace` in place of what is there: all of
 * it, with its styles and its paper. Otherwise behind what is there, in the
 * styles that the document has. One step to undo.
 */
export async function readWord(
	editor: DocEditor,
	state: DocumentState,
	file: File,
	replace: boolean,
): Promise<ReadonlyMap<LeftOut, number>> {
	const bytes = new Uint8Array(await file.arrayBuffer());
	if (bytes[0] === 0xd0 && bytes[1] === 0xcf) throw new OldWord();
	const stamp = Date.now().toString(36);
	let n = 0;
	const found = fromDocx(
		bytes,
		state.words,
		() => `w${stamp}${(n++).toString(36).padStart(4, "0")}`,
	);
	const { left, settings } = found;
	const stored = new Map<string, string>();
	// A few at a time: a host may send each of them somewhere.
	const waiting = [...found.pictures];
	const work = async () => {
		for (let next = waiting.shift(); next; next = waiting.shift()) {
			const [src, { bytes, type, name }] = next;
			try {
				stored.set(
					src,
					await editor.storeImage(new File([bytes], name, { type })),
				);
			} catch (error) {
				console.error("[document]", error);
			}
		}
	};
	await Promise.all([work(), work(), work(), work()]);
	const blocks = found.blocks.flatMap((block) => {
		if (block.type !== "image" || !found.pictures.has(block.props.src))
			return block;
		const src = stored.get(block.props.src);
		if (src) return { ...block, props: { ...block.props, src } };
		left.set("image", (left.get("image") ?? 0) + 1);
		return [];
	});
	const old = editor.getBlocks();
	if (replace || isBlank(old)) state.replace(blocks, settings);
	else {
		const last = old.at(-1);
		editor.store.commit([
			...(last && isEmpty(last) ? old.slice(0, -1) : old),
			...blocks,
		]);
	}
	const [first] = blocks;
	if (first)
		requestAnimationFrame(() => editor.scrollToBlock(first.id, "start"));
	return left;
}
