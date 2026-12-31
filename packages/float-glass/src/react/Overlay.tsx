import {
	type FormEvent,
	type KeyboardEvent,
	type ReactNode,
	type RefObject,
	useEffect,
	useLayoutEffect,
	useRef,
	useState,
} from "react";
import { slide } from "../slide";
import { drawIcon, Icon, type IconSource } from "./Icon";
import { inert } from "./inert";
import { IconButton } from "./Screen";
import { useOverlays, useUi } from "./UiProvider";

/**
 * Draws what is open over the pages, and keeps it for its way out. Once, after
 * the pages.
 */
export function OverlayHost() {
	const { overlay, close } = useOverlays();
	const [shown, setShown] = useState(overlay);
	if (overlay && overlay !== shown) setShown(overlay);
	useEffect(() => {
		if (overlay || !shown) return;
		const timer = window.setTimeout(() => setShown(null), 320);
		return () => window.clearTimeout(timer);
	}, [overlay, shown]);
	if (!shown) return null;
	return (
		<div
			className="ui-overlay"
			data-modal={shown.modal || undefined}
			data-closing={overlay ? undefined : ""}
		>
			{/* biome-ignore lint/a11y/noStaticElementInteractions: Escape does the same */}
			<div
				className="ui-backdrop"
				onPointerDown={() => close()}
				// The press only closes: the text below keeps its caret.
				onMouseDown={(e) => e.preventDefault()}
			/>
			<div key={shown.id} className="ui-overlay-place" {...inert(!overlay)}>
				{shown.node}
			</div>
		</div>
	);
}

/* ------------------------------- popover ------------------------------ */

/** Where a popover comes from: a button, or a point (a long press). */
export interface Anchor {
	button?: HTMLElement;
	rect: { left: number; top: number; width: number; height: number };
}
export const from = (button: HTMLElement): Anchor => ({
	button,
	rect: button.getBoundingClientRect(),
});
export const at = (x: number, y: number): Anchor => ({
	rect: { left: x, top: y, width: 0, height: 0 },
});

const EDGE = 8;

const byFinger = () => matchMedia("(pointer: coarse)").matches;

/**
 * The island a menu grows out of, as the same piece of glass. Not with a mouse,
 * which would find something else under it, nor one that is wider than the menu.
 */
function islandOf(anchor: Anchor, width: number) {
	if (!anchor.button?.isConnected || !byFinger()) return null;
	const island = anchor.button.closest<HTMLElement>(".ui-layer .ui-glass");
	return island && island.offsetWidth <= width ? island : null;
}
/** Where it lies, also while it is drawn larger on its way out. */
function boxOf(el: HTMLElement) {
	const { left, top, width, height } = el.getBoundingClientRect();
	const { offsetWidth: w, offsetHeight: h } = el;
	return {
		left: left + (width - w) / 2,
		top: top + (height - h) / 2,
		width: w,
		height: h,
		scale: width / w || 1,
	};
}

const returning = new WeakMap<HTMLElement, number>();
/** Out of sight while its menu is open: "away", then "back". */
function setAway(island: HTMLElement, away: boolean) {
	window.clearTimeout(returning.get(island));
	island.dataset.menu = away ? "away" : "back";
	if (away) return;
	const timer = window.setTimeout(() => delete island.dataset.menu, 520);
	returning.set(island, timer);
}

interface PopoverProps {
	anchor: Anchor;
	label: string;
	children?: ReactNode;
}

/**
 * Grows out of the middle of its button, from about the button's size, and
 * goes back there. To be given to `show()`.
 */
export function Popover(props: PopoverProps) {
	return <Place {...props} />;
}

function Place({
	anchor,
	label,
	children,
	menu,
	root: given,
}: PopoverProps & {
	/** Takes the place of its button's island, and moves as a menu does. */
	menu?: "frosted" | "liquid";
	root?: RefObject<HTMLDivElement | null>;
}) {
	const own = useRef<HTMLDivElement>(null);
	const root = given ?? own;
	const { overlay, close } = useOverlays();
	const open = overlay !== null;

	useLayoutEffect(() => {
		const el = root.current;
		if (!el) return;
		const place = () => {
			const t = anchor.button?.isConnected
				? anchor.button.getBoundingClientRect()
				: anchor.rect;
			// A browser lays its keyboard over the page. Enlarged with two fingers,
			// less is seen as well: that is no reason to move.
			const view = window.visualViewport;
			const seen = view && view.scale < 1.01 ? view : null;
			const screen = {
				width: window.innerWidth,
				height: seen ? seen.offsetTop + seen.height : window.innerHeight,
			};
			const point = !t.width;
			const island = menu ? islandOf(anchor, el.offsetWidth) : null;
			const gap = point ? 4 : 12;
			// Not under the clock, which a page reaches up to.
			const safe = getComputedStyle(el).getPropertyValue("--ui-safe-top");
			const clear =
				Math.max(Number.parseFloat(safe) || 0, seen?.offsetTop ?? 0) + EDGE;
			el.style.maxHeight = `${screen.height - clear - EDGE}px`;
			// Not getBoundingClientRect: that one is scaled while it grows.
			const { offsetWidth: w, offsetHeight: h } = el;
			if (island && anchor.button) {
				const i = boxOf(island);
				const button = anchor.button.getBoundingClientRect();
				const middle = i.left + i.width / 2;
				const under = screen.height - i.top - EDGE >= i.top + i.height - clear;
				const left = Math.max(
					EDGE,
					Math.min(
						middle > screen.width / 2 ? i.left + i.width - w : i.left,
						screen.width - w - EDGE,
					),
				);
				const top = Math.max(
					clear,
					Math.min(
						under ? i.top : i.top + i.height - h,
						screen.height - h - EDGE,
					),
				);
				// Where the button is without what the island is drawn larger by.
				const x = middle + (button.left + button.width / 2 - middle) / i.scale;
				el.style.left = `${left}px`;
				el.style.top = `${top}px`;
				el.style.transformOrigin = `${x - left}px ${i.top + i.height / 2 - top}px`;
				el.style.setProperty(
					"--from-x",
					`${Math.min(0.5, (button.width / i.scale + 18) / w)}`,
				);
				el.style.setProperty(
					"--from-y",
					`${Math.min(0.5, (i.height + 14) / h)}`,
				);
				return;
			}
			const up = t.top - gap - clear;
			const down = screen.height - t.top - t.height - gap;
			const below = down >= up || (point && down >= h + EDGE);
			const left = Math.max(
				EDGE,
				Math.min(
					point ? t.left : t.left + t.width / 2 - w / 2,
					screen.width - w - EDGE,
				),
			);
			const top = Math.max(
				clear,
				Math.min(
					below ? t.top + t.height + gap : t.top - gap - h,
					screen.height - h - EDGE,
				),
			);
			el.style.left = `${left}px`;
			el.style.top = `${top}px`;
			const away = gap + t.height / 2;
			el.style.transformOrigin = `${t.left + t.width / 2 - left}px ${below ? -away : h + away}px`;
			el.style.setProperty(
				"--from",
				`${Math.min(0.5, Math.max(0.16, t.width / w))}`,
			);
		};
		place();
		// What is in it may change, and one that lies above its button grows upwards.
		const size = new ResizeObserver(place);
		size.observe(el);
		window.addEventListener("resize", place);
		window.visualViewport?.addEventListener("resize", place);
		return () => {
			size.disconnect();
			window.removeEventListener("resize", place);
			window.visualViewport?.removeEventListener("resize", place);
		};
	}, [anchor, menu, root]);

	useLayoutEffect(() => {
		const el = root.current;
		if (!open || !menu || !el) return;
		const island = islandOf(anchor, el.offsetWidth);
		if (!island) return;
		setAway(island, true);
		return () => setAway(island, false);
	}, [open, anchor, menu, root]);

	useLayoutEffect(() => {
		const el = root.current;
		// The small look first, so that there is a way to go.
		el?.getBoundingClientRect();
		el?.toggleAttribute("data-open", open);
	}, [open, root]);

	useEffect(() => {
		const { button } = anchor;
		if (!open || !button) return;
		button.setAttribute("aria-expanded", "true");
		return () => button.removeAttribute("aria-expanded");
	}, [open, anchor]);

	useEffect(() => {
		// Without the ring that typing a name would leave on it.
		if (!open && root.current?.contains(document.activeElement))
			anchor.button?.focus({ focusVisible: false } as FocusOptions);
	}, [open, anchor, root]);

	useEffect(() => {
		if (!open) return;
		const onKey = (e: globalThis.KeyboardEvent) => {
			if (e.key === "Escape") {
				e.preventDefault();
				e.stopPropagation();
				close();
				return;
			}
			const isTile = document.activeElement?.matches(".ui-menu-tile");
			const step = {
				ArrowDown: 1,
				ArrowUp: -1,
				...(isTile && { ArrowRight: 1, ArrowLeft: -1 }),
			}[e.key];
			const items = [
				...(root.current?.querySelectorAll<HTMLElement>(
					"[role^=menuitem]:not(:disabled)",
				) ?? []),
			];
			if (!step || !items.length) return;
			e.preventDefault();
			const now = items.indexOf(document.activeElement as HTMLElement);
			const next =
				now < 0
					? step > 0
						? 0
						: items.length - 1
					: (now + step + items.length) % items.length;
			items[next]?.focus();
		};
		document.addEventListener("keydown", onKey, true);
		return () => document.removeEventListener("keydown", onKey, true);
	}, [open, close, root]);

	return (
		// biome-ignore lint/a11y/useSemanticElements: not a group of form fields
		<div
			ref={root}
			className={`ui-glass ui-popover${menu ? " ui-popover-menu" : ""}${menu === "liquid" ? " ui-liquid" : ""}`}
			role="group"
			aria-label={label}
			onMouseDown={(e) => {
				if (!(e.target as Element).closest("input")) e.preventDefault();
			}}
		>
			{children}
		</div>
	);
}

export interface MenuItem {
	label: string;
	icon?: IconSource;
	/** In front of the label. */
	emoji?: string;
	checked?: boolean;
	danger?: boolean;
	disabled?: boolean;
	/** Opens another popover in place of this one. */
	opens?: boolean;
	run(): void;
}

const roleOf = ({ checked }: MenuItem) =>
	checked === undefined
		? { role: "menuitem" }
		: { role: "menuitemcheckbox", "aria-checked": checked };

/** A popover of actions, in groups. To be given to `show()`. */
export function Menu(props: {
	anchor: Anchor;
	label: string;
	/** It took the place of another menu: a first row with the label leads back there. */
	onBack?(): void;
	/** Settings, above the items. */
	head?: ReactNode;
	/**
	 * What is used most, as icons with a word beneath, four in a row. Each needs
	 * an icon and a label of up to four Chinese signs.
	 */
	tiles?: MenuItem[];
	groups: MenuItem[][];
	/** Plain lines at the end. */
	foot?: ReactNode;
}) {
	const { close, glass, onStep } = useUi();
	const open = useOverlays().overlay !== null;
	const root = useRef<HTMLDivElement>(null);
	const scroller = useRef<HTMLDivElement>(null);
	const menu = useRef<HTMLDivElement>(null);
	const lens = useRef<HTMLCanvasElement>(null);
	const step = useRef(onStep);
	step.current = onStep;
	/** Room in front of the names, for all or for none: they begin on one line. */
	const lead = props.groups.some((group) =>
		group.some((item) => item.icon || item.checked !== undefined),
	);
	const press = (item: MenuItem) => (item.opens ? item.run() : close(item.run));

	useEffect(() => {
		if (!open || !root.current || !scroller.current || !menu.current) return;
		const [row, tile] =
			menu.current.querySelectorAll<HTMLElement>(":scope > .ui-light");
		return slide(
			{
				root: root.current,
				scroller: scroller.current,
				menu: menu.current,
				lights: [row, tile],
			},
			() => step.current?.(),
		);
	}, [open]);

	useLayoutEffect(() => {
		const [el, canvas] = [root.current, lens.current];
		if (!glass || !el || !canvas) return;
		let there = true;
		const since = performance.now();
		const { offsetLeft: x, offsetTop: y, offsetWidth, offsetHeight } = el;
		const island = islandOf(props.anchor, offsetWidth);
		const picture = glass.take();
		void picture
			.draw(canvas, {
				x,
				y,
				width: offsetWidth,
				height: offsetHeight,
				radius: Number.parseFloat(getComputedStyle(el).borderTopLeftRadius),
				dark: getComputedStyle(el).colorScheme.includes("dark"),
				island: island && boxOf(island),
			})
			.then((drawn) => {
				// Late, it comes softly over the frosted glass that is there already.
				if (drawn && there)
					el.dataset.lens = performance.now() - since < 40 ? "on" : "late";
			});
		return () => {
			there = false;
			picture.end();
		};
	}, [glass, props.anchor]);

	return (
		<Place
			anchor={props.anchor}
			label={props.label}
			root={root}
			menu={glass ? "liquid" : "frosted"}
		>
			{glass ? <canvas ref={lens} className="ui-lens" /> : null}
			<div ref={scroller} className="ui-popover-scroll">
				<div
					ref={menu}
					className="ui-menu"
					role="menu"
					data-wide={props.tiles?.length || props.onBack ? "" : undefined}
				>
					{/* What lies under the finger: slide.ts moves it. */}
					<i className="ui-light" aria-hidden="true">
						<i />
					</i>
					<i className="ui-light ui-light-tile" aria-hidden="true">
						<i />
					</i>
					{props.onBack ? (
						<button
							type="button"
							role="menuitem"
							className="ui-item ui-menu-back"
							onClick={props.onBack}
						>
							<Icon name="back" size={16} />
							<span>{props.label}</span>
						</button>
					) : null}
					{props.head ? <div className="ui-menu-head">{props.head}</div> : null}
					{props.tiles?.length ? (
						// biome-ignore lint/a11y/useSemanticElements: not a group of form fields
						<div className="ui-menu-tiles" role="group">
							{props.tiles.map((item) => (
								<button
									key={item.label}
									type="button"
									{...roleOf(item)}
									className="ui-menu-tile"
									disabled={item.disabled}
									onClick={() => press(item)}
								>
									{item.icon ? drawIcon(item.icon, 25) : null}
									<span>{item.label}</span>
								</button>
							))}
						</div>
					) : null}
					{props.groups.map((group, i) => (
						// biome-ignore lint/a11y/useSemanticElements: not a group of form fields
						<div key={group[0]?.label} role="group">
							{i || props.head || props.onBack || props.tiles?.length ? (
								<hr />
							) : null}
							{group.map((item) => (
								<button
									key={item.label}
									type="button"
									{...roleOf(item)}
									className={`ui-item${item.danger ? " ui-danger" : ""}`}
									disabled={item.disabled}
									onClick={() => press(item)}
								>
									{lead ? (
										<i className="ui-item-lead">
											{item.checked ? (
												<Icon name="check" size={21} />
											) : item.icon ? (
												drawIcon(item.icon, 21)
											) : null}
										</i>
									) : null}
									{item.emoji ? (
										<i className="ui-emoji ui-small">{item.emoji}</i>
									) : null}
									<span>{item.label}</span>
								</button>
							))}
						</div>
					))}
					{props.foot ? (
						<>
							<hr />
							<div className="ui-menu-foot">{props.foot}</div>
						</>
					) : null}
				</div>
			</div>
		</Place>
	);
}

/* ------------------------------- confirm ------------------------------ */

/**
 * Only for what cannot be undone. To be given to `show()`, with
 * `{ modal: true }`.
 */
export function Confirm(props: {
	title: string;
	text: string;
	action: string;
	onAction(): void;
}) {
	const { close, labels } = useUi();
	const root = useRef<HTMLFormElement>(null);
	useEffect(() => root.current?.querySelector("button")?.focus(), []);
	const submit = (e: FormEvent) => {
		e.preventDefault();
		close(props.onAction);
	};
	const onKeyDown = (e: KeyboardEvent) => {
		if (e.key === "Escape") close();
	};
	return (
		<form
			ref={root}
			className="ui-glass ui-confirm"
			role="alertdialog"
			aria-modal="true"
			aria-label={props.title}
			onSubmit={submit}
			onKeyDown={onKeyDown}
		>
			<strong>{props.title}</strong>
			<p>{props.text}</p>
			<div>
				<button type="button" onClick={() => close()}>
					{labels.cancel}
				</button>
				<button type="submit" className="ui-danger">
					{props.action}
				</button>
			</div>
		</form>
	);
}

/* -------------------------------- sheet ------------------------------- */

/**
 * Something to read in the middle of the window, such as a list of shortcuts:
 * it scrolls, and goes with Escape or a press beside it. To be given to
 * `show()`, with `{ modal: true }`.
 */
export function Sheet(props: { title: string; children?: ReactNode }) {
	const { close, labels } = useUi();
	const root = useRef<HTMLDivElement>(null);
	const back = useRef(
		typeof document === "undefined" ? null : document.activeElement,
	);
	useEffect(() => {
		const before = back.current;
		// Itself, not its button: arrow keys scroll it, and no ring is drawn.
		root.current?.focus({ preventScroll: true });
		return () => {
			if (before instanceof HTMLElement && before.isConnected)
				before.focus({ preventScroll: true });
		};
	}, []);
	return (
		<div
			ref={root}
			className="ui-glass ui-sheet"
			role="dialog"
			aria-modal="true"
			aria-label={props.title}
			tabIndex={-1}
			onKeyDown={(e) => {
				if (e.key !== "Escape") return;
				e.stopPropagation();
				close();
			}}
		>
			<div className="ui-sheet-head">
				<strong>{props.title}</strong>
				<IconButton icon="close" label={labels.close} onClick={() => close()} />
			</div>
			{props.children}
		</div>
	);
}
