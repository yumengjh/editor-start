import {
	boundsOf,
	inflate,
	intersects,
	type Lookup,
	lookupIn,
	type Rect,
	unionRects,
} from "../core/geometry";
import { type BoardElement, newId } from "../core/model";
import {
	BASE,
	INK_TYPE,
	type InkItem,
	type InkProps,
	itemsOf,
	packItem,
	placed,
	readInk,
	readItem,
	settled,
} from "./data";
import type { EditorBlock, OpenedPage } from "./editor";

/** What is near is kept together, up to that height. */
const NEAR = 24;
const TALL = 480;
/** What lies on each other is, up to that: one of them is over the other. */
const TALLEST = 960;

/** A block of it that is on the page now. */
interface Here {
	id: string;
	elements: readonly BoardElement[];
	/** Its line, and units of the block to those of the page. */
	line: number;
	scale: number;
}

/** An element of a block, as it is in there. */
interface Kept {
	block: string;
	el: BoardElement;
	/** The same in the space of the page. */
	shown: BoardElement;
	line: number;
	scale: number;
}

const near = (a: Rect, b: Rect) =>
	Math.abs(a.x - b.x) < 0.02 &&
	Math.abs(a.y - b.y) < 0.02 &&
	Math.abs(a.w - b.w) < 0.02 &&
	Math.abs(a.h - b.h) < 0.02;

/** It looks different, and is where it was: its numbers stay those of the block. */
function restyled(kept: BoardElement, now: BoardElement, by: number) {
	const back = placed(now, by, 0);
	if (back.type === "line")
		return kept.type === "line" ? { ...back, a: kept.a, b: kept.b } : back;
	const { x, y, w, h } = kept as Rect & BoardElement;
	return { ...back, x, y, w, h };
}

/** Lines and what they are attached to: they have to stay in one block. */
function linked(elements: readonly BoardElement[]) {
	const next = new Map<string, Set<string>>();
	const link = (a: string, b: string) => {
		const all = next.get(a) ?? new Set();
		next.set(a, all.add(b));
	};
	for (const el of elements)
		if (el.type === "line")
			for (const { to } of [el.a, el.b])
				if (to !== undefined) {
					link(el.id, to);
					link(to, el.id);
				}
	return (id: string): string[] => {
		const all = new Set([id]);
		for (const each of all)
			for (const other of next.get(each) ?? []) all.add(other);
		return [...all];
	};
}

/**
 * Where what is drawn on a document is on the page. All of it is in one space
 * here, that of the page: from the left edge of the text and the top of the
 * cover, in pixels at a text size of 16.
 */
export class Sheets {
	/** As it was last read or written, by the ids that it has here. */
	private before = new Map<string, BoardElement>();
	private readonly shown = new WeakMap<
		BoardElement,
		{ line: number; scale: number; id: string; el: BoardElement }
	>();

	constructor(
		private readonly cover: OpenedPage,
		private readonly surface: HTMLElement,
	) {}

	/** Pixels of the screen to one of the page's units, and where it starts. */
	space() {
		const { text } = this.cover;
		const box = text.getBoundingClientRect();
		return {
			scale:
				(Number.parseFloat(getComputedStyle(text).fontSize) / BASE || 1) *
				this.cover.zoom,
			left: box.left,
			top: this.surface.getBoundingClientRect().top,
			width: box.width,
		};
	}

	/** Every block of it that is on the page now: of a long document, those near. */
	private here(): Here[] {
		const { scale, top, width } = this.space();
		const byId = new Map(
			this.cover.editor
				.getBlocks()
				.filter(({ type }) => type === INK_TYPE)
				.map((block) => [block.id, block]),
		);
		return [
			...this.cover.text.querySelectorAll<HTMLElement>(".yb-page-ink"),
		].flatMap((el) => {
			const id = el.closest<HTMLElement>("[data-block-id]")?.dataset.blockId;
			const block = byId.get(id ?? "");
			if (!block) return [];
			const ink = readInk(block.props);
			return {
				id: block.id,
				elements: ink.elements,
				line: (el.getBoundingClientRect().top - top) / scale,
				scale: Math.min(1, width / scale / ink.width),
			};
		});
	}

	/** By their ids here: a block that was copied has the same ones once more. */
	private kept(): Map<string, Kept> {
		const all = new Map<string, Kept>();
		for (const { id: block, elements, line, scale } of this.here()) {
			const twice = elements.some(({ id }) => all.has(id));
			const named = (id: string) => (twice ? `${id}-${block}` : id);
			for (const el of elements)
				all.set(named(el.id), {
					block,
					el,
					shown: this.onPage(el, line, scale, named),
					line,
					scale,
				});
		}
		return all;
	}

	/** The same one as before while it is where it was. */
	private onPage(
		el: BoardElement,
		line: number,
		scale: number,
		named: (id: string) => string,
	): BoardElement {
		const id = named(el.id);
		const known = this.shown.get(el);
		if (
			known?.id === id &&
			Math.abs(known.line - line) < 0.01 &&
			known.scale === scale
		)
			return known.el;
		const next = { ...placed(el, scale, line), id };
		if (next.type === "line")
			for (const end of [next.a, next.b])
				if (end.to !== undefined) end.to = named(end.to);
		this.shown.set(el, { line, scale, id, el: next });
		return next;
	}

	private places = new Map<string, { block: string; id: string }>();
	/** What the document draws for it. */
	node(id: string): SVGElement | null {
		const at = this.places.get(id);
		const block = at ? `[data-block-id="${CSS.escape(at.block)}"] ` : "";
		const find = (within: string, name: string) =>
			this.cover.text.querySelector<SVGElement>(
				`${within}[data-ink="${CSS.escape(name)}"]`,
			);
		return (at && find(block, at.id)) ?? find("", id);
	}

	/** What is there, in the space of the page, bottom to top. */
	read(): BoardElement[] {
		const kept = this.kept();
		this.places = new Map(
			[...kept].map(([id, { block, el }]) => [id, { block, id: el.id }]),
		);
		const all = [...kept.values()].map(({ shown }) => shown);
		this.before = new Map(all.map((el) => [el.id, el]));
		return all;
	}

	/**
	 * The document with `next` instead of what was read. What was moved or is new
	 * joins what is near, and is kept at the block it is over otherwise.
	 */
	with(next: readonly BoardElement[]): EditorBlock[] {
		const before = this.before;
		const kept = this.kept();
		const lookup = lookupIn(next);
		const was: Lookup = (id) => before.get(id);
		this.before = new Map(next.map((el) => [el.id, el]));

		const gone = new Set([...before.keys()].filter((id) => !lookup(id)));
		const changed = next.filter((el) => before.get(el.id) !== el);
		const same = new Map<string, BoardElement>();
		const moved = new Set<string>();
		const family = linked(next);
		for (const el of changed) {
			const old = before.get(el.id);
			const at = kept.get(el.id);
			if (
				old &&
				at &&
				old.type === el.type &&
				near(boundsOf(old, was), boundsOf(el, lookup)) &&
				(old.type === "line" ? 0 : (old.rotation ?? 0)) ===
					(el.type === "line" ? 0 : (el.rotation ?? 0)) &&
				(el.type !== "line" || family(el.id).length === 1)
			)
				same.set(el.id, el);
			else for (const id of family(el.id)) moved.add(id);
		}

		// What stays in each block, by the ids here; what cannot be read stays too.
		const order = new Map(next.map((el, i) => [el.id, i]));
		const lists = new Map<string, { id: string | null; item: unknown }[]>();
		const names = new Map<string, Map<string, string>>();
		for (const [id, { block, el }] of kept) {
			const own = names.get(block) ?? new Map();
			names.set(block, own.set(el.id, id));
		}
		const leaves = new Set([...gone, ...moved]);
		const blocks = this.cover.editor.getBlocks().slice();
		for (const block of blocks) {
			if (block.type !== INK_TYPE) continue;
			const own = names.get(block.id);
			const items = itemsOf(block.props);
			const rest = items.flatMap((item) => {
				const el = readItem(item);
				if (!el) return { id: null, item };
				// Written a moment ago, and not drawn yet: it has the id it has here.
				// A copy of one that is here may be far away: that one is not meant.
				const id = own
					? (own.get(el.id) ?? null)
					: kept.has(el.id)
						? null
						: el.id;
				if (id !== null && leaves.has(id)) return [];
				const now = id === null ? undefined : same.get(id);
				const at = id === null ? undefined : kept.get(id);
				return now && at
					? {
							id,
							item: this.pack(restyled(at.el, now, 1 / at.scale), at.el.id),
						}
					: { id, item };
			});
			const at = (id: string | null) =>
				id === null ? -1 : (order.get(id) ?? -1);
			// Only where all are known here can their order have changed here.
			const known = own && rest.every(({ id }) => at(id) >= 0);
			const sorted = known
				? [...rest].sort((a, b) => at(a.id) - at(b.id))
				: rest;
			if (
				sorted.length !== items.length ||
				sorted.some(({ item }, i) => item !== items[i])
			)
				lists.set(block.id, sorted);
		}

		const { scale, top, width } = this.space();
		const fresh: { index: number; block: EditorBlock }[] = [];
		for (const group of this.groups(next, moved, family, lookup)) {
			const bounds = unionRects(
				group.map((el) => boundsOf(el, lookup)),
			) as Rect;
			const target = this.near(kept, leaves, group, bounds, lookup, was);
			if (target) {
				const list =
					lists.get(target.block) ??
					itemsOf(
						blocks.find(({ id }) => id === target.block)?.props ?? {},
					).map((item) => {
						const el = readItem(item);
						const own = names.get(target.block);
						return { id: (el && own?.get(el.id)) ?? null, item };
					});
				list.push(
					...group.map((el) => ({
						id: el.id,
						item: this.pack(
							placed(
								this.settle(el, lookup),
								1 / target.scale,
								-target.line / target.scale,
							),
						),
					})),
				);
				const at = (id: string | null) =>
					id === null ? -1 : (order.get(id) ?? -1);
				lists.set(
					target.block,
					list.sort((a, b) => at(a.id) - at(b.id)),
				);
				continue;
			}
			const { index, line } = this.cover.floatAt(
				top + (bounds.y + bounds.h / 2) * scale,
			);
			const from = (line - top) / scale;
			const props: InkProps = {
				width: Math.round((width / scale) * 100) / 100,
				elements: group.map((el) =>
					this.pack(placed(this.settle(el, lookup), 1, -from)),
				),
			};
			fresh.push({
				index,
				block: { id: `ink${newId()}`, type: INK_TYPE, props },
			});
		}

		for (const [i, block] of blocks.entries()) {
			const list = lists.get(block.id);
			if (!list) continue;
			const { strokes: _, ...rest } = block.props;
			const elements = list.map(({ item }) => item);
			blocks[i] = { ...block, props: { ...rest, elements } };
		}
		// From the end, so that the places before stay where they are.
		for (const { index, block } of fresh.sort((a, b) => b.index - a.index))
			blocks.splice(index, 0, block);
		return blocks.filter(
			(block) => block.type !== INK_TYPE || itemsOf(block.props).length > 0,
		);
	}

	private settle(el: BoardElement, lookup: Lookup) {
		return el.type === "line" ? settled(el, lookup) : el;
	}
	private pack(el: BoardElement, id = el.id): InkItem {
		return packItem(el.id === id ? el : { ...el, id });
	}

	/** What goes into one block: what is moved together may be higher than that. */
	private groups(
		next: readonly BoardElement[],
		moved: ReadonlySet<string>,
		family: (id: string) => string[],
		lookup: Lookup,
	): BoardElement[][] {
		const seen = new Set<string>();
		const units: { all: BoardElement[]; box: Rect }[] = [];
		for (const { id } of next) {
			if (!moved.has(id) || seen.has(id)) continue;
			const all = family(id).flatMap((each) => {
				seen.add(each);
				return lookup(each) ?? [];
			});
			units.push({
				all,
				box: unionRects(all.map((el) => boundsOf(el, lookup))) as Rect,
			});
		}
		const out: { all: BoardElement[]; boxes: Rect[] }[] = [];
		for (const { all, box } of units.sort((a, b) => a.box.y - b.box.y)) {
			const last = out[out.length - 1];
			const both = last && (unionRects([...last.boxes, box]) as Rect);
			const touches = last?.boxes.some((each) => intersects(each, box));
			if (last && both && both.h <= (touches ? TALLEST : TALL)) {
				last.all.push(...all);
				last.boxes.push(box);
			} else out.push({ all: [...all], boxes: [box] });
		}
		const order = new Map(next.map((el, i) => [el.id, i]));
		const at = (el: BoardElement) => order.get(el.id) ?? 0;
		return out.map(({ all }) => all.sort((a, b) => at(a) - at(b)));
	}

	/** The block that these go into, if there is one. */
	private near(
		kept: ReadonlyMap<string, Kept>,
		leaves: ReadonlySet<string>,
		group: readonly BoardElement[],
		bounds: Rect,
		lookup: Lookup,
		was: Lookup,
	): Kept | null {
		const blocks = new Map<
			string,
			{ at: Kept; boxes: [BoardElement, Rect][] }
		>();
		for (const [id, at] of kept) {
			if (leaves.has(id)) continue;
			const el = lookup(id) ?? was(id) ?? at.shown;
			const block = blocks.get(at.block) ?? { at, boxes: [] };
			block.boxes.push([el, boundsOf(el, lookup)]);
			blocks.set(at.block, block);
		}
		let found: Kept | null = null;
		for (const { at, boxes } of blocks.values()) {
			const own = unionRects(boxes.map(([, box]) => box)) as Rect;
			const all = unionRects([own, bounds]) as Rect;
			// A note, and what is written on it: which one is over the other is only
			// known within a block. The last one of them is over all before.
			const over = boxes.some(([el, box]) =>
				group.some(
					(each) =>
						(el.type !== "ink" || each.type !== "ink") &&
						intersects(box, boundsOf(each, lookup)),
				),
			);
			if (over && all.h <= Math.max(TALLEST, own.h)) found = at;
			else if (
				!found &&
				intersects(inflate(own, NEAR), bounds) &&
				all.h <= Math.max(TALL, own.h)
			)
				found = at;
		}
		return found;
	}
}

/** The one with that id, whichever block it is in: for what arrives late. */
export function blockWith(
	blocks: readonly EditorBlock[],
	id: string,
): EditorBlock | undefined {
	return blocks.find(
		({ type, props }) =>
			type === INK_TYPE && readInk(props).elements.some((el) => el.id === id),
	);
}
