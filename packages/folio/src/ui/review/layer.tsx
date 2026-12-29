import {
	memo,
	type ReactNode,
	useEffect,
	useLayoutEffect,
	useRef,
	useState,
} from "react";
import { flushSync } from "react-dom";
import { getCompared } from "../../blocks/registry";
import { KEPT } from "../../dom/kept";
import { offsetFromPoint, rangeForOffsets } from "../../dom/selection";
import { floats } from "../../model/sticker";
import type { Block, FocusPosition } from "../../model/types";
import { blockIdOf } from "../../review/changes";
import { OWN } from "../../review/types";
import { device } from "../../storage/device";
import { RuntimeContext, useEditor, useRuntime } from "../context";
import { Dropdown, MenuItem } from "../Dropdown";
import { keepCaret } from "../domView";
import { shadowRuntime } from "../shadow";
import {
	ComparedBlock,
	ModifiedBlock,
	PlainBlock,
} from "../versions/DiffBlocks";
import { VersionIcons } from "../versions/icons";
import { Below, endOf, Mark, RowTools, whatOf } from "./card";
import { Coming, Frame } from "./Frame";
import {
	canTake,
	isOption,
	moves,
	type ReviewGap,
	type ReviewItem,
	type ReviewView,
} from "./session";
import { arrives, bringIn, EDITABLE, scrolledIn, seenOf } from "./sight";

export { SideColumn } from "../beside";
export { Below, Joined, reviewCards, Together } from "./card";
export { Following, FollowOn } from "./following";
export { HeldChanges, readHeld } from "./held";
export { ReviewSession } from "./session";
export { bringPlace, inSight, whenScrolled, whenStill } from "./sight";
export { Over, Under } from "./writing";

/** Holding the button that long means all of them. */
const HOLD_MS = 500;

/** Where a row is drawn: in place of its block, where the block leaves, or between blocks. */
export type RowPlace = "own" | "leaves" | "between";

/**
 * A block and the change it conflicts with, right below it, are in one frame:
 * the block (`current`: the change is the one looked at), or the change.
 */
export type Held = "current" | "also" | "below";

export interface RowProps {
	held?: Held;
	item: ReviewItem;
	/** The block it is drawn at. */
	at: string;
	place: RowPlace;
	/** Its number in a numbered list. */
	ordinal: number;
	current: boolean;
	go: number;
	/** The block it is drawn for also goes elsewhere. */
	leaves?: ReviewItem;
	/** That is the current one. */
	linked?: boolean;
	/** What is about to change here as well. */
	coming?: string;
}

/** On the box of a to-do, or right beside it. It is only drawn here, and gets no press of its own. */
function ticks({ currentTarget, clientX, clientY }: React.MouseEvent) {
	const boxes = currentTarget.querySelectorAll(".fo-todo-box");
	const box = boxes[boxes.length - 1]?.getBoundingClientRect();
	return Boolean(
		box &&
			clientX > box.left - 8 &&
			clientX < box.right + 6 &&
			clientY > box.top - 8 &&
			clientY < box.bottom + 8,
	);
}

/** Where in the new text one pressed: what is struck out in between is not in it. */
function caretAt({
	target,
	clientX,
	clientY,
}: React.MouseEvent): FocusPosition {
	const text =
		target instanceof Element &&
		target.closest<HTMLElement>(
			".fo-versions-row-body .fo-rich:not(.fo-versions-part.is-removed *, td *, th *)",
		);
	if (!text) return "end";
	const all = document.createRange();
	all.selectNodeContents(text);
	// Above or below the letters the browser would say: at the start.
	const away = ({ top, bottom }: DOMRect) =>
		Math.max(top - clientY, clientY - bottom, 0);
	const [line] = [...all.getClientRects()].sort((a, b) => away(a) - away(b));
	if (!line) return "end";
	const offset = offsetFromPoint(
		text,
		clientX,
		Math.min(Math.max(clientY, line.top + 2), line.bottom - 2),
	);
	if (offset === null) return "end";
	let struck = 0;
	const range = rangeForOffsets(text, 0, offset);
	for (const gone of text.querySelectorAll("del.fo-versions-del")) {
		const inIt = document.createRange();
		inIt.selectNodeContents(gone);
		if (range.compareBoundaryPoints(Range.START_TO_END, inIt) <= 0) break;
		if (range.compareBoundaryPoints(Range.END_TO_END, inIt) < 0)
			inIt.setEnd(range.endContainer, range.endOffset);
		struck += inIt.toString().length;
	}
	return offset - struck;
}

/** One proposed change, in the text. */
export const Row = memo(function Row({
	item,
	at,
	place,
	ordinal,
	current,
	go,
	leaves,
	linked,
	coming,
	held,
}: RowProps) {
	const runtime = useRuntime();
	const { t, options, review, store } = runtime;
	const ref = useRef<HTMLDivElement>(null);
	const { fit, change, kind, set, group, part, busy } = item;
	// The buttons are where the change ends up.
	const lead = item.lead && place !== "leaves";
	/** The first at each place its group is at. */
	const head = (!part || part === "first") && place !== "leaves";
	const goes = place === "between" ? undefined : leaves;

	// biome-ignore lint/correctness/useExhaustiveDependencies: `go` asks for it again
	useLayoutEffect(() => {
		const element = ref.current;
		if (!element || !current || !lead) return;
		if (!review.getShown()?.session.arrive()) return;
		const { activeElement } = document;
		if (!activeElement?.matches(EDITABLE))
			element.focus({ preventScroll: true });
		const list = element.closest<HTMLElement>(".fo-blocks");
		if (runtime.root.current && list)
			bringIn(runtime.root.current, list, element);
	}, [current, lead, go]);

	const own = set.id === OWN;
	const { taken } = item;
	/** It is in the document, to go on writing. */
	const write = Boolean(own && change.after && !options.readOnly);
	/** Or it can be, to write in it. */
	const take =
		!options.readOnly && place !== "leaves" && canTake(item)
			? (position: FocusPosition | null) =>
					review.take(group, blockIdOf(change), position)
			: null;
	/** It shows its changes itself, and has no text for the caret. */
	const compares = Boolean(change.after && getCompared(change.after.type));
	const goOn = compares
		? null
		: write
			? (position: FocusPosition) => store.focus(at, position)
			: take;
	const onUpdate =
		compares && !busy && (write || take)
			? (props: Block["props"]) => {
					if (take) take(null);
					store.updateProps(blockIdOf(change), props);
				}
			: undefined;

	const plain = (block: Block | undefined) =>
		block ? <PlainBlock block={block} index={0} ordinal={ordinal} /> : null;

	let body: ReactNode;
	if (place === "leaves") body = plain(fit.before);
	// The block itself is right above; what it was told to say is what is new.
	else if (fit.state === "conflict" && !change.after)
		body = <p className="fo-review-why">{t("review.changedRemoval")}</p>;
	else if (fit.state === "gone") body = plain(fit.after);
	else if (kind === "modified" && fit.before && fit.after)
		body = (
			<ModifiedBlock
				before={fit.before}
				after={fit.after}
				index={0}
				ordinal={ordinal}
				quiet
				onUpdate={onUpdate}
			/>
		);
	else if (compares && fit.after)
		body = (
			<ComparedBlock
				block={fit.after}
				index={0}
				ordinal={ordinal}
				onUpdate={onUpdate}
			/>
		);
	else body = plain(fit.after ?? fit.before);

	/** Over the text: the row has no height, and the frame is around the sticker. */
	const hovers =
		Boolean(body) &&
		!(fit.state === "conflict" && !change.after) &&
		(place === "leaves"
			? [fit.before]
			: kind === "modified" && fit.before && fit.after
				? [fit.before, fit.after]
				: [fit.after ?? fit.before]
		).every(floats);

	const box = change.after?.type === "todo" ? fit.after : undefined;
	/** The box of a to-do is ticked as anywhere: it need not be the current one. */
	const tick =
		box && (write || take)
			? () => {
					const { session } = review.getShown() ?? {};
					session?.goTo(group, false, { key: item.key, leaves: false });
					if (take) review.take(group, box.id, null);
					store.updateProps(box.id, { checked: !box.props.checked });
				}
			: null;
	// The caret comes here as to any block, by a click or with the arrow keys:
	// then the block is drawn again, and takes it.
	useEffect(() => {
		if (!write) return;
		let off: (() => void) | null = null;
		let asked: FocusPosition | null = null;
		const take = (position: FocusPosition) => {
			off?.();
			store.setActive(at);
			store.focus(at, position);
		};
		off = store.registerFocus(at, (position) => {
			// Asked for before this was drawn: it comes while registering.
			if (off) {
				review.getShown()?.session.enter(group, at);
				take(position);
			} else asked = position;
			return true;
		});
		if (asked !== null) take(asked);
		return off;
	}, [write, at, group, review, store]);
	return (
		// biome-ignore lint/a11y/useSemanticElements: a group of what changed, not of fields
		<div
			ref={ref}
			role="group"
			aria-label={t(`versions.status.${kind}`)}
			className={`fo-versions-row fo-review-row is-${kind}${current ? " is-current" : ""}${linked && !current ? " is-linked" : ""}`}
			data-review-at={at}
			data-review-place={place}
			data-review-leaves={goes?.key}
			data-review-state={fit.state}
			data-review-key={item.key}
			data-own={(own && !taken) || undefined}
			data-ticks={tick ? "" : undefined}
			data-writes={(current && goOn && "") ?? undefined}
			data-review-held={held}
			data-floats={hovers ? "" : undefined}
			data-part={place === "leaves" ? undefined : part}
			tabIndex={-1}
			onPointerDown={(e) => e.stopPropagation()}
			onMouseDown={(e) => {
				// The row takes the focus, for its keys; not the text around it.
				e.stopPropagation();
			}}
			onClick={(e) => {
				e.stopPropagation();
				if (ticks(e)) tick?.();
				else if (goOn && current) goOn(caretAt(e));
				else
					review.getShown()?.session.goTo(group, false, {
						key: item.key,
						leaves: place === "leaves",
					});
			}}
			onKeyDown={(e) => {
				if (e.key !== "Enter" || e.metaKey || e.ctrlKey || !goOn) return;
				if (e.target !== e.currentTarget) return;
				e.preventDefault();
				goOn("end");
			}}
		>
			<Mark item={item} leaves={goes} />
			{held ? (
				<span className={`fo-review-side${held === "below" ? " is-new" : ""}`}>
					{t(
						`review.side.${held !== "below" ? "now" : change.after ? "becomes" : "removed"}`,
					)}
				</span>
			) : null}
			{body ? (
				<div className="fo-versions-row-body">
					<RuntimeContext.Provider value={shadowRuntime(runtime)}>
						{body}
					</RuntimeContext.Provider>
				</div>
			) : null}
			{head && !options.readOnly && !busy ? <RowTools group={group} /> : null}
			{coming ? <Coming coming={coming} /> : null}
		</div>
	);
});

/** A changed block as it would be, without marks but for one in the margin. */
export const AfterRow = memo(function AfterRow({
	item,
	block,
	at,
	ordinal,
}: {
	item: ReviewItem;
	block: Block;
	at: string;
	ordinal: number;
}) {
	const runtime = useRuntime();
	return (
		// biome-ignore lint/a11y/noStaticElementInteractions: a way to what changed; the buttons of the bar go there as well
		// biome-ignore lint/a11y/useKeyWithClickEvents: as above
		<div
			className={`fo-review-after is-${item.kind}`}
			data-review-at={at}
			data-review-place={block.id === at ? "own" : "between"}
			onPointerDown={(e) => e.stopPropagation()}
			onMouseDown={(e) => e.stopPropagation()}
			onClick={(e) => {
				e.stopPropagation();
				keepPlace(e.currentTarget, () =>
					runtime.review.getShown()?.session.goTo(item.group, false),
				);
			}}
		>
			<RuntimeContext.Provider value={shadowRuntime(runtime)}>
				<PlainBlock block={block} index={0} ordinal={ordinal} />
			</RuntimeContext.Provider>
		</div>
	);
});

/** In the text as it would be: here one has to choose, between what, and a way to do so. */
export function ApartRow({ item, at }: { item: ReviewItem; at: string }) {
	const { t, review } = useRuntime();
	const { choices, fit, set } = item;
	const what = whatOf(item, t);
	return (
		<button
			type="button"
			className="fo-review-apart"
			data-review-at={at}
			data-review-place="between"
			onMouseDown={(e) => e.stopPropagation()}
			onClick={(e) => {
				e.stopPropagation();
				const go = (scroll: boolean) =>
					review.getShown()?.session.goTo(item.group, scroll, {
						key: item.key,
						leaves: false,
					});
				keepPlace(e.currentTarget, () => go(false));
				// Now it is drawn; and in sight, should it be elsewhere.
				go(true);
			}}
		>
			<span>
				<b>
					{choices
						? t(choices.every(isOption) ? "review.versions" : "review.choose", {
								count: choices.length,
							})
						: t(fit.state === "gone" ? "review.leftGone" : "review.leftNow")}
				</b>
				{choices ? (
					choices.map((each) => (
						<span key={each.key} className="fo-review-choice">
							{whatOf(each, t)}
						</span>
					))
				) : (
					<span>
						{set.by ? t("review.wants", { name: set.by, what }) : what}
					</span>
				)}
			</span>
			<em>
				{t("review.toChoose")}
				<VersionIcons.ChevronDown size={13} />
			</em>
		</button>
	);
}

/** What stands for a block of the document; what is new next to it does not. */
const DRAWN =
	".fo-blk[data-block-id], [data-review-at]:not([data-review-place=between])";

/** As long as things move to their place, and how: quick at first. */
const GLIDE = { duration: 340, easing: "cubic-bezier(0.22, 0.8, 0.3, 1)" };
/** When changes appear by themselves: to be followed with the eyes. */
const PART = { duration: 620, easing: "cubic-bezier(0.3, 0.9, 0.3, 1)" };

/** The empty place one is about to take: it is new, or moves there. */
export function Slot({
	gap,
	count,
	at,
	how,
}: {
	gap: ReviewGap;
	/** How many come here together; `gap` is the last. */
	count: number;
	at: string;
	how: "before" | "after";
}) {
	const { t } = useRuntime();
	const { move } = gap;
	return (
		<div
			className={`fo-review-slot${move ? " is-moved" : ""}`}
			data-review-slot={`${at} ${how} ${gap.key}`}
			aria-hidden="true"
		>
			<Frame kind={move ? "moved" : "added"} />
			{move?.number ? (
				<span className="fo-review-number">{move.number}</span>
			) : (
				<b>{move ? "↕" : "+"}</b>
			)}
			<span>
				{move
					? t("review.coming.here")
					: count > 1
						? t("review.coming.addedMany", { count })
						: t("review.coming.added")}
			</span>
			{move?.text ? <q>{move.text}</q> : null}
		</div>
	);
}

/** The way the current one moves, beside the text: from where it was to where it goes. */
export function MoveLine({ view }: { view: ReviewView }) {
	const ref = useRef<SVGSVGElement>(null);
	const [line, setLine] = useState<{ path: string; tip: string } | null>(null);
	const item = view.groups[view.index]?.items.find(({ move }) => move);
	const key = item?.key;
	const down = item?.move?.down;
	const latest = useRef(item);
	latest.current = item;
	useLayoutEffect(() => {
		const svg = ref.current;
		const list = svg?.parentElement?.querySelector<HTMLElement>(".fo-blocks");
		if (!svg || !list || !key) {
			setLine(null);
			return;
		}
		const measure = () => {
			const { current: moving } = latest;
			if (!moving) return;
			const from = endOf(list, moving, "leaves");
			const to = endOf(list, moving, "between");
			const one = to ?? from;
			// Not while it is only the block, and nothing says yet where it goes.
			if (!one || (!to && one.matches(".fo-blk"))) return setLine(null);
			const origin = svg.getBoundingClientRect();
			const all = list.getBoundingClientRect();
			const y = (row: HTMLElement | undefined, below: boolean) =>
				(row
					? seenOf(row).getBoundingClientRect().top + 15
					: below
						? all.bottom
						: all.top) - origin.top;
			const right = one.getBoundingClientRect().right;
			const x = right - origin.left - 1;
			const edge = Math.min(
				svg.closest("[data-scroller]")?.getBoundingClientRect().right ??
					window.innerWidth,
				window.innerWidth,
			);
			const out = Math.max(5, Math.min(18, edge - right - 4));
			const start = y(from, !down);
			const end = y(to, Boolean(down));
			const turn = Math.min(out, 8, Math.abs(end - start) / 2);
			const sign = end > start ? 1 : -1;
			setLine({
				path: `M${x} ${start}h${out - turn}q${turn} 0 ${turn} ${turn * sign}V${end - turn * sign}q0 ${turn * sign} ${-turn} ${turn * sign}H${x}`,
				tip: to ? `M${x + 1} ${end - 5}l-6 5l6 5z` : "",
			});
		};
		// Rows that slide to their place are there after that.
		let timers: ReturnType<typeof setTimeout>[] = [];
		const follow = () => {
			for (const timer of timers) clearTimeout(timer);
			measure();
			timers = [GLIDE.duration, PART.duration, 1000].map((ms) =>
				setTimeout(measure, ms + 30),
			);
		};
		follow();
		const observer = new ResizeObserver(follow);
		observer.observe(list);
		// A long text is drawn as one gets there.
		document.addEventListener("scroll", measure, true);
		return () => {
			for (const timer of timers) clearTimeout(timer);
			observer.disconnect();
			document.removeEventListener("scroll", measure, true);
		};
	}, [key, down]);
	return (
		<svg ref={ref} className="fo-review-line" aria-hidden="true">
			{line ? (
				<>
					<path d={line.path} />
					<path className="fo-review-line-tip" d={line.tip} />
				</>
			) : null}
		</svg>
	);
}

/**
 * Change what is drawn, and let it be seen: what stays slides to its new
 * place, what is new comes up in the gap. Only by transform, opacity and one
 * filter, so nothing is laid out while it moves.
 */
export function glide(root: HTMLElement, change: () => void, slow = false) {
	const pace = slow ? PART : GLIDE;
	const list = root.querySelector<HTMLElement>(".fo-blocks");
	if (!list || !moves() || typeof list.animate !== "function") return change();
	const scroller = list.closest<HTMLElement>("[data-scroller]");
	const scrolled = () => scroller?.scrollTop ?? window.scrollY;
	const port = scrolledIn(list);
	const inSight = ({ top, bottom }: DOMRect) =>
		bottom > port.top - 200 && top < port.bottom + 200;
	/** By the block, whether it is drawn as itself or as a change; else by the change. */
	const drawn = () => {
		const found = new Map<string, { element: HTMLElement; box: DOMRect }>();
		for (const element of list.querySelectorAll<HTMLElement>(
			".fo-blk[data-block-id], .fo-review-row, .fo-review-slot",
		)) {
			if (element.parentElement?.closest(".fo-review-row")) continue;
			const { blockId, reviewAt, reviewPlace, reviewKey, reviewSlot } =
				element.dataset;
			const own = blockId ?? (reviewPlace === "between" ? null : reviewAt);
			const box = element.getBoundingClientRect();
			if (inSight(box))
				found.set(own ? `b${own}` : `r${reviewKey ?? reviewSlot}`, {
					element,
					box,
				});
		}
		return found;
	};
	const before = drawn();
	const from = scrolled();
	flushSync(change);
	const by = scrolled() - from;
	for (const [key, { element, box }] of drawn()) {
		const old = before.get(key);
		if (!old) {
			// In a gap that opens; not what only came into view by scrolling.
			if (element.matches(".fo-review-row") || !by)
				element.animate(
					[
						{ opacity: 0, transform: "translateY(-14px) scale(0.95)" },
						{
							opacity: 0,
							transform: "translateY(-12px) scale(0.95)",
							offset: 0.2,
						},
						{ opacity: 1, transform: "none" },
					],
					pace,
				);
			if (slow && element.matches(".fo-review-row")) arrives(element);
			continue;
		}
		const moved = old.box.top - box.top - by;
		if (Math.abs(moved) >= 1)
			element.animate(
				[{ transform: `translateY(${moved}px)` }, { transform: "none" }],
				pace,
			);
		if (
			slow &&
			element.matches(".fo-review-row") &&
			!old.element.matches(".fo-review-row")
		)
			arrives(element);
	}
}

/** Change how the text is shown while what is being read stays where it is. */
export function keepPlace(within: HTMLElement, change: () => void) {
	const root = within.closest<HTMLElement>(".folio");
	const list = root?.querySelector<HTMLElement>(".fo-blocks");
	if (!root || !list) return change();
	const port = scrolledIn(list);
	const idOf = (element: HTMLElement) =>
		element.dataset.blockId ?? element.dataset.reviewAt;
	const drawn = () =>
		[...list.querySelectorAll<HTMLElement>(DRAWN)].filter(
			(element) => !element.parentElement?.closest("[data-review-at]"),
		);
	const seen = drawn()
		.map((element) => ({
			id: idOf(element),
			box: element.getBoundingClientRect(),
		}))
		.filter(({ box }) => box.bottom > port.top + 60 && box.top < port.bottom);
	flushSync(change);
	const now = new Map(drawn().map((element) => [idOf(element), element]));
	for (const { id, box } of seen) {
		const element = now.get(id);
		if (!element) continue;
		const moved = element.getBoundingClientRect().top - box.top;
		const scroller = list.closest<HTMLElement>("[data-scroller]");
		if (scroller) scroller.scrollTop += moved;
		else window.scrollBy(0, moved);
		list.dispatchEvent(new Event(KEPT));
		return;
	}
}

/** A press decides on the current one; holding it offers all that are left. */
/** What to put on a button for a press, and for holding it. */
interface Press {
	ref: React.Ref<HTMLButtonElement>;
	"aria-haspopup"?: "menu";
	"aria-expanded"?: boolean;
	onPointerDown(e: React.PointerEvent): void;
	onPointerUp(): void;
	onPointerLeave(): void;
	onPointerCancel(): void;
	onContextMenu(e: React.MouseEvent): void;
	onClick(): void;
}

/** A button that does one thing when pressed, and offers more when held. */
function HoldMenu({
	className,
	enabled,
	trigger,
	onPress,
	children,
}: {
	className: string;
	/** There is more to offer. */
	enabled: boolean;
	trigger(press: Press): ReactNode;
	onPress(): void;
	children(close: () => void): ReactNode;
}) {
	const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
	const held = useRef(false);
	const stop = () => clearTimeout(timer.current);
	useEffect(() => () => clearTimeout(timer.current), []);
	return (
		<Dropdown
			className={`fo-review-all ${className}`}
			trigger={({ ref, open, toggle }) => {
				const offer = () => {
					stop();
					held.current = true;
					if (!open) toggle();
				};
				return trigger({
					ref,
					"aria-haspopup": enabled ? "menu" : undefined,
					"aria-expanded": enabled ? open : undefined,
					onPointerDown: (e) => {
						held.current = false;
						stop();
						if (enabled && !open && e.button === 0)
							timer.current = setTimeout(offer, HOLD_MS);
					},
					onPointerUp: stop,
					onPointerLeave: stop,
					onPointerCancel: stop,
					onContextMenu: (e) => {
						e.preventDefault();
						if (enabled) offer();
					},
					onClick: () => {
						// The end of holding it is no press.
						if (held.current) held.current = false;
						else if (open) toggle();
						else onPress();
					},
				});
			}}
		>
			{children}
		</Dropdown>
	);
}

function DecideButton({
	accepted,
	label,
	count,
	busy,
	children,
}: {
	accepted: boolean;
	label: string;
	count: number;
	/** The current one is being done anew. */
	busy: boolean;
	children: ReactNode;
}) {
	const { review, t } = useRuntime();
	const many = count > 1;
	return (
		<HoldMenu
			className={`is-${accepted ? "accept" : "reject"}`}
			enabled={many}
			trigger={(press) => (
				<button
					{...press}
					type="button"
					className={`fo-icon-btn fo-review-${accepted ? "accept" : "reject"}`}
					title={
						many
							? `${label}（${t(accepted ? "review.holdAccept" : "review.holdReject")}）`
							: label
					}
					aria-label={label}
					aria-disabled={busy || undefined}
				>
					{children}
				</button>
			)}
			onPress={() => review.decide(accepted, null)}
		>
			{(close) => {
				const { count: fitting, left: rest } = accepted
					? review.fitting()
					: { count, left: 0 };
				return (
					<MenuItem
						icon={children}
						label={t(accepted ? "review.acceptAll" : "review.rejectAll", {
							count: fitting,
						})}
						hint={rest ? t("review.apart", { count: rest }) : undefined}
						disabled={!fitting}
						onClick={() => {
							close();
							review.decide(accepted, "all");
						}}
					/>
				);
			}}
		</HoldMenu>
	);
}

const TIP_KEY = "folio:review-tip";
const TIP_MS = 6000;

/** Says once that holding a button is for all of them: nothing else shows it. */
function HoldTip() {
	const { t } = useRuntime();
	const [shown, setShown] = useState(() => !device.get(TIP_KEY));
	useLayoutEffect(() => {
		if (!shown) return;
		device.set(TIP_KEY, 1);
		// It cannot be remembered, and must not come each time.
		if (!device.get(TIP_KEY)) return setShown(false);
		const hide = () => setShown(false);
		const timer = setTimeout(hide, TIP_MS);
		document.addEventListener("pointerdown", hide, true);
		return () => {
			clearTimeout(timer);
			document.removeEventListener("pointerdown", hide, true);
		};
	}, [shown]);
	return shown ? (
		<output className="fo-review-tip">{t("review.holdTip")}</output>
	) : null;
}

/** Presses that come faster than this are one go. */
const GO_MS = 4000;
/** So many are listed one by one. */
const LISTED = 5;

/** Take back what was decided: a press for the last one, held for more of them. */
export function BackButton({
	view,
	label,
}: {
	view: ReviewView;
	/** In words, where there is room. */
	label?: string;
}) {
	const { review, t } = useRuntime();
	const { steps } = view;
	const go = steps.findIndex(
		(step, i) => !steps[i + 1] || step.at - steps[i + 1].at > GO_MS,
	);
	const many = steps.length > 1;
	const sum = (some: typeof steps) =>
		some.reduce((all, { count }) => all + count, 0);
	return (
		<HoldMenu
			className="fo-review-steps"
			enabled={many}
			trigger={(press) => (
				<button
					{...press}
					type="button"
					className={`${label ? "" : "fo-icon-btn "}fo-review-back`}
					disabled={!steps.length}
					title={
						many
							? `${t("review.back")}（${t("review.holdBack")}）`
							: t("review.back")
					}
					aria-label={t("review.back")}
				>
					<VersionIcons.Restore size={18} />
					{label}
				</button>
			)}
			onPress={() => review.takeBack()}
		>
			{(close) => {
				const take = (which: number | { id: number }) => () => {
					close();
					review.takeBack(which);
				};
				return (
					<>
						{go > 0 && go + 1 < steps.length ? (
							<MenuItem
								icon={<VersionIcons.Restore size={18} />}
								label={t("review.backGo", {
									count: sum(steps.slice(0, go + 1)),
								})}
								onClick={take(go + 1)}
							/>
						) : null}
						<MenuItem
							icon={<VersionIcons.Restore size={18} />}
							label={t("review.backAll", { count: sum(steps) })}
							onClick={take(steps.length)}
						/>
						<div className="fo-menu-sep" />
						{steps.slice(0, LISTED).map(({ id, accepted, count, text }) => (
							<MenuItem
								key={id}
								icon={
									<span
										className={
											accepted ? "fo-review-accept" : "fo-review-reject"
										}
									>
										{accepted ? (
											<VersionIcons.Check size={18} />
										) : (
											<VersionIcons.Close size={18} />
										)}
									</span>
								}
								label={
									count > 1
										? t(
												accepted
													? "review.acceptedMany"
													: "review.rejectedMany",
												{
													count,
												},
											)
										: text || t("review.oneBlock")
								}
								onClick={take({ id })}
							/>
						))}
					</>
				);
			}}
		</HoldMenu>
	);
}

/** Says that some stayed as they were decided. */
const Missed = ({ count }: { count: number }) => {
	const { t } = useRuntime();
	return count ? (
		<output className="fo-review-tip">{t("review.missed", { count })}</output>
	) : null;
};

/** What is read is all of them accepted: so that is what there is to decide. */
function Whole({ view }: { view: ReviewView }) {
	const { t, options, review } = useRuntime();
	const { groups, outcome, wide, count } = view;
	const own = groups.filter(
		({ set, items }) => set.id === OWN && !items[0].taken,
	).length;
	const fitting = outcome?.taken.size ?? 0;
	const left = outcome?.left ?? [];
	if (options.readOnly || count === own) return null;
	return (
		<div
			className="fo-review-bar is-whole"
			role="toolbar"
			aria-label={t("review.title")}
			onKeyDown={(e) => {
				if (e.key === "Enter" || e.key === " ") e.stopPropagation();
			}}
		>
			{left.length ? (
				<button
					type="button"
					className="fo-review-tip fo-review-rest"
					onClick={() =>
						review.getShown()?.session.goTo(left[0].item.group, true, {
							key: left[0].item.key,
							leaves: false,
						})
					}
				>
					{t("review.rest", { count: left.length })}
					<VersionIcons.ChevronDown size={13} />
				</button>
			) : wide ? (
				<output className="fo-review-tip">{t("review.wide")}</output>
			) : null}
			<button
				type="button"
				className="fo-review-reject"
				onClick={() => review.decide(false, "all")}
			>
				{t("review.rejectAll", { count })}
			</button>
			<span className="fo-review-sep" />
			<button
				type="button"
				className="fo-review-accept"
				disabled={!fitting}
				onClick={() => review.decide(true, "all")}
			>
				{t("review.acceptAll", { count: fitting })}
			</button>
		</div>
	);
}

/** Going through the changes, at the bottom of the editor. */
export function Bar({ view }: { view: ReviewView }) {
	const { t, options, review, root, mac, store } = useRuntime();
	const typing = useEditor((s) => s.activeId !== null);
	const { open, look, count, place } = view;

	useEffect(() => {
		const element = root.current;
		if (!element || !open) return;
		const onKeyDown = (event: KeyboardEvent) => {
			const { target, key, altKey, shiftKey } = event;
			if (event.defaultPrevented || !(target instanceof HTMLElement)) return;
			if (
				key === "Escape" &&
				!event.isComposing &&
				target.closest(".fo-blk[data-review-writing]")
			) {
				// Not where it closes a menu: that is known after the text had it.
				setTimeout(() => {
					if (store.state.activeId === null || !event.defaultPrevented)
						review.stopWriting();
				});
				return;
			}
			// In text these keys are for the text.
			if (target.closest(EDITABLE) || target.closest(".fo-versions, .fo-side"))
				return;
			const mod = mac ? event.metaKey : event.ctrlKey;
			if (key === "Escape" && !target.closest("[role=dialog]")) review.leave();
			else if (altKey && !mod && key === "ArrowDown") review.next();
			else if (altKey && !mod && key === "ArrowUp") review.previous();
			else if (mod && !altKey && key === "Enter") review.accept(shiftKey);
			else if (mod && !altKey && (key === "Backspace" || key === "Delete"))
				review.reject(shiftKey);
			else if (
				mod &&
				!altKey &&
				!shiftKey &&
				key.toLowerCase() === "z" &&
				review.getShown()?.session.onlyHere()
			)
				// The editor's own undo knows of the document only.
				review.takeBack();
			else return;
			event.preventDefault();
			event.stopPropagation();
		};
		element.addEventListener("keydown", onKeyDown, true);
		return () => element.removeEventListener("keydown", onKeyDown, true);
	}, [root, review, open, mac, store]);

	const alt = mac ? "⌥" : "Alt+";
	const busy = Boolean(view.groups[view.index]?.busy);
	if (open && look === "after") return <Whole view={view} />;
	if (!open || look !== "diff") return null;
	return (
		<>
			{options.readOnly ? null : view.missed ? (
				<Missed count={view.missed} />
			) : count > 1 && !typing ? (
				<HoldTip />
			) : null}
			<Below view={view} />
			<div
				className="fo-review-bar"
				role="toolbar"
				aria-label={t("review.title")}
				onMouseDown={keepCaret}
				onKeyDown={(e) => {
					if (e.key === "Enter" || e.key === " ") e.stopPropagation();
				}}
			>
				{options.readOnly ? null : (
					<>
						{/* Always there: the others must not move under the finger. */}
						<BackButton view={view} />
						<span className="fo-review-sep" />
					</>
				)}
				<button
					type="button"
					className="fo-icon-btn fo-review-prev"
					disabled={count < 2}
					title={`${t("versions.prevChange")}  ${alt}↑`}
					aria-label={t("versions.prevChange")}
					onClick={() => review.previous()}
				>
					<VersionIcons.ChevronUp size={18} />
				</button>
				<output className="fo-review-count">
					{t("versions.position", {
						current: place + 1,
						total: count,
					})}
				</output>
				<button
					type="button"
					className="fo-icon-btn fo-review-next"
					disabled={count < 2}
					title={`${t("versions.nextChange")}  ${alt}↓`}
					aria-label={t("versions.nextChange")}
					onClick={() => review.next()}
				>
					<VersionIcons.ChevronDown size={18} />
				</button>
				{options.readOnly ? null : (
					<>
						<span className="fo-review-sep" />
						<DecideButton
							accepted={false}
							label={t("review.reject")}
							count={count}
							busy={busy}
						>
							<VersionIcons.Close size={18} />
						</DecideButton>
						<DecideButton
							accepted
							label={t("review.accept")}
							count={count}
							busy={busy}
						>
							<VersionIcons.Check size={18} />
						</DecideButton>
					</>
				)}
			</div>
		</>
	);
}
