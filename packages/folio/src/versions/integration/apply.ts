import type { Block } from "../../model/types";
import { applyRestorePlan, type RestoreOp } from "../restore";

type BlockOp = Exclude<
	RestoreOp,
	{ kind: "insertBlocks" | "deleteBlocks" | "moveBlocks" }
>;

interface Node {
	block: Block;
	previous: Node | null;
	next: Node | null;
}

function isBlockOp(op: RestoreOp): op is BlockOp {
	return (
		op.kind !== "insertBlocks" &&
		op.kind !== "deleteBlocks" &&
		op.kind !== "moveBlocks"
	);
}

/** Block order as a linked list, so each structural op costs O(1). */
export class BlockOrder {
	private first: Node | null = null;
	private readonly byId = new Map<string, Node>();

	constructor(blocks: readonly Block[]) {
		let previous: Node | null = null;
		for (const block of blocks) previous = this.insert(block, previous);
	}

	get(id: string): Node | undefined {
		return this.byId.get(id);
	}

	get start(): Node | null {
		return this.first;
	}

	/** Walks the list. */
	get end(): Node | null {
		let node = this.first;
		while (node?.next) node = node.next;
		return node;
	}

	insert(block: Block, after: Node | null): Node {
		const node: Node = { block, previous: null, next: null };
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

	move(node: Node, after: Node | null): void {
		if (node === after || node.previous === after) return;
		this.detach(node);
		this.attach(node, after);
	}

	blocks(): Block[] {
		const blocks: Block[] = [];
		for (let node = this.first; node; node = node.next) blocks.push(node.block);
		return blocks;
	}

	private detach(node: Node): void {
		if (node.previous) node.previous.next = node.next;
		else this.first = node.next;
		if (node.next) node.next.previous = node.previous;
	}

	private attach(node: Node, after: Node | null): void {
		node.previous = after;
		node.next = after ? after.next : this.first;
		if (node.next) node.next.previous = node;
		if (after) after.next = node;
		else this.first = node;
	}
}

/**
 * Apply a restore plan to the editor's blocks. Unlike `applyRestorePlan`,
 * which returns an independent deep copy, blocks the plan does not touch keep
 * their identity: the editor re-renders, re-serializes and re-hashes only the
 * blocks the restore changed.
 */
export function applyPlan(
	blocks: readonly Block[],
	plan: readonly RestoreOp[],
): Block[] {
	if (!plan.length) return blocks.slice();
	const order = new BlockOrder(blocks);
	let index = 0;
	while (index < plan.length) {
		const op = plan[index];
		if (op.kind === "deleteBlocks") {
			for (const id of op.ids) order.delete(id);
			index++;
		} else if (op.kind === "insertBlocks") {
			let after = op.after === null ? null : (order.get(op.after) ?? null);
			for (const block of op.blocks) after = order.insert(block, after);
			index++;
		} else if (op.kind === "moveBlocks") {
			let after = op.after === null ? null : (order.get(op.after) ?? null);
			for (const id of op.ids) {
				const node = order.get(id);
				if (!node) continue;
				order.move(node, after);
				after = node;
			}
			index++;
		} else {
			// The ops of one block are consecutive: apply them in one pass, with
			// the reference executor, to a copy of that block only.
			let end = index + 1;
			while (end < plan.length) {
				const next = plan[end];
				if (!isBlockOp(next) || next.id !== op.id) break;
				end++;
			}
			const node = order.get(op.id);
			if (node)
				node.block = applyRestorePlan([node.block], plan.slice(index, end))[0];
			index = end;
		}
	}
	return order.blocks();
}
