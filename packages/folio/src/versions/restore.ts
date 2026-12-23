import { clone } from "../model/clone";
import {
	concatRuns,
	deleteRange,
	insertText,
	MARK_ORDER,
	normalize,
	sliceRuns,
	textOf,
} from "../model/inline";
import type { Block, BlockProps, MarkKey, Marks, Run } from "../model/types";
import { canonicalJson } from "./canonical";
import type { BlockChange } from "./diff";
import { diffText } from "./inlineDiff";

type MarkOp = {
	kind: "mark";
	id: string;
	field: "text";
	from: number;
	to: number;
	key: MarkKey;
	value: Marks[MarkKey] | null;
};

/**
 * Restore operations apply in order. Text positions are UTF-16 offsets in the
 * current field. A null block anchor places blocks at the start.
 */
export type RestoreOp =
	| { kind: "insertBlocks"; after: string | null; blocks: Block[] }
	| { kind: "deleteBlocks"; ids: string[] }
	| { kind: "moveBlocks"; ids: string[]; after: string | null }
	| {
			kind: "insertText";
			id: string;
			field: "text" | "code";
			at: number;
			text: string;
			marks?: Marks;
	  }
	| {
			kind: "deleteText";
			id: string;
			field: "text" | "code";
			from: number;
			to: number;
	  }
	| MarkOp
	| {
			kind: "setProps";
			id: string;
			patch: BlockProps;
			/** Explicit deletion preserves the meaning of null-valued props. */
			remove: string[];
	  }
	| {
			kind: "setType";
			id: string;
			type: string;
			/** When supplied, ensure inline content exists or remove the field. */
			content?: boolean;
	  };

interface BlockNode {
	block: Block;
	previous: BlockNode | null;
	next: BlockNode | null;
}

/** Track positions by ID while inserting, deleting or moving blocks. */
class BlockOrder {
	private first: BlockNode | null = null;
	private readonly byId = new Map<string, BlockNode>();

	constructor(blocks: readonly Block[]) {
		let previous: BlockNode | null = null;
		for (const block of blocks) previous = this.insert(block, previous);
	}

	get(id: string): BlockNode | undefined {
		return this.byId.get(id);
	}

	insert(block: Block, after: BlockNode | null): BlockNode {
		const node = { block, previous: null, next: null };
		this.attach(node, after);
		this.byId.set(block.id, node);
		return node;
	}

	delete(id: string): void {
		const node = this.byId.get(id);
		if (!node) return;
		this.detach(node);
		this.byId.delete(id);
	}

	move(node: BlockNode, after: BlockNode | null): boolean {
		if (node === after || node.previous === after) return false;
		this.detach(node);
		this.attach(node, after);
		return true;
	}

	blocks(): Block[] {
		const blocks: Block[] = [];
		for (let node = this.first; node; node = node.next) blocks.push(node.block);
		return blocks;
	}

	private detach(node: BlockNode): void {
		if (node.previous) node.previous.next = node.next;
		else this.first = node.next;
		if (node.next) node.next.previous = node.previous;
	}

	private attach(node: BlockNode, after: BlockNode | null): void {
		node.previous = after;
		node.next = after ? after.next : this.first;
		if (node.next) node.next.previous = node;
		if (after) after.next = node;
		else this.first = node;
	}
}

class RunCursor {
	private index = 0;
	private offset = 0;

	constructor(private readonly runs: Run[]) {}

	get marks(): Marks | undefined {
		return this.runs[this.index].marks;
	}

	get remaining(): number {
		return this.runs[this.index].text.length - this.offset;
	}

	advance(length: number): void {
		while (length > 0) {
			const remaining = this.remaining;
			if (length < remaining) {
				this.offset += length;
				return;
			}
			length -= remaining;
			this.index++;
			this.offset = 0;
		}
	}
}

function planInline(
	id: string,
	before: Run[],
	after: Run[],
	plan: RestoreOp[],
): void {
	const source = normalize(before);
	const target = normalize(after);
	const previous = new RunCursor(source);
	const next = new RunCursor(target);
	const markOps: MarkOp[] = [];
	const lastMark = new Map<MarkKey, MarkOp>();
	let at = 0;

	for (const edit of diffText(textOf(source), textOf(target))) {
		const length = edit.text.length;
		if (edit.kind === "delete") {
			plan.push({
				kind: "deleteText",
				id,
				field: "text",
				from: at,
				to: at + length,
			});
			previous.advance(length);
			continue;
		}
		for (let offset = 0; offset < length; ) {
			let count = Math.min(length - offset, next.remaining);
			if (edit.kind === "insert") {
				const text = edit.text.slice(offset, offset + count);
				const marks = next.marks;
				plan.push({
					kind: "insertText",
					id,
					field: "text",
					at,
					text,
					...(marks && { marks }),
				});
			} else {
				count = Math.min(count, previous.remaining);
				for (const key of MARK_ORDER) {
					const value = next.marks?.[key] ?? null;
					if ((previous.marks?.[key] ?? null) === value) continue;
					const last = lastMark.get(key);
					if (last?.to === at && last.value === value) {
						last.to += count;
					} else {
						const op: MarkOp = {
							kind: "mark",
							id,
							field: "text",
							from: at,
							to: at + count,
							key,
							value,
						};
						markOps.push(op);
						lastMark.set(key, op);
					}
				}
				previous.advance(count);
			}
			next.advance(count);
			at += count;
			offset += count;
		}
	}
	// Apply formatting at final offsets, after all the text edits.
	for (const op of markOps) plan.push(op);
}

function planCode(
	id: string,
	before: string,
	after: string,
	plan: RestoreOp[],
): void {
	let at = 0;
	for (const edit of diffText(before, after)) {
		if (edit.kind === "delete") {
			plan.push({
				kind: "deleteText",
				id,
				field: "code",
				from: at,
				to: at + edit.text.length,
			});
			continue;
		}
		if (edit.kind === "insert") {
			plan.push({ kind: "insertText", id, field: "code", at, text: edit.text });
		}
		at += edit.text.length;
	}
}

function planBlock(before: Block, after: Block, plan: RestoreOp[]): void {
	const id = after.id;
	const hasContent = after.content !== undefined;
	const contentChanged = (before.content !== undefined) !== hasContent;
	const removeContent = contentChanged && !hasContent;
	const typeOp: RestoreOp | undefined =
		before.type !== after.type || contentChanged
			? {
					kind: "setType",
					id,
					type: after.type,
					...(contentChanged && { content: hasContent }),
				}
			: undefined;
	if (typeOp && !removeContent) plan.push(typeOp);
	if (before.content !== after.content) {
		planInline(id, before.content ?? [], after.content ?? [], plan);
	}
	if (typeOp && removeContent) plan.push(typeOp);

	const beforeCode = before.props.code;
	const afterCode = after.type === "code" ? after.props.code : undefined;
	// An empty newly introduced code field needs an explicit property value.
	const editCode =
		typeof afterCode === "string" &&
		(typeof beforeCode === "string" || afterCode.length > 0);
	if (editCode) {
		planCode(
			id,
			typeof beforeCode === "string" ? beforeCode : "",
			afterCode,
			plan,
		);
	}

	const remove = Object.keys(before.props).filter(
		(key) => !Object.hasOwn(after.props, key) || after.props[key] === undefined,
	);
	const entries = Object.entries(after.props).filter(([key, value]) => {
		if (value === undefined || (key === "code" && editCode)) return false;
		const previous = Object.hasOwn(before.props, key)
			? before.props[key]
			: undefined;
		return (
			previous !== value &&
			(previous === undefined ||
				canonicalJson(previous) !== canonicalJson(value))
		);
	});
	// Table rows are atomic here because the snapshot has positional cells and
	// the transaction vocabulary addresses cells by stable row and column IDs.
	if (entries.length || remove.length) {
		plan.push({
			kind: "setProps",
			id,
			patch: clone(Object.fromEntries(entries)),
			remove,
		});
	}
}

/** Plan a forward edit from `current` to `target` for the selected diff entries. */
export function createRestorePlan(
	current: readonly Block[],
	target: readonly Block[],
	changes: readonly BlockChange[],
	selected?: (change: BlockChange) => boolean,
): RestoreOp[] {
	const deleted: string[] = [];
	const byTarget = new Map<string, Exclude<BlockChange, { kind: "removed" }>>();
	for (const change of changes) {
		if (selected && !selected(change)) continue;
		if (change.kind === "removed") {
			deleted.push(change.before.id);
		} else {
			byTarget.set(change.after.id, change);
			if (change.kind !== "added" && change.before.id !== change.after.id) {
				deleted.push(change.before.id);
			}
		}
	}
	if (!byTarget.size) {
		return deleted.length ? [{ kind: "deleteBlocks", ids: deleted }] : [];
	}

	const order = new BlockOrder(current);
	const plan: RestoreOp[] = [];
	if (deleted.length) {
		plan.push({ kind: "deleteBlocks", ids: deleted });
		for (const id of deleted) order.delete(id);
	}
	let anchor: BlockNode | null = null;
	for (const block of target) {
		const change = byTarget.get(block.id);
		let node: BlockNode | undefined = order.get(block.id);
		const after = anchor?.block.id ?? null;
		if (change && !node) {
			// Fallback matches with different IDs revive the target identity.
			node = order.insert(block, anchor);
			plan.push({
				kind: "insertBlocks",
				after,
				blocks: [clone(block)],
			});
		} else if (change && node) {
			const move =
				change.kind === "moved" || (change.kind === "modified" && change.moved);
			if (move && order.move(node, anchor)) {
				plan.push({ kind: "moveBlocks", ids: [block.id], after });
			}
			if (change.kind === "modified") planBlock(node.block, block, plan);
		}
		if (node) anchor = node;
	}
	return plan;
}

function applyBlockOp(
	block: Block,
	op: Exclude<
		RestoreOp,
		{ kind: "insertBlocks" | "deleteBlocks" | "moveBlocks" }
	>,
): Block {
	switch (op.kind) {
		case "setType": {
			const next = { ...block, type: op.type };
			if (op.content === true) next.content ??= [];
			if (op.content === false) delete next.content;
			return next;
		}
		case "setProps": {
			const props = { ...block.props, ...op.patch };
			for (const key of op.remove) delete props[key];
			return { ...block, props };
		}
		case "insertText":
			if (op.field === "text") {
				return {
					...block,
					content: insertText(block.content ?? [], op.at, op.text, op.marks),
				};
			}
			break;
		case "deleteText":
			if (op.field === "text") {
				return {
					...block,
					content: deleteRange(block.content ?? [], op.from, op.to),
				};
			}
			break;
		case "mark": {
			const runs = block.content ?? [];
			const middle = sliceRuns(runs, op.from, op.to).map((run) => {
				const marks = { ...run.marks };
				if (op.value === null) delete marks[op.key];
				else Object.assign(marks, { [op.key]: op.value });
				return { text: run.text, marks };
			});
			return {
				...block,
				content: concatRuns(
					sliceRuns(runs, 0, op.from),
					middle,
					sliceRuns(runs, op.to),
				),
			};
		}
	}
	const code = typeof block.props.code === "string" ? block.props.code : "";
	const next =
		op.kind === "insertText"
			? code.slice(0, op.at) + op.text + code.slice(op.at)
			: code.slice(0, op.from) + code.slice(op.to);
	return { ...block, props: { ...block.props, code: next } };
}

/** Apply a restore plan to an independent copy of the resulting snapshot. */
export function applyRestorePlan(
	current: readonly Block[],
	plan: readonly RestoreOp[],
): Block[] {
	const order = new BlockOrder(current);
	for (const op of plan) {
		switch (op.kind) {
			case "deleteBlocks":
				for (const id of op.ids) order.delete(id);
				break;
			case "insertBlocks": {
				let after = op.after === null ? null : (order.get(op.after) ?? null);
				for (const block of op.blocks) after = order.insert(block, after);
				break;
			}
			case "moveBlocks": {
				let after = op.after === null ? null : (order.get(op.after) ?? null);
				for (const id of op.ids) {
					const node = order.get(id);
					if (!node) continue;
					order.move(node, after);
					after = node;
				}
				break;
			}
			default: {
				const node = order.get(op.id);
				if (node) node.block = applyBlockOp(node.block, op);
				break;
			}
		}
	}
	return clone(order.blocks());
}
