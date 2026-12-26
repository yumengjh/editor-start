import { clone } from "../model/clone";
import type { Block } from "../model/types";
import { movedPositions } from "../source/align";
import { canonicalizeBlock, canonicalJson } from "../versions/canonical";
import { BlockOrder } from "../versions/integration/apply";
import { mergeBlock } from "./merge";

/**
 * One block that would change. Without `before` it is new, without `after` it
 * goes, and with both it becomes `after`. Plain data: it can be stored, and
 * decided on later, on another device, after the document moved on.
 */
export interface ReviewChange {
	/** Unique among the changes it comes with. */
	id: string;
	/** Changes of one group are accepted or rejected together, next to each other or not. */
	group: string;
	/**
	 * The same as `group` when they are one only because they are next to each
	 * other. Whoever knows that they belong together gives them another group.
	 */
	loose?: string;
	/** What it is for, in a few words. Shown as plain text. */
	why?: string;
	/**
	 * One of several versions of its block, and what to tell it from the others
	 * by. Those of one set about the same block are to choose from: the user
	 * takes one of them, or none. Each is a group of its own.
	 */
	option?: string;
	/** The block as it was for whoever proposes the change. */
	before?: Block;
	/** The block as it should be. It keeps the id; a new one brings its own. */
	after?: Block;
	/** It also goes to another place. */
	moved?: boolean;
	/**
	 * The blocks it comes after, the nearest first; null is the start of the
	 * document. The first that is still there counts.
	 */
	place: Array<string | null>;
}

export type ReviewKind = "added" | "removed" | "modified" | "moved";

/** What a change comes to in the document as it is now. */
export type ReviewFit =
	/** The block is as it was, or was changed elsewhere and both go together. */
	| { state: "ready" | "adjusted"; before?: Block; after?: Block }
	/** The same words were changed since. */
	| { state: "conflict"; before?: Block; after?: Block; current: Block }
	/** The block to change is no longer there. */
	| { state: "gone"; before?: Block; after?: Block }
	/** The document has it already. */
	| { state: "done" };

/** How many blocks to remember for where a change goes. */
const PLACES = 8;

const keys = new WeakMap<Block, string>();
/** Equal for blocks with the same type, properties and text. */
function contentKey(block: Block): string {
	let key = keys.get(block);
	if (key === undefined) {
		key = canonicalJson(canonicalizeBlock(block));
		keys.set(block, key);
	}
	return key;
}
/** The same content, whether or not it is the same object. */
export const sameBlock = (a: Block, b: Block) =>
	a === b || contentKey(a) === contentKey(b);

export const blockIdOf = (change: ReviewChange): string =>
	((change.before ?? change.after) as Block).id;

export function kindOf(change: ReviewChange): ReviewKind {
	if (!change.before) return "added";
	if (!change.after) return "removed";
	return sameBlock(change.before, change.after) ? "moved" : "modified";
}

/**
 * Of two blocks that changed places either can be the one that moved. When it
 * is known which did, it is that one: the others stay as many as they can, and
 * then those that are known, the one that moved last being the last to stay.
 */
export function movedOf(
	after: readonly Block[],
	beforeAtAfter: Int32Array,
	known: ReadonlySet<string> | undefined,
): Uint8Array | undefined {
	const moved = movedPositions(beforeAtAfter);
	if (!moved || !known?.size) return moved;
	const others = beforeAtAfter.map((before, i) =>
		known.has(after[i].id) ? -1 : before,
	);
	const result = movedPositions(others) ?? new Uint8Array(after.length);
	const at = new Map(after.map((block, i) => [block.id, i]));
	for (let i = 0; i < after.length; i++)
		if (beforeAtAfter[i] >= 0 && others[i] < 0) result[i] = 1;
	/** Where the next one that stays was, that way from here. */
	const next = (from: number, step: 1 | -1) => {
		let i = from + step;
		while (i >= 0 && i < after.length && (result[i] || beforeAtAfter[i] < 0))
			i += step;
		return beforeAtAfter[i];
	};
	for (const id of known) {
		const i = at.get(id);
		if (i === undefined || beforeAtAfter[i] < 0) continue;
		const [one, two] = [next(i, -1) ?? -1, next(i, 1) ?? after.length + 1e9];
		if (one < beforeAtAfter[i] && beforeAtAfter[i] < two) result[i] = 0;
	}
	return result;
}

/**
 * What has to change to get from one state of a document to another, block by
 * block and in the order of the document. Blocks are the same when their ids
 * are (see `keepIds` for a text that was written anew). A changed block is a
 * group of its own; blocks that go, with those that come in their place, are
 * one together.
 */
export function makeChanges(
	before: readonly Block[],
	after: readonly Block[],
	/** Blocks that are known to have moved, by their ids; the last one last. */
	known?: ReadonlySet<string>,
): ReviewChange[] {
	const oldIndex = new Map(before.map((block, i) => [block.id, i]));
	const beforeAtAfter = Int32Array.from(
		after,
		(block) => oldIndex.get(block.id) ?? -1,
	);
	const moved = movedOf(after, beforeAtAfter, known);
	const remaining = new Set(after.map((block) => block.id));
	const changes: ReviewChange[] = [];
	/** Blocks that stay where they are, up to here. */
	const kept: string[] = [];
	let groups = 0;
	let next = 0;
	/** What comes between two blocks that stay. */
	let placed: number[] = [];

	const add = (change: Omit<ReviewChange, "id" | "group">, joins: boolean) => {
		if (!joins) groups++;
		const group = `g${groups}`;
		if (joins) changes[changes.length - 1].loose = group;
		changes.push({
			id: `c${changes.length + 1}`,
			group,
			...(joins && { loose: group }),
			...change,
		});
	};
	const flush = (to: number) => {
		const removed: string[] = [];
		/** New ones that come here before it: with them there, it follows them. */
		const added: string[] = [];
		const place = () => {
			const last = added.slice(-PLACES).reverse();
			const near = removed.slice(-PLACES).reverse();
			const stay = kept.slice(-PLACES).reverse();
			const start = kept.length <= PLACES ? [null] : [];
			return [...last, ...near, ...stay, ...start];
		};
		let joins = false;
		for (; next < to; next++) {
			const block = before[next];
			if (remaining.has(block.id)) continue;
			add({ before: block, place: place() }, joins);
			removed.push(block.id);
			joins = true;
		}
		for (const index of placed) {
			const block = after[index];
			const from = beforeAtAfter[index];
			if (from < 0) {
				add({ after: block, place: place() }, joins);
				added.push(block.id);
				joins = true;
			} else {
				const change = { before: before[from], after: block, moved: true };
				add({ ...change, place: place() }, false);
				joins = false;
			}
		}
		placed = [];
	};
	for (let index = 0; index < after.length; index++) {
		const from = beforeAtAfter[index];
		if (from < 0 || moved?.[index]) {
			placed.push(index);
			continue;
		}
		flush(from);
		const old = before[from];
		const block = after[index];
		if (!sameBlock(old, block)) {
			const stay = kept.slice(-PLACES).reverse();
			const start = kept.length <= PLACES ? [null] : [];
			add({ before: old, after: block, place: [...stay, ...start] }, false);
		}
		kept.push(block.id);
		next = from + 1;
	}
	flush(before.length);
	return changes;
}

/** Which come first of those that put a block somewhere, by the id of the block. */
export interface Placed {
	get(id: string): number | undefined;
}

/** The changes that put a block somewhere, by its id, in order. */
export function placedBy(
	changes: readonly ReviewChange[],
): ReadonlyMap<string, number> {
	const placed = new Map<string, number>();
	changes.forEach((change, i) => {
		if (!change.before || change.moved) placed.set(blockIdOf(change), i);
	});
	return placed;
}

/**
 * The block after which a change goes, among those there are; null for the
 * start and undefined for the end. Blocks that other changes put in the same
 * place keep the order of the changes.
 */
export function placeOf(
	change: ReviewChange,
	placed: Placed,
	order: {
		has(id: string): boolean;
		/** The block after this one, or the first for null. */
		next(id: string | null): string | undefined;
	},
): string | null | undefined {
	const own = blockIdOf(change);
	let anchor = change.place.find(
		(id) => id === null || (id !== own && order.has(id)),
	);
	if (anchor === undefined) return undefined;
	const at = placed.get(own) ?? -1;
	while (true) {
		let next = order.next(anchor);
		if (next === own) next = order.next(next);
		if (next === undefined || (placed.get(next) ?? at) >= at) return anchor;
		anchor = next;
	}
}

/** Compare a change with the document as it is now. */
export function fitChange(
	change: ReviewChange,
	current: Block | undefined,
	/** For a block that moves: it is where it should go already. */
	inPlace = false,
): ReviewFit {
	const { before, after } = change;
	if (!before) return current ? { state: "done" } : { state: "ready", after };
	if (!after) {
		if (!current) return { state: "done" };
		return sameBlock(current, before)
			? { state: "ready", before: current }
			: { state: "conflict", before, current };
	}
	if (!current) return { state: "gone", before, after };
	if (sameBlock(current, after) && (!change.moved || inPlace))
		return { state: "done" };
	// It only goes elsewhere, and is there, whatever was written in it since.
	if (change.moved && inPlace && sameBlock(before, after))
		return { state: "done" };
	if (sameBlock(current, before))
		return { state: "ready", before: current, after };
	const merged = mergeBlock(before, current, after);
	return merged
		? { state: "adjusted", before: current, after: merged }
		: { state: "conflict", before, after, current };
}

/**
 * The document with some of the changes made. Changes that no longer fit are
 * made as they were proposed; leave them out of `chosen` to keep what is there.
 * Blocks nothing happens to stay the same objects.
 */
export function applyChanges(
	blocks: readonly Block[],
	changes: readonly ReviewChange[],
	chosen: (change: ReviewChange) => boolean = () => true,
): Block[] {
	const order = new BlockOrder(blocks);
	const placed = placedBy(changes);
	const lookup = {
		has: (id: string) => order.get(id) !== undefined,
		next: (id: string | null) =>
			(id === null ? order.start : order.get(id)?.next)?.block.id,
	};
	/** After what; the last block when nothing is left to go by. */
	const target = (change: ReviewChange) => {
		const id = placeOf(change, placed, lookup);
		if (id === undefined) return order.end;
		return id === null ? null : (order.get(id) ?? null);
	};
	const chosenOnes = changes.filter(chosen);
	// What is new first: it finds its place by what is about to go.
	for (const change of chosenOnes) {
		const { after } = change;
		if (!after) continue;
		const node = order.get(after.id);
		if (!node) {
			order.insert(clone(after), target(change));
			continue;
		}
		if (!change.before) continue;
		const fit = fitChange(change, node.block);
		if (fit.state !== "done" && fit.after && !sameBlock(fit.after, node.block))
			node.block = { ...clone(fit.after), id: node.block.id };
		if (change.moved) order.move(node, target(change));
	}
	for (const change of chosenOnes)
		if (!change.after) order.delete(blockIdOf(change));
	return order.blocks();
}
