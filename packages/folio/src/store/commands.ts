import { serializeHtml, serializeMarkdown } from "../markdown";
import { clone } from "../model/clone";
import {
	concatRuns,
	deleteRange,
	lengthOf,
	sizeAt,
	sliceRuns,
	textOf,
} from "../model/inline";
import {
	createBlock,
	floats,
	getSchema,
	hasContent,
	indentOf,
	newId,
	splitExtended,
} from "../model/schema";
import { withBorders } from "../model/table";
import type { Block, BlockProps, FocusPosition, Run } from "../model/types";
import type { BlockChange } from "../options";
import type { CommitOptions, EditorStore } from "./store";

export const BLOCKS_MIME = "application/x-folio-blocks";

function isText(block?: Block) {
	return Boolean(block && hasContent(block));
}

/** Carry indentation over when converting between indentable types. */
function propsFor(type: string, from: Block, extra?: BlockProps): BlockProps {
	const schema = getSchema(type);
	const props: BlockProps = { ...(schema?.defaults() ?? {}), ...extra };
	if (schema?.indentable && getSchema(from.type)?.indentable) {
		props.indent = indentOf(from);
	}
	// Alignment and line height stay with the text.
	if (schema?.content && from.content) {
		if (from.props.align) props.align = from.props.align;
		if (from.props.lineHeight) props.lineHeight = from.props.lineHeight;
	}
	return props;
}

/** Convert a block to another type, keeping its text where possible. */
export function convertBlock(
	block: Block,
	type: string,
	extra?: BlockProps,
): Block | null {
	const schema = getSchema(type);
	if (!schema) return null;
	if (schema.content) {
		const content =
			block.content ??
			(block.type === "code" ? [{ text: String(block.props.code ?? "") }] : []);
		return { id: block.id, type, props: propsFor(type, block, extra), content };
	}
	if (type === "code") {
		return {
			id: block.id,
			type,
			props: { ...schema.defaults(), ...extra, code: textOf(block.content) },
		};
	}
	return { id: block.id, type, props: { ...schema.defaults(), ...extra } };
}

export function turnInto(
	store: EditorStore,
	id: string,
	type: string,
	extra?: BlockProps,
	focus: FocusPosition = "end",
) {
	const block = store.get(id);
	const next = block && convertBlock(block, type, extra);
	if (!next) return;
	store.update(id, () => next, { focus: { blockId: id, position: focus } });
}

/** Whether a block already is `type` (and matches `extra`, e.g. the heading level). */
export function isBlockOfType(block: Block, type: string, extra?: BlockProps) {
	if (block.type !== type) return false;
	return Object.entries(extra ?? {}).every(([k, v]) => block.props[k] === v);
}

/**
 * Blocks the formatting toolbar acts on: the selected blocks, the blocks a
 * text selection touches, or the block being edited.
 */
export function targetBlockIds(store: EditorStore): string[] {
	const bounds = store.selectionBounds();
	if (bounds)
		return store.state.blocks
			.slice(bounds.start, bounds.end + 1)
			.map((b) => b.id);
	const id = store.state.activeId ?? store.lastActiveId;
	return id && store.get(id) ? [id] : [];
}

/** Those of `ids` that can become another kind of text block. */
export function convertibleIds(store: EditorStore, ids: string[]) {
	return ids.filter((id) => {
		const b = store.get(id);
		return b && (hasContent(b) || b.type === "code");
	});
}

/**
 * Toolbar "block type" action: convert the target blocks. When they all
 * already have that type, toggle back to paragraphs.
 */
export function setBlocksType(
	store: EditorStore,
	type: string,
	extra?: BlockProps,
) {
	const ids = convertibleIds(store, targetBlockIds(store));
	if (!ids.length) return;
	const set = new Set(ids);
	const all = ids.every((id) => {
		const b = store.get(id);
		return b && isBlockOfType(b, type, extra);
	});
	const [toType, toProps] =
		all && type !== "paragraph" ? ["paragraph", {}] : [type, extra];
	const first = store.get(ids[0]);
	const blocks = store.state.blocks.map((b) =>
		set.has(b.id) ? (convertBlock(b, toType, toProps) ?? b) : b,
	);
	// Keep the caret where it is when the same editable survives the change.
	const editableKept =
		typeof document !== "undefined" &&
		Boolean(document.activeElement?.closest?.(`[data-block-id="${ids[0]}"]`)) &&
		toType !== "code" &&
		first?.type !== "code";
	store.commit(blocks, {
		focus:
			store.state.selection || editableKept
				? undefined
				: { blockId: ids[0], position: "end" },
	});
}

/** The props of a block that someone puts in: a table has the lines that the settings say. */
export function chosenProps(
	store: EditorStore,
	type: string,
	props?: BlockProps,
): BlockProps | undefined {
	if (type !== "table") return props;
	const lines = Object.entries(withBorders(store.state.settings.tableBorders));
	return {
		...(props ?? getSchema(type)?.defaults()),
		...Object.fromEntries(lines.filter(([, value]) => value !== undefined)),
	};
}

/** Toolbar insert action: put a new block after the block being edited. Returns its id. */
export function insertBlock(
	store: EditorStore,
	type: string,
	props?: BlockProps,
) {
	const ids = targetBlockIds(store);
	const anchorId = ids[ids.length - 1] ?? store.state.blocks.at(-1)?.id ?? null;
	const anchor = anchorId ? store.get(anchorId) : undefined;
	const created = createBlock(type, clone(props ?? {}));
	const replace =
		anchor?.type === "paragraph" && lengthOf(anchor.content) === 0;
	const index = anchor ? store.indexOf(anchor.id) : store.state.blocks.length;
	const inserted: Block[] = [created];
	let focusId = created.id;
	if (type === "divider") {
		const para = createBlock("paragraph");
		inserted.push(para);
		focusId = para.id;
	}
	store.clearSelection();
	store.splice(replace ? index : index + 1, replace ? 1 : 0, inserted, {
		focus: { blockId: focusId, position: "start" },
	});
	return created.id;
}

/** The size text begins with in an empty list item, where one goes on from another. */
export function startSizeOf(store: EditorStore, block: Block) {
	return getSchema(block.type)?.continueOnEnter && !lengthOf(block.content)
		? store.startSizes.get(block.id)
		: undefined;
}

/** Enter: split a text block at the selection. */
export function splitBlock(
	store: EditorStore,
	id: string,
	start: number,
	end: number,
) {
	const block = store.get(id);
	if (!block?.content) return;
	const schema = getSchema(block.type);
	const runs = block.content;
	const len = lengthOf(runs);

	// Enter in an empty list item: outdent, then leave the list.
	if (len === 0 && schema?.exitOnEmptyEnter) {
		if (indentOf(block) > 0) return indent(store, id, -1);
		return turnInto(store, id, "paragraph", {}, "start");
	}

	const before = sliceRuns(runs, 0, start);
	const after = sliceRuns(runs, end);
	const size = len ? sizeAt(runs, start) : startSizeOf(store, block);
	/** The next item is written in the same size, though it has no text yet. */
	const goOn = (item: Block) => {
		if (schema?.continueOnEnter && size) store.startSizes.set(item.id, size);
	};

	// Caret at the very start of a non-empty block: open a line above.
	if (start === 0 && end === 0 && len > 0) {
		const above = createBlock(
			schema?.continueOnEnter ? block.type : "paragraph",
			schema?.continueOnEnter ? propsFor(block.type, block) : {},
		);
		if (block.type === "todo") above.props.checked = false;
		goOn(above);
		store.splice(store.indexOf(id), 0, [splitExtended(above, block)], {
			focus: { blockId: id, position: "start" },
		});
		return;
	}

	const type = schema?.continueOnEnter ? block.type : "paragraph";
	const created = createBlock(type, propsFor(type, block), after);
	if (type === "todo") created.props.checked = false;
	if (type === "numbered") delete created.props.start;
	goOn(created);
	const index = store.indexOf(id);
	const next = splitExtended(created, block);
	store.splice(index, 1, [{ ...block, content: before }, next], {
		focus: { blockId: created.id, position: "start" },
	});
}

/** The next block up or down that is part of the text's order. */
function neighbour(store: EditorStore, id: string, dir: -1 | 1) {
	const { blocks } = store.state;
	let index = store.indexOf(id) + dir;
	while (floats(blocks[index]) || store.isHidden(blocks[index]?.id))
		index += dir;
	return blocks[index] as Block | undefined;
}

/** Backspace at offset 0. */
export function backspaceAtStart(store: EditorStore, id: string) {
	const block = store.get(id);
	if (!block) return;
	if (getSchema(block.type)?.indentable && indentOf(block) > 0) {
		return indent(store, id, -1, "start");
	}
	if (block.type !== "paragraph") {
		return turnInto(store, id, "paragraph", {}, "start");
	}
	const prev = neighbour(store, id, -1);
	if (!prev) return;
	if (!isText(prev)) {
		// Previous block is a divider / image / …: delete an empty line,
		// otherwise select that block.
		if (lengthOf(block.content) === 0) {
			store.remove([id], { focus: { blockId: prev.id, position: "end" } });
		} else {
			store.select([prev.id]);
		}
		return;
	}
	mergeInto(store, prev.id, id);
}

/** Delete at the end of a block: pull the next block in. */
export function deleteAtEnd(store: EditorStore, id: string) {
	const next = neighbour(store, id, 1);
	if (!next) return;
	if (!isText(next)) {
		store.select([next.id]);
		return;
	}
	mergeInto(store, id, next.id);
}

function mergeInto(store: EditorStore, targetId: string, sourceId: string) {
	const target = store.get(targetId);
	const source = store.get(sourceId);
	if (!target?.content || !source) return;
	const offset = lengthOf(target.content);
	const content = concatRuns(target.content, source.content ?? []);
	const blocks = store.state.blocks
		.filter((b) => b.id !== sourceId)
		.map((b) => (b.id === targetId ? { ...b, content } : b));
	store.commit(blocks, { focus: { blockId: targetId, position: offset } });
}

const MAX_TEXT_INDENT = 8;

export function indent(
	store: EditorStore,
	id: string,
	delta: number,
	focus?: FocusPosition,
) {
	const ids = new Set(store.state.selection ? targetBlockIds(store) : [id]);
	const blocks = store.state.blocks.map((b, i, all) => {
		const schema = getSchema(b.type);
		if (!ids.has(b.id) || !schema?.indentable) return b;
		const prev = all[i - 1];
		// List items nest at most one level below the item above; text indents freely.
		const max = schema.list
			? prev && getSchema(prev.type)?.list
				? indentOf(prev) + 1
				: 0
			: MAX_TEXT_INDENT;
		const value = Math.max(0, Math.min(max, indentOf(b) + delta));
		return value === indentOf(b)
			? b
			: { ...b, props: { ...b.props, indent: value } };
	});
	if (blocks.every((b, i) => b === store.state.blocks[i])) return;
	const caret = store.caret?.blockId === id ? store.caret.position : "end";
	store.commit(blocks, {
		focus: store.state.selection
			? undefined
			: { blockId: id, position: focus ?? caret },
	});
}

/** Move to the previous / next block, keeping the caret's x position. */
export function focusSibling(
	store: EditorStore,
	id: string,
	dir: -1 | 1,
	position?: FocusPosition,
) {
	const target = neighbour(store, id, dir);
	if (!target) return false;
	store.focus(target.id, position ?? (dir < 0 ? "end" : "start"));
	return true;
}

export function deleteBlocks(store: EditorStore, ids: string[]) {
	if (!ids.length) return;
	const first = store.indexOf(ids[0]);
	const removed = new Set(ids);
	const remaining = store.state.blocks.filter((b) => !removed.has(b.id));
	if (!remaining.length) {
		const fresh = createBlock("paragraph");
		store.commit([fresh], { focus: { blockId: fresh.id, position: "start" } });
		store.clearSelection();
		return;
	}
	const target = shownNear(store, remaining, first);
	if (target)
		store.commit(remaining, { focus: { blockId: target.id, position: "end" } });
	else {
		const fresh = createBlock("paragraph");
		store.commit([...remaining, fresh], {
			focus: { blockId: fresh.id, position: "start" },
		});
	}
	store.clearSelection();
}

/**
 * Where to go on after a deletion at `index`: before it, else behind it, and
 * never into what is hidden, where the next deletion would take that unseen.
 */
function shownNear(store: EditorStore, blocks: Block[], index: number) {
	for (let i = Math.min(index, blocks.length) - 1; i >= 0; i--)
		if (!store.isHidden(blocks[i].id)) return blocks[i];
	return blocks.slice(index).find(({ id }) => !store.isHidden(id));
}

/** Delete the block-selected range without listing its ids. */
export function deleteSelectedBlocks(store: EditorStore) {
	const range = store.blockRange();
	if (!range) return;
	const { start, end } = range;
	const blocks = store.state.blocks;
	if (start === 0 && end === blocks.length - 1) {
		const fresh = createBlock("paragraph");
		store.splice(0, blocks.length, [fresh], {
			focus: { blockId: fresh.id, position: "start" },
		});
	} else {
		const count = end - start + 1;
		const rest = [...blocks.slice(0, start), ...blocks.slice(end + 1)];
		const target = shownNear(store, rest, start);
		if (target)
			store.splice(start, count, [], {
				focus: { blockId: target.id, position: "end" },
			});
		else {
			const fresh = createBlock("paragraph");
			store.splice(start, count, [fresh], {
				focus: { blockId: fresh.id, position: "start" },
			});
		}
	}
	store.clearSelection();
}

/** With `select` off the caret stays where it is, as while writing on a phone. */
export function duplicateBlocks(
	store: EditorStore,
	ids: string[],
	select = true,
) {
	if (!ids.length) return;
	const set = new Set(ids);
	const copies: Block[] = [];
	const blocks: Block[] = [];
	const source = store.state.blocks;
	let last = source.length - 1;
	while (last >= 0 && !set.has(source[last].id)) last--;
	for (let i = 0; i < source.length; i++) {
		const b = source[i];
		blocks.push(b);
		if (set.has(b.id)) copies.push({ ...clone(b), id: newId() });
		if (i === last) for (const copy of copies) blocks.push(copy);
	}
	store.commit(blocks);
	if (select) store.select(copies.map((c) => c.id));
}

export function moveBy(store: EditorStore, ids: string[], dir: -1 | 1) {
	const indices = ids.map((id) => store.indexOf(id)).sort((a, b) => a - b);
	if (!indices.length) return;
	const first = indices[0];
	const last = indices[indices.length - 1];
	const { blocks } = store.state;
	// Past what is hidden, up to where something can be seen to change.
	let next = dir < 0 ? first - 1 : last + 1;
	while (store.isHidden(blocks[next]?.id)) next += dir;
	if (!blocks[next]) return;
	const caret = store.caret;
	store.move(ids, dir < 0 ? next : next + 1, {
		focus:
			caret && ids.includes(caret.blockId) && !store.state.selection
				? caret
				: undefined,
	});
}

/** Insert pasted blocks at a caret inside a text block. */
export function insertBlocksAt(
	store: EditorStore,
	id: string,
	start: number,
	end: number,
	inserted: Block[],
	/** Goes in first, as an undo step of its own: undo brings it back. */
	plain?: Block[],
) {
	const block = store.get(id);
	if (!block?.content || !inserted.length) return;
	const index = store.indexOf(id);
	let count = 1;
	for (const blocks of plain?.length ? [plain, inserted] : [inserted]) {
		const { out, focus } = mergeBlocks(
			block,
			block.content,
			start,
			end,
			blocks,
		);
		store.splice(index, count, out, { focus });
		count = out.length;
	}
}

/** The blocks that `block` becomes when `inserted` goes in at a range of its text. */
function mergeBlocks(
	block: Block,
	content: Run[],
	start: number,
	end: number,
	inserted: Block[],
): { out: Block[]; focus: { blockId: string; position: FocusPosition } } {
	const runs = deleteRange(content, start, end);
	const before = sliceRuns(runs, 0, start);
	const after = sliceRuns(runs, start);
	const items = inserted.map((b) => ({ ...b, id: newId() }));
	const out: Block[] = [];
	const first = items[0];
	// A heading, list or quote pasted after text stays one.
	const separate =
		block.type === "paragraph" &&
		first.type !== "paragraph" &&
		items.length > 1;
	// Merge the first pasted text block into the current line.
	if (
		first.content &&
		!separate &&
		(lengthOf(before) > 0 || block.type !== "paragraph")
	) {
		// Headings have one line.
		const text =
			block.type === "heading"
				? first.content.map((r) => ({ ...r, text: r.text.replace(/\n/g, " ") }))
				: first.content;
		out.push({ ...block, content: concatRuns(before, text) });
		items.shift();
	} else if (lengthOf(before) > 0 || !items.length) {
		out.push({ ...block, content: before });
	} else if (first.content && block.type === "paragraph") {
		out.push({ ...first, id: block.id });
		items.shift();
	}
	out.push(...items);
	let focusId: string;
	let position: FocusPosition = "end";
	const tail = out[out.length - 1];
	if (lengthOf(after) > 0) {
		if (tail?.content) {
			position = lengthOf(tail.content);
			out[out.length - 1] = {
				...tail,
				content: concatRuns(tail.content, after),
			};
			focusId = tail.id;
		} else {
			const rest = createBlock("paragraph", {}, after);
			out.push(rest);
			focusId = rest.id;
			position = "start";
		}
	} else {
		focusId = tail.id;
	}
	return { out, focus: { blockId: focusId, position } };
}

/** Text in a block that the caret is in, from `from` to `to`. */
export function textRange(runs: Run[] | undefined, from: number, to: number) {
	return textOf(sliceRuns(runs ?? [], from, to));
}

/** Blocks in every format that is copied, by MIME type. */
export function clipboardData(
	store: EditorStore,
	blocks: Block[],
	plain = serializeMarkdown(blocks).trimEnd(),
): Record<string, string> {
	const { text, html } = store.forCopy(
		{ text: plain, html: serializeHtml(store.forHtml(blocks)) },
		blocks,
	);
	return {
		"text/plain": text,
		"text/html": html,
		[BLOCKS_MIME]: JSON.stringify(blocks),
	};
}

export function writeBlocksToClipboard(
	store: EditorStore,
	blocks: Block[],
	data: DataTransfer,
) {
	for (const [type, value] of Object.entries(clipboardData(store, blocks)))
		data.setData(type, value);
}

export function selectedBlocks(store: EditorStore): Block[] {
	const range = store.blockRange();
	return range ? store.state.blocks.slice(range.start, range.end + 1) : [];
}

/** Ensure there's an editable paragraph at the end (click below the document). */
export function focusEnd(store: EditorStore) {
	const { blocks } = store.state;
	// What lies over the text may be behind the last of it.
	let at = blocks.length - 1;
	while (floats(blocks[at])) at--;
	const last = blocks[at] as Block | undefined;
	if (last && last.type === "paragraph" && lengthOf(last.content) === 0) {
		store.focus(last.id, "end");
		return;
	}
	const fresh = createBlock("paragraph");
	store.insertAfter(last?.id ?? null, [fresh], {
		focus: { blockId: fresh.id, position: "start" },
	});
}

/**
 * Toolbar alignment / line height: set props on the target text blocks in one
 * undo step. `undefined` removes the prop (back to the default).
 */
export function setBlockStyle(
	store: EditorStore,
	patch: { align?: string | undefined; lineHeight?: number | undefined },
) {
	const ids = new Set(targetBlockIds(store));
	let changed = false;
	const blocks = store.state.blocks.map((b) => {
		if (!ids.has(b.id) || !b.content) return b;
		const props = { ...b.props };
		for (const [key, value] of Object.entries(patch)) {
			if (value === undefined || value === "left") delete props[key];
			else props[key] = value;
		}
		if (JSON.stringify(props) === JSON.stringify(b.props)) return b;
		changed = true;
		return { ...b, props };
	});
	if (!changed) return;
	const caret =
		store.caret && ids.has(store.caret.blockId) ? store.caret : null;
	store.commit(blocks, {
		focus: store.state.selection ? undefined : caret,
	});
}

/** Change several blocks in one undo step; what stays the same is no change. */
export function updateBlocks(
	store: EditorStore,
	ids: readonly string[],
	change: BlockChange | ((block: Block) => BlockChange | null),
	options: CommitOptions = {},
) {
	const wanted = new Set(ids);
	let changed = false;
	const blocks = store.state.blocks.map((block) => {
		if (!wanted.has(block.id)) return block;
		const patch = typeof change === "function" ? change(block) : change;
		if (!patch) return block;
		const { type = block.type, content } = patch;
		const props = { ...patch.props };
		const kept = content && block.content ? { ...block, content } : block;
		let next = type === block.type ? kept : convertBlock(kept, type, props);
		if (!next) return block;
		// One without text becomes one that has some.
		if (content && next.content && !kept.content) next = { ...next, content };
		const all = { ...next.props, ...props };
		for (const key of Object.keys(props))
			if (props[key] === undefined) delete all[key];
		if (next === block && JSON.stringify(all) === JSON.stringify(block.props))
			return block;
		changed = true;
		return { ...next, props: all };
	});
	if (!changed) return;
	// The caret is asked for only where it is: a panel leaves the keyboard alone.
	const { activeId } = store.state;
	const caret =
		activeId && store.caret?.blockId === activeId ? store.caret : undefined;
	store.commit(blocks, { focus: caret, ...options });
}

/* ------------------------------------------------------------------ */
/* Block groups (drag & drop, "add below")                             */
/* ------------------------------------------------------------------ */

/** Index of the last block in `index`'s subtree: the following blocks indented deeper. */
export function subtreeEnd(blocks: Block[], index: number): number {
	if (floats(blocks[index])) return index;
	const base = indentOf(blocks[index]);
	let end = index;
	for (let i = index + 1; i < blocks.length; i++) {
		// What lies over the text between two of them ends nothing.
		if (floats(blocks[i])) continue;
		if (indentOf(blocks[i]) <= base) break;
		end = i;
	}
	return end;
}

/**
 * The contiguous run of blocks a drag from `id` carries: the block (or the
 * selection containing it) plus the children of the last one.
 */
export function dragGroup(store: EditorStore, id: string): [number, number] {
	const blocks = store.state.blocks;
	const range = store.isSelected(id) ? store.blockRange() : null;
	if (range) return [range.start, subtreeEnd(blocks, range.end)];
	const index = store.indexOf(id);
	return [index, subtreeEnd(blocks, index)];
}

/** Largest indent allowed for `block` right after `prev`. */
function maxIndentAfter(block: Block, prev: Block | undefined) {
	const schema = getSchema(block.type);
	if (!schema?.indentable || !prev) return 0;
	if (schema.list) return getSchema(prev.type)?.list ? indentOf(prev) + 1 : 0;
	return indentOf(prev) + 1;
}

/**
 * Move blocks [from, to] so they start at position `at` among the remaining
 * blocks. The group keeps its inner nesting; its base indent is clamped to
 * what the new neighbour allows, and children left behind are re-levelled.
 */
export function moveGroup(
	store: EditorStore,
	from: number,
	to: number,
	at: number,
) {
	const blocks = store.state.blocks;
	const moving = blocks.slice(from, to + 1);
	const rest = [...blocks.slice(0, from), ...blocks.slice(to + 1)];
	const prev = rest[at - 1];
	const base = indentOf(moving[0]);
	const delta = Math.min(base, maxIndentAfter(moving[0], prev)) - base;
	const moved = delta
		? moving.map((b) =>
				getSchema(b.type)?.indentable
					? {
							...b,
							props: { ...b.props, indent: Math.max(0, indentOf(b) + delta) },
						}
					: b,
			)
		: moving;
	const next = [...rest.slice(0, at), ...moved, ...rest.slice(at)];
	// Re-level blocks that now follow a shallower neighbour.
	for (let i = 1; i < next.length; i++) {
		const max = maxIndentAfter(next[i], next[i - 1]);
		if (indentOf(next[i]) > max)
			next[i] = { ...next[i], props: { ...next[i].props, indent: max } };
	}
	if (next.every((b, i) => b === blocks[i])) return false;
	store.commit(next);
	return true;
}

/** Insert a new block after `id`'s subtree (block menu "add below"). */
export function insertBelow(
	store: EditorStore,
	id: string,
	type: string,
	props?: BlockProps,
) {
	const blocks = store.state.blocks;
	const index = store.indexOf(id);
	if (index < 0) return;
	const end = subtreeEnd(blocks, index);
	const block = blocks[index];
	const created = createBlock(type, clone(props ?? {}));
	// A sibling list item keeps the level of the block it was added under.
	if (getSchema(type)?.indentable && getSchema(block.type)?.indentable)
		created.props.indent = indentOf(block);
	const inserted: Block[] = [created];
	let focusId = created.id;
	if (type === "divider") {
		const para = createBlock("paragraph");
		inserted.push(para);
		focusId = para.id;
	}
	store.clearSelection();
	store.splice(end + 1, 0, inserted, {
		focus: { blockId: focusId, position: "start" },
	});
}
