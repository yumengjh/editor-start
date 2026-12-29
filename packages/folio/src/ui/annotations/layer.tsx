import { type ReactNode, useEffect, useLayoutEffect, useRef } from "react";
import type { Annotation } from "../../annotate";
import type { EditorStore } from "../../store/store";
import {
	type CardSource,
	LowCard,
	listIn,
	pointsAt,
	type SideCard,
	useBeside,
	useFollow,
} from "../beside";
import { type Runtime, useRuntime } from "../context";
import { Frame } from "../review/Frame";
import { moves } from "../review/session";
import { seenOf } from "../review/sight";
import type { OwnedAnnotation, ShownAnnotations } from "./host";
import type { JoinedReview } from "./index";
import { AnnotationPainter } from "./painter";
import { startPicking } from "./picking";
import { blockElement, boxesOf, type Drawn, drawnAt } from "./places";

/*
 * What plugins show at places in the text: the words, a number in the margin,
 * and a card, which is placed as those of the review are (ui/beside.tsx).
 */

export { SideColumn } from "../beside";

/** How large a number is, and how wide it gets with every digit. */
const SIZE = 15;
const wide = (label = "") => Math.max(SIZE, 8 + 6.3 * label.length);
/** So far it stays from the edge of the page. */
const EDGE = 2;

/** Seen from the window. */
interface Spot {
	/** Where its number is. */
	x: number;
	y: number;
	/** The first line of its words, and all of them. */
	first: DOMRect;
	words: DOMRect;
}

/** The line to its card begins under the words, in the room between two lines. */
const lineFrom = ({ first }: Spot) => ({
	x: first.right,
	y: first.height > 40 ? first.top + 15 : first.bottom,
});

const rowAt = (root: HTMLElement, block: string) =>
	root.querySelector<HTMLElement>(
		`.fo-review-row[data-review-at="${CSS.escape(block)}"]`,
	);

function boxesAt(
	store: EditorStore,
	root: HTMLElement,
	{ places }: Annotation,
) {
	const drawn: Drawn = { ranges: [], frames: [] };
	for (const place of places) {
		const each = drawnAt(store, root, place);
		if (each) {
			drawn.ranges.push(...each.ranges);
			drawn.frames.push(...each.frames);
		} else if (!drawn.ranges.length && !drawn.frames.length) {
			// Shown as a proposed change: the number stays beside that.
			const at = rowAt(root, place.block);
			const row = at && seenOf(at);
			if (row) drawn.frames.push(row);
		}
	}
	return boxesOf(drawn);
}

/**
 * The numbers of all that is on the page: at the end of the first line of the
 * words, raised into the room between two lines, where they cover nothing.
 */
function spotsIn(
	{ store, root }: Runtime,
	list: HTMLElement,
	all: readonly OwnedAnnotation[],
): Map<string, Spot> {
	const spots = new Map<string, Spot>();
	const element = root.current;
	if (!element) return spots;
	const port = list.closest("[data-scroller]")?.getBoundingClientRect();
	const most = (port?.right ?? document.documentElement.clientWidth) - EDGE;
	const found = all.flatMap(({ key, annotation }) => {
		const boxes = boxesAt(store, element, annotation);
		if (!boxes) return [];
		return [{ key, annotation, first: boxes.first, words: boxes.all }];
	});
	found.sort(
		(a, b) => a.first.top - b.first.top || a.first.right - b.first.right,
	);
	const taken: { x: number; y: number; end: number }[] = [];
	for (const { key, first, words, annotation } of found) {
		const size = wide(annotation.label);
		const y = first.top - 10;
		let x = first.right - 5;
		if (annotation.label !== undefined) {
			// Two that would meet are side by side.
			for (const other of taken)
				if (Math.abs(other.y - y) < SIZE && x < other.end && x + size > other.x)
					x = other.end + 1;
			x = Math.min(x, most - size);
			taken.push({ x, y, end: x + size });
		}
		spots.set(key, { x, y, first, words });
	}
	return spots;
}

/** What a card shows is up to the plugin; it is drawn once. */
function CardBody({
	annotation,
	where,
	children,
}: {
	annotation: Annotation;
	where: "beside" | "below";
	/** What there is to decide on because of it. */
	children: ReactNode;
}) {
	const { api, store, root } = useRuntime();
	const ref = useRef<HTMLDivElement>(null);
	const drawn = useRef<{ update?(): void; destroy?(): void } | undefined>(
		undefined,
	);
	const latest = useRef(annotation);
	useLayoutEffect(() => {
		const element = ref.current;
		if (!element) return;
		const { card } = latest.current;
		drawn.current = card?.render(element, { editor: api, where }) ?? undefined;
		// Neither the document's shortcuts nor its caret are meant.
		const stop = (event: Event) => event.stopPropagation();
		const types = [
			"keydown",
			"beforeinput",
			"input",
			"compositionstart",
			"compositionend",
			"copy",
			"cut",
			"paste",
			"pointerdown",
			"mousedown",
			"click",
		];
		for (const type of types) element.addEventListener(type, stop);
		// What one types would replace the blocks that are selected.
		const leave = () => store.state.selection && store.clearSelection();
		element.addEventListener("focusin", leave);
		return () => {
			for (const type of types) element.removeEventListener(type, stop);
			element.removeEventListener("focusin", leave);
			drawn.current?.destroy?.();
			drawn.current = undefined;
			element.replaceChildren();
		};
	}, [api, store, where]);
	// One that is written in and grows beyond the bottom, or behind the bars
	// there, comes up; its beginning stays in sight.
	useEffect(() => {
		const card = ref.current?.closest<HTMLElement>(".fo-review-card");
		const scroller = card?.closest<HTMLElement>("[data-scroller]");
		if (where !== "beside" || !card || !scroller) return;
		let was = card.offsetHeight;
		let later = 0;
		const show = () => {
			const { current: element } = root;
			if (!element || !card.contains(document.activeElement)) return;
			const box = card.getBoundingClientRect();
			const port = scroller.getBoundingClientRect();
			const bottom =
				Math.min(port.bottom, window.innerHeight) -
				barsAt(element, box.left, box.right) -
				12;
			const by = Math.min(box.bottom - bottom, box.top - port.top - 72);
			if (by > 1)
				scroller.scrollBy({ top: by, behavior: moves() ? "smooth" : "auto" });
		};
		const observer = new ResizeObserver(() => {
			const now = card.offsetHeight;
			const grew = now > was + 1;
			was = now;
			if (!grew) return;
			clearTimeout(later);
			later = window.setTimeout(show, 120);
		});
		observer.observe(card);
		// It opens: before it may have been a line.
		later = window.setTimeout(show, 120);
		return () => {
			clearTimeout(later);
			observer.disconnect();
		};
	}, [root, where]);
	useLayoutEffect(() => {
		if (latest.current === annotation) return;
		latest.current = annotation;
		drawn.current?.update?.();
	}, [annotation]);
	const stop = (e: React.SyntheticEvent) => e.stopPropagation();
	return (
		// biome-ignore lint/a11y/noStaticElementInteractions: a press on it is none on the text
		// biome-ignore lint/a11y/useKeyWithClickEvents: as above
		<aside
			className={`fo-review-card is-${where} fo-annotation-card${annotation.current ? " is-current" : ""}`}
			aria-label={annotation.title}
			onPointerDown={stop}
			onMouseDown={stop}
			onClick={stop}
		>
			{children}
			<div ref={ref} className="fo-annotation-body" />
		</aside>
	);
}

/** Those with something to say, for the column beside the text. */
export function annotationCards(
	{ all }: ShownAnnotations,
	places: CardSource["places"],
	runtime: Runtime,
	joined: JoinedReview,
): SideCard[] {
	const source: CardSource = {
		places,
		locate(list) {
			const spots = spotsIn(runtime, list, all);
			const text = list.getBoundingClientRect();
			const via = text.right + 2;
			const rows = new Map(
				all.map(({ key, annotation }) => [key, annotation.joins?.[0]]),
			);
			return (key) => {
				const spot = spots.get(key);
				if (!spot) return null;
				const { top, height } = spot.first;
				const block = rows.get(key);
				return {
					row: (block && rowAt(list, block)) || undefined,
					// A sticker may reach out of the text, to under the buttons.
					top: Math.max(top + Math.min(height, 30) / 2 - 14, text.top - 14),
					from: { ...lineFrom(spot), via },
				};
			};
		},
	};
	return all
		.filter(({ annotation }) => annotation.card)
		.map(({ key, annotation }) => ({
			key,
			source,
			current: Boolean(annotation.current),
			className: annotation.line ? "is-annotation has-line" : "is-annotation",
			body: (
				<CardBody annotation={annotation} where="beside">
					{joined(key, "beside")}
				</CardBody>
			),
		}));
}

/** The words, and the numbers in the margin. */
export function Marks({ shown }: { shown: ShownAnnotations }) {
	const runtime = useRuntime();
	const { store, root } = runtime;
	const { all, picking } = shown;
	const ref = useRef<HTMLDivElement>(null);
	const boxes = useRef<HTMLDivElement>(null);
	const painter = useRef<AnnotationPainter | null>(null);
	const latest = useRef(shown);
	latest.current = shown;
	const listOf = () => listIn(root.current);
	const lay = () => {
		const { current: element } = ref;
		const list = listOf();
		if (!element || !list) return;
		painter.current?.place();
		const origin = element.getBoundingClientRect();
		const spots = spotsIn(runtime, list, latest.current.all);
		const port = list.closest("[data-scroller]")?.getBoundingClientRect();
		const right =
			(port?.right ?? document.documentElement.clientWidth) - origin.left;
		// All are read before any is moved.
		const buttons = Array.from(
			element.querySelectorAll<HTMLElement>("button"),
			(button) => ({ button, width: button.offsetWidth }),
		);
		for (const { button, width } of buttons) {
			const spot = spots.get(button.dataset.key ?? "");
			button.style.visibility = spot ? "" : "hidden";
			// Also one that is not seen makes the page wider where it is.
			const x = spot
				? Math.min(
						Math.round(spot.x - origin.left),
						Math.floor(right - EDGE - width),
					)
				: 0;
			const y = spot ? Math.round(spot.y - origin.top) : 0;
			button.style.transform = `translate(${x}px, ${y}px)`;
			// And so does the part around it that is for a finger.
			button.style.setProperty(
				"--fo-room",
				`${Math.max(0, Math.floor(right - x - width))}px`,
			);
		}
		for (const frame of element.querySelectorAll<HTMLElement>(
			".fo-annotation-busy",
		)) {
			const id = frame.dataset.block ?? "";
			const at = blockElement(list, id) ?? rowAt(list, id);
			const box = at && seenOf(at).getBoundingClientRect();
			frame.style.visibility = box ? "" : "hidden";
			if (!box) continue;
			frame.style.transform = `translate(${Math.round(box.left - origin.left)}px, ${Math.round(box.top - origin.top)}px)`;
			frame.style.width = `${Math.round(box.width)}px`;
			frame.style.height = `${Math.round(box.height)}px`;
		}
	};
	const again = useRef(lay);
	again.current = lay;

	useLayoutEffect(() => {
		const { current: element } = root;
		const list = ref.current?.closest<HTMLElement>(".fo-block-list");
		if (!element || !boxes.current || !list) return;
		const mine = new AnnotationPainter(store, element, boxes.current);
		painter.current = mine;
		let waiting = false;
		let composing = false;
		const paint = () => {
			if (waiting) return;
			waiting = true;
			queueMicrotask(() => {
				waiting = false;
				if (painter.current !== mine) return;
				mine.paint(latest.current.all);
				again.current();
			});
		};
		const observer = new MutationObserver((records) => {
			// The document knows nothing yet of what is being composed; the
			// ranges that are drawn follow it by themselves.
			if (composing) return;
			const ours = ({ target }: MutationRecord) =>
				(target instanceof Element ? target : target.parentElement)?.closest(
					".fo-annotations, .fo-review-beside, .fo-selection-overlay",
				);
			if (!records.every(ours)) paint();
		});
		observer.observe(list, {
			subtree: true,
			childList: true,
			characterData: true,
		});
		const begins = () => {
			composing = true;
		};
		const ends = () => {
			composing = false;
			paint();
		};
		list.addEventListener("compositionstart", begins);
		list.addEventListener("compositionend", ends);
		return () => {
			observer.disconnect();
			list.removeEventListener("compositionstart", begins);
			list.removeEventListener("compositionend", ends);
			mine.clear();
			painter.current = null;
		};
	}, [store, root]);

	useLayoutEffect(() => painter.current?.paint(all), [all]);
	useFollow(listOf, lay);

	const busy = new Set(
		all.flatMap(({ annotation }) =>
			annotation.busy ? annotation.places.map(({ block }) => block) : [],
		),
	);
	const points = Boolean(picking);
	// biome-ignore lint/correctness/useExhaustiveDependencies: only whether it is on
	useEffect(() => {
		const list = ref.current?.closest<HTMLElement>(".fo-block-list");
		if (!points || !list) return;
		return startPicking(runtime, list, () => latest.current.picking);
	}, [points]);

	return (
		<div ref={ref} className="fo-annotations">
			<div ref={boxes} className="fo-annotation-boxes" aria-hidden="true" />
			{[...busy].map((block) => (
				<div key={block} className="fo-annotation-busy" data-block={block}>
					<Frame kind="busy" />
				</div>
			))}
			{all.map(({ key, annotation }) =>
				annotation.label === undefined ? null : (
					<button
						key={key}
						type="button"
						data-key={key}
						data-look={annotation.look ?? "mark"}
						data-news={annotation.news ? "" : undefined}
						aria-pressed={Boolean(annotation.current)}
						aria-label={annotation.title}
						title={annotation.title}
						{...pointsAt(key)}
						// The caret stays where it is.
						onMouseDown={(e) => e.preventDefault()}
						onClick={(e) => {
							e.stopPropagation();
							annotation.onOpen?.();
						}}
					>
						{annotation.label}
					</button>
				),
			)}
		</div>
	);
}

/** How much of the bottom, in the middle or from `left` to `right`, is taken by bars. */
function barsAt(root: HTMLElement, left?: number, right?: number): number {
	const all = root.getBoundingClientRect();
	const middle = all.left + all.width / 2;
	let top = all.bottom;
	for (const bar of root.querySelectorAll(
		":scope > :is(.fo-format-toolbar, .fo-statusbar, .fo-review-controls:not(.fo-annotation-controls))",
	)) {
		const box = bar.getBoundingClientRect();
		if (
			box.height &&
			box.top > all.top + all.height / 2 &&
			box.left < (right ?? middle) &&
			box.right > (left ?? middle) &&
			getComputedStyle(bar).visibility !== "hidden"
		)
			top = Math.min(top, box.top);
	}
	return all.bottom - top;
}

/**
 * At the bottom, on a phone or a narrow page: the card of the current one, and
 * above it how far the others are.
 */
export function Low({
	shown: { all },
	joined,
}: {
	shown: ShownAnnotations;
	joined: JoinedReview;
}) {
	const { root } = useRuntime();
	const wide = useBeside();
	const ref = useRef<HTMLDivElement>(null);
	const now = all.find(
		({ annotation }) => annotation.current && annotation.card,
	);
	// What waits to be decided on has a card and buttons of its own here.
	const others = all.filter(
		({ key, annotation: { status, busy, joins } }) =>
			status && key !== now?.key && (busy || !joins?.length),
	);
	const some = !wide && (Boolean(now) || others.length > 0);

	/** Above the bars there are: which, is up to the host and to the look. */
	const place = () => {
		const { current: element } = root;
		if (!element || !ref.current) return;
		const lift = barsAt(element);
		ref.current.style.bottom = lift ? `${Math.round(lift + 8)}px` : "";
	};
	const latest = useRef(place);
	latest.current = place;
	// Those bars come and go with the same things.
	useLayoutEffect(() => latest.current());
	useLayoutEffect(() => {
		const { current: element } = root;
		if (!some || !element) return;
		const again = () => latest.current();
		const observer = new ResizeObserver(again);
		observer.observe(element);
		const bar = element.querySelector(
			":scope > .fo-review-controls:not(.fo-annotation-controls)",
		);
		if (bar) observer.observe(bar);
		return () => observer.disconnect();
	}, [root, some]);

	if (!some) return null;
	return (
		<div ref={ref} className="fo-review-controls fo-annotation-controls">
			{others.length ? (
				<div className="fo-annotation-strip">
					{others.map(({ key, annotation }) => (
						<button
							key={key}
							type="button"
							data-busy={annotation.busy ? "" : undefined}
							title={annotation.title}
							onMouseDown={(e) => e.preventDefault()}
							onClick={(e) => {
								e.stopPropagation();
								annotation.onOpen?.();
							}}
						>
							{annotation.label ? <b>{annotation.label}</b> : null}
							{annotation.status}
						</button>
					))}
				</div>
			) : null}
			{now ? (
				<LowPlace key={now.key} now={now} all={all}>
					{joined(now.key, "below")}
				</LowPlace>
			) : null}
		</div>
	);
}

function LowPlace({
	now,
	all,
	children,
}: {
	now: OwnedAnnotation;
	all: readonly OwnedAnnotation[];
	children: ReactNode;
}) {
	const runtime = useRuntime();
	const { root, annotations } = runtime;
	const { key, annotation } = now;
	const { places } = annotation;
	const latest = useRef({ key, all, places });
	latest.current = { key, all, places };

	useLayoutEffect(() => {
		const { current: element } = root;
		element?.setAttribute("data-annotating", "");
		return () => element?.removeAttribute("data-annotating");
	}, [root]);

	/** What it is about must not be behind it, nor behind the keyboard. */
	useEffect(() => {
		const show = () => {
			const list = listIn(root.current);
			const scroller = list?.closest<HTMLElement>("[data-scroller]");
			const card = root.current?.querySelector(
				".fo-annotation-controls [data-card]",
			);
			if (!list || !scroller || !card) return;
			const { key, all } = latest.current;
			let words: DOMRect | undefined = spotsIn(runtime, list, all).get(
				key,
			)?.words;
			if (!words) return;
			const top = scroller.getBoundingClientRect().top + 60;
			const bottom = card.getBoundingClientRect().top - 16;
			// All of the paragraph, where there is room for it: that is where a
			// change will be shown.
			const blocks = latest.current.places.flatMap(({ block }) => {
				const box = (
					rowAt(list, block) ?? blockElement(list, block)
				)?.getBoundingClientRect();
				return box?.height ? [box] : [];
			});
			const from = Math.min(words.top, ...blocks.map((box) => box.top));
			const to = Math.max(words.bottom, ...blocks.map((box) => box.bottom));
			if (to - from <= bottom - top)
				words = new DOMRect(words.x, from, words.width, to - from);
			const by =
				words.bottom > bottom
					? Math.min(words.bottom - bottom, words.top - top)
					: words.top < top
						? words.top - top
						: 0;
			if (Math.abs(by) > 1)
				scroller.scrollBy({ top: by, behavior: moves() ? "smooth" : "auto" });
		};
		const timer = setTimeout(show, 60);
		let later = 0;
		const resized = () => {
			clearTimeout(later);
			later = window.setTimeout(show, 120);
		};
		window.visualViewport?.addEventListener("resize", resized);
		// It grows with what is said and proposed: what one saw above it is not
		// to be covered by that. Where one went to read elsewhere, one stays.
		const card = root.current?.querySelector(
			".fo-annotation-controls [data-card]",
		);
		let was = card?.getBoundingClientRect().top ?? 0;
		const grown = new ResizeObserver(() => {
			const top = card?.getBoundingClientRect().top ?? 0;
			const before = was;
			was = top;
			const list = listIn(root.current);
			if (top > before - 1 || !list) return;
			const { key, all } = latest.current;
			const words = spotsIn(runtime, list, all).get(key)?.words;
			if (words && words.bottom > top - 8 && words.top < before) resized();
		});
		if (card) grown.observe(card);
		return () => {
			clearTimeout(timer);
			clearTimeout(later);
			grown.disconnect();
			window.visualViewport?.removeEventListener("resize", resized);
		};
	}, [runtime, root]);

	return (
		<LowCard
			className="is-annotation"
			place={`${key}\u0000below`}
			places={annotations.dragged}
			find={(list) => {
				const spot = spotsIn(runtime, list, all).get(key);
				if (!spot) return null;
				const { left, width } = list.getBoundingClientRect();
				const { top, height } = spot.first;
				return {
					box: new DOMRect(left, top, width, height),
					from: lineFrom(spot),
				};
			}}
		>
			<CardBody annotation={annotation} where="below">
				{children}
			</CardBody>
		</LowCard>
	);
}
