import {
	type CSSProperties,
	type ReactNode,
	type Ref,
	useCallback,
	useImperativeHandle,
	useLayoutEffect,
	useRef,
	useState,
} from "react";
import { KEPT } from "../../dom/kept";
import { scrollRoom } from "../../dom/scrollRoom";
import { AnchorTracker, type ScrollModel } from "./anchoring";
import { zoomOf } from "./blockGeometry";
import type {
	HeightIndex,
	IndexRange,
	ItemKey,
	Measurement,
	ScrollAlign,
} from "./types";
import { buildSegments, computeRange, sameRange } from "./windowing";

type HoldArgs = [
	index: number,
	part: number,
	onLeave: () => void,
	/** How far down in its row that line is, in px of the screen; else `part` of the row. */
	depthIn?: (row: HTMLElement) => number | null,
];

export interface VirtualListHandle {
	/** Bring an item into view, then call `afterAlign` once the window is measured. */
	scrollToIndex(
		index: number,
		align?: ScrollAlign,
		afterAlign?: () => void,
	): void;
	/**
	 * Keep the line that is `part` (0 to 1) into an item at the top of what can
	 * be read, whatever turns out higher or lower than it was thought to be.
	 * Until the returned function is called, or somebody scrolls: `onLeave`.
	 */
	hold(...args: HoldArgs): () => void;
	/** Discard cached row measurements after a layout or font change. */
	remeasure(): void;
}

export interface VirtualListProps {
	count: number;
	getKey(index: number): ItemKey;
	/** Supply the order index lookup when keys can move in a large list. */
	indexOfKey?(key: ItemKey): number;
	renderItem(index: number): ReactNode;
	heightIndex: HeightIndex;
	/** Apply the reported heights by the next render. */
	onMeasure?(measurements: readonly Measurement[]): void;
	pinnedKeys?: readonly ItemKey[];
	/** Extra viewport heights. Defaults to one viewport above and two below. */
	overscan?: { before?: number; after?: number };
	/** Scroll the page, this wrapper, or a containing scroll element. */
	scrollTarget?:
		| "page"
		| "self"
		| HTMLElement
		| ((list: HTMLElement) => HTMLElement | null);
	className?: string;
	style?: CSSProperties;
	ref?: Ref<VirtualListHandle>;
}

type Layout = Pick<
	VirtualListProps,
	"getKey" | "indexOfKey" | "heightIndex" | "onMeasure" | "overscan"
> & { renderedRange: IndexRange };
type RowElements = Map<ItemKey, HTMLLIElement>;

const EMPTY_RANGE: IndexRange = { from: 0, to: 0 };
const FLOW_ROOT: CSSProperties = {
	display: "flow-root",
	overflowAnchor: "none",
};
const LIST_STYLE: CSSProperties = { ...FLOW_ROOT, margin: 0, padding: 0 };

function pinnedIndexes({
	count,
	pinnedKeys,
	indexOfKey,
	getKey,
}: VirtualListProps): number[] | undefined {
	if (!pinnedKeys?.length) return;
	if (indexOfKey) return pinnedKeys.map(indexOfKey);
	const wanted = new Set(pinnedKeys);
	const indexes: number[] = [];
	for (let index = 0; index < count && wanted.size; index++) {
		if (wanted.delete(getKey(index))) indexes.push(index);
	}
	return indexes;
}

function Row({
	itemKey,
	index,
	count,
	attach,
	children,
}: {
	itemKey: ItemKey;
	index: number;
	count: number;
	attach(key: ItemKey, element: HTMLLIElement | null): void;
	children: ReactNode;
}) {
	const ref = useCallback(
		(element: HTMLLIElement | null) => {
			attach(itemKey, element);
		},
		[attach, itemKey],
	);
	return (
		<li
			ref={ref}
			aria-posinset={index + 1}
			aria-setsize={count}
			className="fo-virtual-row"
			data-virtual-index={index}
			style={FLOW_ROOT}
		>
			{children}
		</li>
	);
}

interface ViewportConnection {
	sync(): void;
	observe(element: HTMLLIElement, key: ItemKey): void;
	unobserve(element: HTMLLIElement): void;
	remeasure(): void;
	scrollToIndex(
		index: number,
		align: ScrollAlign,
		afterAlign?: () => void,
	): void;
	hold(...args: HoldArgs): () => void;
	disconnect(): void;
}

/** Bind scroll and resize events to the committed layout and one animation frame. */
function connectViewport(
	view: Window,
	list: HTMLUListElement,
	container: HTMLElement | null,
	readLayout: () => Layout,
	rows: RowElements,
	setRange: (range: IndexRange) => void,
	setScrollPin: (key: ItemKey | null) => void,
	layoutChanged: () => void,
): ViewportConnection {
	const scroller = container ?? view;
	const tracker = new AnchorTracker();
	const rowKeys = new WeakMap<Element, ItemKey>();
	const measured = new WeakSet<Element>();
	const measurements = new Map<Element, number>();
	const indexHints = new Map<ItemKey, number>();
	let range: IndexRange | undefined;
	let frame: number | undefined;
	let didScroll = false;
	/** Where it was scrolled to goes by heights that are still to be taken in. */
	let kept = false;
	let lastScrollTop: number | undefined;
	let followEnd = false;
	let alignment:
		| { key: ItemKey; align: ScrollAlign; afterAlign?: () => void }
		| undefined;

	let held:
		| {
				key: ItemKey;
				part: number;
				onLeave: () => void;
				depthIn?: (row: HTMLElement) => number | null;
		  }
		| undefined;
	let lastHigh = 0;
	const leave = () => {
		const was = held;
		held = undefined;
		was?.onLeave();
	};

	// Everything here is in the list's own pixels, also where the page is drawn
	// larger than it is: only `portTop` is in those of the screen.
	const scrollTop = () => (container?.scrollTop ?? view.scrollY) / zoomOf(list);
	function viewport() {
		const zoom = zoomOf(list);
		const top = scrollTop();
		const portTop = container
			? container.getBoundingClientRect().top + container.clientTop
			: 0;
		const listTop = top + (list.getBoundingClientRect().top - portTop) / zoom;
		return {
			top,
			listTop,
			portTop,
			height: (container?.clientHeight ?? view.innerHeight) / zoom,
		};
	}

	function modelFor(layout: Layout): ScrollModel {
		const { heightIndex: heights, getKey, indexOfKey } = layout;
		return {
			heights,
			keyOf(index) {
				const key = getKey(index);
				if (!indexOfKey) {
					// Only keep recent anchor and request positions for the fallback.
					if (indexHints.size >= 128 && !indexHints.has(key)) {
						const oldest = indexHints.keys().next();
						if (!oldest.done) indexHints.delete(oldest.value);
					}
					indexHints.set(key, index);
				}
				return key;
			},
			indexOfKey(key) {
				if (indexOfKey) return indexOfKey(key);
				const hint = indexHints.get(key);
				if (hint !== undefined && hint < heights.size && getKey(hint) === key)
					return hint;
				for (let index = 0; index < heights.size; index++) {
					if (getKey(index) === key) return index;
				}
				return -1;
			},
		};
	}

	function readUserScroll(
		top: number,
		listTop: number,
		height: number,
		model: ScrollModel,
	): void {
		const moved =
			lastScrollTop !== undefined && Math.abs(top - lastScrollTop) >= 0.5;
		if (held) {
			const high = (container ?? list).scrollHeight;
			// The page got shorter, and the browser moved what was beyond its end.
			const pushed = high < lastHigh && top >= high / zoomOf(list) - height - 1;
			if (!moved || pushed) return;
			leave();
		}
		if (moved && container) {
			const max = container.scrollHeight / zoomOf(list) - height;
			followEnd = max > 0 && top >= max - 1;
		}
		if (moved && alignment) {
			alignment = undefined;
			setScrollPin(null);
		}
		const viewTop = top - listTop;
		if (viewTop < model.heights.totalHeight() && viewTop + height > 0)
			tracker.observe(top, listTop, model);
		else if (moved) tracker.reset();
	}

	function windowMeasured(): boolean {
		if (measurements.size) return false;
		for (const row of rows.values()) {
			if (!measured.has(row)) return false;
		}
		return true;
	}

	function sync(): void {
		if (kept) return;
		const layout = readLayout();
		if (range && sameRange(range, layout.renderedRange))
			list.style.minHeight = "";
		const model = modelFor(layout);
		const { top, listTop, portTop, height } = viewport();
		if (didScroll) {
			didScroll = false;
			readUserScroll(top, listTop, height, model);
		}
		if (alignment) {
			const index = model.indexOfKey?.(alignment.key) ?? -1;
			if (index < 0) {
				alignment = undefined;
				setScrollPin(null);
			} else {
				// Keep aligning the requested key as newly mounted rows change offsets.
				const room = scrollRoom(container ?? view.document.documentElement);
				tracker.scrollTo(index, alignment.align, model, room);
			}
		}
		let actual = top;
		const viewTop = top - listTop;
		const heldAt = held ? (model.indexOfKey?.(held.key) ?? -1) : -1;
		if (held && heldAt < 0) leave();
		if (held) {
			const { heights } = model;
			const room = scrollRoom(container ?? view.document.documentElement);
			const row = rows.get(held.key);
			const depth = row && held.depthIn?.(row);
			const target =
				listTop +
				heights.offsetOf(heldAt) +
				(typeof depth === "number"
					? depth / zoomOf(list)
					: held.part * heights.heightOf(heldAt)) -
				room.top / zoomOf(list);
			if (Math.abs(target - top) >= 0.5) {
				scroller.scrollTo({
					top: target * zoomOf(list),
					left: container?.scrollLeft ?? view.scrollX,
					behavior: "instant",
				});
				actual = scrollTop();
			}
			lastHigh = (container ?? list).scrollHeight;
			// From here it goes on as after any scroll, once it is let go.
			tracker.reset();
			tracker.observe(actual, listTop, model);
		} else if (followEnd && container && !tracker.scrolling && !alignment) {
			const end = container.scrollHeight / zoomOf(list) - height;
			if (Math.abs(end - top) >= 1) container.scrollTop = end * zoomOf(list);
			actual = scrollTop();
			tracker.reset();
			tracker.observe(actual, listTop, model);
		} else if (
			tracker.current ||
			tracker.scrolling ||
			(viewTop < model.heights.totalHeight() && viewTop + height > 0)
		) {
			tracker.sync(top, listTop, height, model, (target) => {
				scroller.scrollTo({
					top: target * zoomOf(list),
					left: container?.scrollLeft ?? view.scrollX,
					behavior: "instant",
				});
				actual = scrollTop();
				return actual;
			});
		}
		const next = computeRange({
			heights: model.heights,
			viewTop: actual - listTop,
			viewHeight: height,
			overscanBefore: (layout.overscan?.before ?? 1) * height,
			overscanAfter: (layout.overscan?.after ?? 2) * height,
			previous: range,
		});
		const alignedRow = alignment && rows.get(alignment.key);
		if (!range || !sameRange(next, range)) {
			range = next;
			// After a far jump every row is taken out before the first new one is
			// in. Safari lays out in between and moves an emptied page to its top.
			list.style.minHeight = `${list.offsetHeight}px`;
			setRange(next);
		} else if (
			alignment &&
			alignedRow &&
			sameRange(next, layout.renderedRange) &&
			windowMeasured()
		) {
			const { key, afterAlign } = alignment;
			alignment = undefined;
			setScrollPin(null);
			if (afterAlign) {
				afterAlign();
				actual = scrollTop();
			}
			tracker.finishScroll(
				key,
				actual,
				listTop,
				model,
				(portTop - alignedRow.getBoundingClientRect().top) / zoomOf(list),
			);
		}
		lastScrollTop = actual;
	}

	/** Hand over the heights that were read. Whether there were any. */
	function takeMeasurements(layout: Layout): boolean {
		const batch: Measurement[] = [];
		for (const [element, height] of measurements) {
			const key = rowKeys.get(element);
			if (key === undefined) continue;
			// The committed row's position stays current even when its key moves.
			const index = Number(element.getAttribute("data-virtual-index"));
			if (
				index < 0 ||
				index >= layout.heightIndex.size ||
				layout.getKey(index) !== key
			)
				continue;
			measured.add(element);
			batch.push({ key, index, height });
		}
		measurements.clear();
		if (!batch.length || !layout.onMeasure) return false;
		layout.onMeasure(batch);
		return true;
	}

	/**
	 * The rows are in the page, and it is not painted yet. While a line is held
	 * they are measured right away: with heights only guessed it would be seen
	 * elsewhere first.
	 */
	function committed(): void {
		if (held && !kept) {
			for (const row of rows.values())
				if (!measured.has(row))
					measurements.set(
						row,
						row.getBoundingClientRect().height / zoomOf(list),
					);
			if (measurements.size && takeMeasurements(readLayout())) layoutChanged();
		}
		sync();
	}

	function flush(): void {
		frame = undefined;
		const wasKept = kept;
		kept = false;
		if (!measurements.size) {
			sync();
			return;
		}
		const layout = readLayout();
		if (didScroll && !wasKept) {
			const { top, listTop, height } = viewport();
			readUserScroll(top, listTop, height, modelFor(layout));
			lastScrollTop = top;
			didScroll = false;
		}
		// Correct after React has committed the new spacer heights.
		if (takeMeasurements(layout)) layoutChanged();
		else sync();
	}

	function schedule(): void {
		frame ??= view.requestAnimationFrame(flush);
	}

	function measureAll(): void {
		for (const row of rows.values()) {
			measured.delete(row);
			measurements.set(row, row.getBoundingClientRect().height / zoomOf(list));
		}
		schedule();
	}

	function onKept(): void {
		kept = true;
		didScroll = true;
		measureAll();
	}

	function onScroll(): void {
		didScroll = true;
		schedule();
	}

	const observer = new ResizeObserver((entries) => {
		for (const entry of entries) {
			if (!rowKeys.has(entry.target)) continue;
			const height =
				entry.borderBoxSize[0]?.blockSize ??
				entry.target.getBoundingClientRect().height / zoomOf(list);
			measurements.set(entry.target, height);
		}
		schedule();
	});
	observer.observe(list);
	if (container) observer.observe(container);
	scroller.addEventListener("scroll", onScroll, { passive: true });
	view.addEventListener("resize", schedule);
	const outer = list.parentElement;
	outer?.addEventListener(KEPT, onKept);

	return {
		sync: committed,
		observe(element, key) {
			rowKeys.set(element, key);
			observer.observe(element, { box: "border-box" });
		},
		unobserve(element) {
			observer.unobserve(element);
			rowKeys.delete(element);
			measurements.delete(element);
			measured.delete(element);
		},
		remeasure: measureAll,
		scrollToIndex(index, align, afterAlign) {
			const { getKey, heightIndex } = readLayout();
			if (!Number.isInteger(index) || index < 0 || index >= heightIndex.size)
				return;
			const key = getKey(index);
			leave();
			alignment = { key, align, afterAlign };
			setScrollPin(key);
			// A scroll already queued before an explicit request belongs to the old view.
			followEnd = false;
			didScroll = false;
			sync();
		},
		hold(index, part, onLeave, depthIn) {
			const { getKey, heightIndex } = readLayout();
			if (index < 0 || index >= heightIndex.size) return () => {};
			const mine = { key: getKey(index), part, onLeave, depthIn };
			held = mine;
			if (alignment) setScrollPin(null);
			alignment = undefined;
			followEnd = false;
			didScroll = false;
			committed();
			return () => {
				if (held === mine) held = undefined;
			};
		},
		disconnect() {
			if (frame !== undefined) view.cancelAnimationFrame(frame);
			observer.disconnect();
			scroller.removeEventListener("scroll", onScroll);
			view.removeEventListener("resize", schedule);
			outer?.removeEventListener(KEPT, onKept);
		},
	};
}

/** Render only the viewport and pinned rows, in the list's normal flow order. */
export function VirtualList(props: VirtualListProps) {
	const {
		count,
		getKey,
		heightIndex,
		renderItem,
		scrollTarget = "page",
		style,
		className,
		ref,
	} = props;
	const [range, setRange] = useState(EMPTY_RANGE);
	const [scrollPin, setScrollPin] = useState<ItemKey | null>(null);
	const [, setLayoutRevision] = useState(0);
	const outer = useRef<HTMLDivElement>(null);
	const list = useRef<HTMLUListElement>(null);
	const [rows] = useState<RowElements>(() => new Map());
	const connection = useRef<ViewportConnection>(null);
	const layout = useRef<Layout>({ ...props, renderedRange: range });

	const attach = useCallback(
		(key: ItemKey, element: HTMLLIElement | null) => {
			const previous = rows.get(key);
			if (previous) connection.current?.unobserve(previous);
			if (element) {
				rows.set(key, element);
				connection.current?.observe(element, key);
			} else rows.delete(key);
		},
		[rows],
	);

	useLayoutEffect(() => {
		const element = list.current;
		const view = element?.ownerDocument.defaultView;
		if (!element || !view) return;
		const container =
			scrollTarget === "page"
				? null
				: scrollTarget === "self"
					? outer.current
					: typeof scrollTarget === "function"
						? scrollTarget(element)
						: scrollTarget;
		const active = connectViewport(
			view,
			element,
			container,
			() => layout.current,
			rows,
			setRange,
			setScrollPin,
			() => {
				setLayoutRevision((revision) => revision + 1);
			},
		);
		connection.current = active;
		for (const [key, row] of rows) active.observe(row, key);
		return () => {
			active.disconnect();
			connection.current = null;
		};
	}, [rows, scrollTarget]);

	useLayoutEffect(() => {
		layout.current = { ...props, renderedRange: range };
		connection.current?.sync();
	});

	useImperativeHandle(
		ref,
		() => ({
			scrollToIndex(index, align = "auto", afterAlign) {
				connection.current?.scrollToIndex(index, align, afterAlign);
			},
			hold: (...args) => connection.current?.hold(...args) ?? (() => {}),
			remeasure() {
				connection.current?.remeasure();
			},
		}),
		[],
	);

	if (count !== heightIndex.size)
		throw new RangeError("VirtualList count must match heightIndex.size");
	const children: ReactNode[] = [];
	const pinned =
		scrollPin === null
			? pinnedIndexes(props)
			: pinnedIndexes({
					...props,
					pinnedKeys: [...(props.pinnedKeys ?? []), scrollPin],
				});
	for (const segment of buildSegments(heightIndex, range, pinned)) {
		if (segment.kind === "spacer") {
			children.push(
				<li
					key={`spacer:${segment.from}`}
					aria-hidden="true"
					className="fo-virtual-spacer"
					style={{ display: "block", height: segment.height }}
				/>,
			);
			continue;
		}
		for (let index = segment.from; index < segment.to; index++) {
			const key = getKey(index);
			children.push(
				<Row
					key={`${typeof key}:${key}`}
					itemKey={key}
					index={index}
					count={count}
					attach={attach}
				>
					{renderItem(index)}
				</Row>,
			);
		}
	}

	return (
		<div
			ref={outer}
			className={className}
			style={{
				...style,
				...(scrollTarget === "self" && { overflowY: "auto" }),
				overflowAnchor: "none",
			}}
		>
			<ul ref={list} style={LIST_STYLE}>
				{children}
			</ul>
		</div>
	);
}
