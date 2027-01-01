import {
	type ReactNode,
	useEffect,
	useLayoutEffect,
	useRef,
	useState,
} from "react";
import { useEditor, useRuntime } from "./context";
import { moves } from "./review/session";
import { Slide, squeeze } from "./review/squeeze";

/*
 * Cards beside the text, each with a line to what it is about: they make way
 * for one another and can be dragged. Where there is no room for them, one at
 * the bottom. What is on them is up to those who put them there: the review of
 * changes, and plugins (`editor.annotate`).
 */

/** Seen from the window. */
export interface CardSpot {
	/** Told that something is said about it (`data-said`). */
	row?: HTMLElement;
	top: number;
	/** Where its line begins; it is straight up to `via`, between two lines of text. */
	from: { x: number; y: number; via?: number };
}

/** Knows where the things are that its cards are about. */
export interface CardSource {
	/** Asked once, then for each card; null: not drawn. */
	locate(list: HTMLElement): (key: string) => CardSpot | null;
	/** How far each was dragged from its place. */
	places: Map<string, { x: number; y: number }>;
}

export interface SideCard {
	key: string;
	source: CardSource;
	current: boolean;
	className?: string;
	body: ReactNode;
}

export const listIn = (root: HTMLElement | null) =>
	root?.querySelector<HTMLElement>(".fo-blocks") ?? null;

/** From the text to the card, clear of the line of a move. */
const GAP = 28;
/** Narrower than this it is no longer read, and goes to the bottom. */
const LEAST = 168;
const MOST = 264;

function roomIn(root: HTMLElement | null): number {
	const list = listIn(root);
	if (!list) return 0;
	const scroller = list.closest<HTMLElement>("[data-scroller]");
	const edge = scroller
		? scroller.getBoundingClientRect().left +
			scroller.clientLeft +
			scroller.clientWidth
		: document.documentElement.clientWidth;
	// Of something that a plugin has at that edge the cards keep clear.
	const taken = Number.parseFloat(
		root?.style.getPropertyValue("--fo-right") ?? "",
	);
	const room =
		edge - list.getBoundingClientRect().right - GAP - Math.max(20, taken || 0);
	return room < LEAST ? 0 : Math.min(Math.round(room), MOST);
}

/** How wide a card beside the text may be; 0: there is no room. */
export function useBeside(): number {
	const { root } = useRuntime();
	const mode = useEditor((s) => s.mode);
	// Right from the start: a card that is first drawn at the bottom and then
	// here would lose the caret that is in it.
	const [wide, setWide] = useState(() => roomIn(root.current));
	// biome-ignore lint/correctness/useExhaustiveDependencies: another mode is another list
	useLayoutEffect(() => {
		const element = root.current;
		if (!element) return;
		const measure = () => {
			if (listIn(element)) setWide(roomIn(element));
		};
		measure();
		const observer = new ResizeObserver(measure);
		observer.observe(element);
		const list = listIn(element);
		if (list) observer.observe(list);
		return () => observer.disconnect();
	}, [root, mode]);
	return wide;
}

/** Not while it is dragged by what one can press or write in. */
const HELD = "button, input, textarea, [data-held]";

/** Between two cards. */
const APART = 8;

/** Drag it by any part of it: with a finger, a long text is scrolled instead, except by the grip. */
function drag(
	e: React.PointerEvent<HTMLElement>,
	from: { x: number; y: number } | undefined,
	to: (x: number, y: number) => void,
) {
	const { currentTarget: element, target, pointerId, clientX, clientY } = e;
	if (e.button !== 0 || !(target instanceof Element)) return;
	const grip = target.closest(".fo-review-grip");
	if (
		target.closest(HELD) ||
		(!grip &&
			e.pointerType !== "mouse" &&
			(element.hasAttribute("data-scrolls") ||
				target.closest(".fo-review-cells[data-scrolls]")))
	)
		return;
	let going = false;
	const move = (event: PointerEvent) => {
		if (event.pointerId !== pointerId) return;
		const x = event.clientX - clientX;
		const y = event.clientY - clientY;
		if (!going && Math.hypot(x, y) < 5) return;
		going = true;
		element.dataset.dragged = "";
		event.preventDefault();
		to((from?.x ?? 0) + x, (from?.y ?? 0) + y);
	};
	const end = (event: PointerEvent) => {
		if (event.pointerId !== pointerId) return;
		window.removeEventListener("pointermove", move);
		window.removeEventListener("pointerup", end);
		window.removeEventListener("pointercancel", end);
		delete element.dataset.dragged;
		if (!going) return;
		// It was no press on the card.
		const swallow = (click: MouseEvent) => click.stopPropagation();
		element.addEventListener("click", swallow, true);
		setTimeout(() => element.removeEventListener("click", swallow, true));
	};
	window.addEventListener("pointermove", move);
	window.addEventListener("pointerup", end);
	window.addEventListener("pointercancel", end);
}

/** Runs `measure` when what it measures may be elsewhere. */
export function useFollow(list: () => HTMLElement | null, measure: () => void) {
	const latest = useRef({ list, measure });
	latest.current = { list, measure };
	const mode = useEditor((s) => s.mode);
	const again = useRef(() => {});
	// biome-ignore lint/correctness/useExhaustiveDependencies: another mode is another list
	useEffect(() => {
		let timers: ReturnType<typeof setTimeout>[] = [];
		const now = () => latest.current.measure();
		// Rows that slide to their place are there after that.
		const follow = () => {
			for (const timer of timers) clearTimeout(timer);
			now();
			timers = [120, 370, 650, 1030].map((ms) => setTimeout(now, ms));
		};
		again.current = follow;
		follow();
		const observer = new ResizeObserver(follow);
		const element = latest.current.list();
		// With a panel beside it the text goes elsewhere, as wide as it was.
		const around = element?.closest<HTMLElement>("[data-scroller]");
		for (const each of [element, element?.parentElement, around])
			if (each) observer.observe(each);
		document.addEventListener("scroll", now, true);
		window.addEventListener("resize", follow);
		window.visualViewport?.addEventListener("resize", follow);
		return () => {
			for (const timer of timers) clearTimeout(timer);
			observer.disconnect();
			document.removeEventListener("scroll", now, true);
			window.removeEventListener("resize", follow);
			window.visualViewport?.removeEventListener("resize", follow);
		};
	}, [mode]);
	// Whatever is drawn anew.
	useLayoutEffect(() => again.current());
	useLayoutEffect(() => latest.current.measure());
}

/** Where a card is, and its line, depends on how high it is: it can open by itself. */
function useSize(
	within: React.RefObject<HTMLElement | null>,
	measure: () => void,
) {
	const latest = useRef(measure);
	latest.current = measure;
	useLayoutEffect(() => {
		const cards = within.current?.querySelectorAll("[data-card] > *") ?? [];
		if (!cards.length) return;
		const observer = new ResizeObserver(() => latest.current());
		for (const card of cards) observer.observe(card);
		return () => observer.disconnect();
	});
}

/** How far down a row, or a card, its line begins. */
export const lineAt = (box: DOMRect) => Math.min(15, box.height / 2);

/** The cards beside the text, each with a line to what it is about. */
export function SideColumn({
	cards: cardsOf,
	at,
	children,
}: {
	/** Only asked where there is room for them. */
	cards(): readonly SideCard[];
	/** Goes on to another: what was dragged is no longer held in its place. */
	at: string | null;
	children?: ReactNode;
}) {
	const wide = useBeside();
	const cards = wide ? cardsOf() : [];
	const ref = useRef<HTMLDivElement>(null);
	const latest = useRef(cards);
	latest.current = cards;
	/** The one that was dragged last, and which change was the current one then. */
	const held = useRef<{ key: string; at: string | null } | null>(null);
	const bodies = useRef(
		new Map<
			string,
			{
				element: HTMLElement;
				line: SVGPathElement;
				from: CardSpot["from"];
				width: number;
				height: number;
				/** Right at its change. */
				home: { x: number; y: number };
				slides: { left: Slide; top: Slide };
			}
		>(),
	);
	const frame = useRef(0);
	const last = useRef(0);
	const listOf = () =>
		ref.current?.parentElement?.querySelector<HTMLElement>(".fo-blocks") ??
		null;
	const lay = () => {
		const anchor = ref.current;
		const list = listOf();
		if (!anchor || !list) return;
		const origin = anchor.getBoundingClientRect();
		const all = list.getBoundingClientRect();
		const finds = new Map<CardSource, (key: string) => CardSpot | null>();
		const find = ({ source, key }: SideCard) => {
			let located = finds.get(source);
			if (!located) {
				located = source.locate(list);
				finds.set(source, located);
			}
			return located(key);
		};
		const elements = [...anchor.querySelectorAll<HTMLElement>("[data-card]")];
		const lines = [
			...anchor.querySelectorAll<SVGPathElement>(
				".fo-review-ties:not(.fo-review-joins) path",
			),
		];
		const placed = latest.current.flatMap((card, i) => {
			const element = elements[i];
			const line = lines[i];
			if (!element || !line) return [];
			const spot = element.firstElementChild && find(card);
			// Not drawn yet, or no longer: a long text is drawn as one gets there.
			element.style.visibility = spot ? "" : "hidden";
			if (!spot) {
				line.setAttribute("d", "");
				return [];
			}
			const { row, top, from } = spot;
			const y = top - origin.top;
			return [
				{
					key: card.key,
					element,
					line,
					row,
					y,
					left: all.right - origin.left + GAP,
					from: {
						x: from.x - origin.left,
						y: from.y - origin.top,
						via: from.via && from.via - origin.left,
					},
					height: element.offsetHeight,
					by: card.source.places.get(card.key),
					current: card.current,
				},
			];
		});
		for (const row of list.querySelectorAll("[data-said]"))
			if (!placed.some((each) => each.row === row))
				row.removeAttribute("data-said");
		const start = all.top - origin.top;
		const edge = document.documentElement.clientWidth - origin.left;
		const wanted = placed.map(({ element, by, left, y, height }) => {
			const width = element.offsetWidth;
			return {
				left: by
					? Math.max(8 - origin.left, Math.min(left + by.x, edge - width - 8))
					: left,
				top: by ? Math.max(0, y + by.y) : y,
				width,
				height,
			};
		});
		const { current: hand } = held;
		// Until one goes on to another change, it stays where it was put.
		if (hand && hand.at !== at) held.current = null;
		const tops = squeeze(wanted, {
			held: placed.findIndex(({ key }) => key === held.current?.key),
			current: placed.findIndex(({ current }) => current),
			start,
			gap: APART,
		});
		const before = bodies.current;
		bodies.current = new Map(
			placed.map(({ key, element, line, row, from, left, y, height }, i) => {
				row?.setAttribute("data-said", "");
				const to = wanted[i];
				const old = before.get(key);
				const slides = old?.slides ?? {
					left: new Slide(to.left),
					top: new Slide(tops[i]),
				};
				const atOnce = !moves() || key === held.current?.key;
				slides.left.aim(to.left, atOnce);
				slides.top.aim(tops[i], atOnce);
				return [
					key,
					{
						element,
						line,
						from,
						width: to.width,
						height,
						home: { x: left, y },
						slides,
					},
				];
			}),
		);
		draw();
		if (!frame.current) {
			last.current = performance.now();
			frame.current = requestAnimationFrame(go);
		}
	};
	const draw = () => {
		for (const each of bodies.current.values()) {
			const { element, line, from, width, height, slides } = each;
			const left = slides.left.at;
			const top = slides.top.at;
			element.style.transform = `translate(${Math.round(left)}px, ${Math.round(top)}px)`;
			const y = top + Math.min(18, height / 2);
			const via = Math.max(from.x, from.via ?? 0);
			if (left > via + 8) {
				const bend = (left - via) / 2;
				line.setAttribute(
					"d",
					`M${from.x} ${from.y}H${via}C${via + bend} ${from.y} ${left - bend} ${y} ${left} ${y}`,
				);
				continue;
			}
			// Dragged over the text: to the side of it that is nearest.
			const x = Math.max(left + 12, Math.min(from.x, left + width - 12));
			const to =
				from.y < top ? top : from.y > top + height ? top + height : null;
			line.setAttribute(
				"d",
				to === null ? "" : `M${from.x} ${from.y}L${x} ${to}`,
			);
		}
	};
	/** The cards on their way, with their lines. */
	const go = (now: number) => {
		const ms = Math.min(40, Math.max(0, now - last.current));
		last.current = now;
		let going = false;
		for (const { slides } of bodies.current.values())
			for (const slide of [slides.left, slides.top])
				if (slide.step(ms)) going = true;
		draw();
		frame.current = going ? requestAnimationFrame(go) : 0;
	};
	useEffect(() => () => cancelAnimationFrame(frame.current), []);
	useFollow(listOf, lay);
	useSize(ref, lay);
	return (
		<div ref={ref} className="fo-review-beside">
			{children}
			<svg className="fo-review-ties" aria-hidden="true">
				{cards.map(({ key, current, className = "" }) => (
					<path
						key={key}
						data-key={key}
						className={`${className}${current ? " is-current" : ""}`}
					/>
				))}
			</svg>
			{cards.map(({ key, source, current, className = "", body }) => (
				<div
					key={key}
					data-card=""
					className={`${className}${current ? " is-current" : ""}`}
					style={{ width: wide }}
					{...pointsAt(key)}
					onPointerDownCapture={(e) => {
						const { places } = source;
						const its = bodies.current.get(key);
						// From where it is seen: others may have pushed it.
						const from = its && {
							x: its.slides.left.at - its.home.x,
							y: its.slides.top.at - its.home.y,
						};
						drag(e, from, (x, y) => {
							places.set(key, { x, y });
							held.current = { key, at };
							lay();
						});
					}}
				>
					{body}
				</div>
			))}
		</div>
	);
}

/** While the mouse is on it, the line of this card is seen: which words it is about. */
export function pointsAt(key: string) {
	const near = (is: boolean) => (event: React.PointerEvent<HTMLElement>) => {
		if (event.pointerType !== "mouse") return;
		const lines = event.currentTarget
			.closest(".fo-block-list")
			?.querySelectorAll<SVGPathElement>(".fo-review-ties path[data-key]");
		for (const line of lines ?? [])
			if (line.dataset.key === key) line.classList.toggle("is-near", is);
	};
	return { onPointerEnter: near(true), onPointerLeave: near(false) };
}

/** Lifts the bar over a keyboard that is there for the note, which has no toolbar. */
function useAboveKeyboard(within: React.RefObject<HTMLElement | null>) {
	useEffect(() => {
		const visible = window.visualViewport;
		const controls = within.current?.closest<HTMLElement>(
			".fo-review-controls",
		);
		if (!visible || !controls) return;
		const measure = () => {
			const field = within.current?.contains(document.activeElement);
			const bottom = controls.offsetParent?.getBoundingClientRect().bottom ?? 0;
			// Zoomed in with two fingers, less of the page is visible, too.
			const covered =
				field && visible.scale < 1.01
					? bottom - (visible.offsetTop + visible.height)
					: 0;
			controls.style.setProperty(
				"--fo-review-keyboard",
				`${Math.max(0, Math.round(covered))}px`,
			);
		};
		visible.addEventListener("resize", measure);
		visible.addEventListener("scroll", measure);
		controls.addEventListener("focusout", measure);
		return () => {
			visible.removeEventListener("resize", measure);
			visible.removeEventListener("scroll", measure);
			controls.removeEventListener("focusout", measure);
			controls.style.removeProperty("--fo-review-keyboard");
		};
	}, [within]);
}

/** One card at the bottom, where there is no room beside the text. */
export function LowCard({
	children,
	find,
	place,
	places,
	className = "",
}: {
	/** None: null. */
	children: ReactNode;
	/** Of the line. */
	className?: string;
	/**
	 * What it is about, while that is drawn: seen from the window. Its line goes
	 * down beside `box`, and begins there unless `from` says where.
	 */
	find(
		list: HTMLElement,
	): { box: DOMRect; from?: { x: number; y: number } } | null;
	/** Under this name it is remembered in `places` where it was dragged to. */
	place: string;
	places: Map<string, { x: number; y: number }>;
}) {
	const { root } = useRuntime();
	const ref = useRef<HTMLDivElement>(null);
	useAboveKeyboard(ref);
	const latest = useRef(find);
	latest.current = find;
	const lay = () => {
		const within = ref.current;
		const box = within?.querySelector<HTMLElement>("[data-card]");
		const line = within?.querySelector("path");
		const list = listIn(root.current);
		if (!within || !box || !line || !list) return;
		const card = box.firstElementChild;
		if (!card?.matches(".fo-review-card")) {
			line.setAttribute("d", "");
			return;
		}
		box.toggleAttribute(
			"data-scrolls",
			card.scrollHeight > card.clientHeight + 1,
		);
		const home = within.getBoundingClientRect();
		const width = box.offsetWidth;
		const height = box.offsetHeight;
		const by = places.get(place);
		const start = home.left + (home.width - width) / 2;
		/** One can always get hold of it again. */
		const inside = (at: number, size: number, room: number) =>
			Math.max(8, Math.min(at, room - size - 8));
		const left = by
			? inside(start + by.x, width, document.documentElement.clientWidth)
			: start;
		const top = by
			? Math.min(inside(home.top + by.y, height, window.innerHeight), home.top)
			: home.top;
		box.style.transform = by
			? `translate(${Math.round(left - start)}px, ${Math.round(top - home.top)}px)`
			: "";
		const found = latest.current(list);
		const at = found?.box;
		const port = list
			.closest<HTMLElement>("[data-scroller]")
			?.getBoundingClientRect();
		const y = found?.from?.y ?? (at ? at.top + lineAt(at) : 0);
		const hidden =
			!at ||
			y < Math.max(0, port?.top ?? 0) ||
			y > (port?.bottom ?? window.innerHeight) ||
			(y > top - 6 && y < top + height + 6);
		if (hidden) return line.setAttribute("d", "");
		// Down the margin, not across the words.
		const x = found?.from?.x ?? at.right - 1;
		const side = Math.min(
			at.right + 6,
			document.documentElement.clientWidth - 3,
		);
		const right = left + width;
		const sign = top > y ? 1 : -1;
		const round = Math.min(5, side - x);
		const end = top + height / 2;
		const p = (px: number, py: number) =>
			`${Math.round(px - home.left)} ${Math.round(py - home.top)}`;
		const down = `M${p(x, y)}L${p(side - round, y)}Q${p(side, y)} ${p(side, y + round * sign)}`;
		line.setAttribute(
			"d",
			right > side - 4
				? `${down}L${p(side, sign > 0 ? top : top + height)}`
				: `${down}L${p(side, end - 8 * sign)}Q${p(side, end)} ${p(side - 8, end)}L${p(right, end)}`,
		);
	};
	useFollow(() => listIn(root.current), lay);
	useSize(ref, lay);
	return (
		<div ref={ref} className="fo-review-below">
			{children ? (
				<>
					<svg className="fo-review-ties" aria-hidden="true">
						<path className={`${className} is-current`} />
					</svg>
					<div
						data-card=""
						onPointerDownCapture={(e) =>
							drag(e, places.get(place), (x, y) => {
								places.set(place, { x, y });
								lay();
							})
						}
					>
						{children}
						<span className="fo-review-grip" aria-hidden="true" />
					</div>
				</>
			) : null}
		</div>
	);
}
