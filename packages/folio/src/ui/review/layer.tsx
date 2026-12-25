import {
	memo,
	type ReactNode,
	useEffect,
	useLayoutEffect,
	useRef,
	useState,
} from "react";
import { flushSync } from "react-dom";
import { NO_ROOM, scrollRoom } from "../../dom/scrollRoom";
import { offsetFromPoint, rangeForOffsets } from "../../dom/selection";
import type { Block, FocusPosition } from "../../model/types";
import { blockIdOf } from "../../review/changes";
import { OWN } from "../../review/types";
import { RuntimeContext, useEditor, useRuntime } from "../context";
import { Dropdown, MenuItem } from "../Dropdown";
import { keepCaret } from "../domView";
import { shadowRuntime } from "../shadow";
import { ModifiedBlock, PlainBlock } from "../versions/DiffBlocks";
import { VersionIcons } from "../versions/icons";
import { Coming, Frame } from "./Frame";
import {
	begins,
	canTake,
	moves,
	type ReviewGap,
	type ReviewItem,
	type ReviewView,
} from "./session";

export { ReviewSession } from "./session";
export { Over, Under } from "./writing";

export const MARKS = { added: "+", removed: "−", modified: "~", moved: "↕" };
/** Holding the button that long means all of them. */
const HOLD_MS = 500;
const EDITABLE =
	"input, textarea, select, [contenteditable]:not([contenteditable=false])";

/** The nearest box the row can be scrolled in. */
function scrolledIn(element: HTMLElement) {
	const own = element.closest<HTMLElement>("[data-scroller]");
	if (own) return own.getBoundingClientRect();
	return { top: 0, bottom: window.innerHeight };
}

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
	/** How many more would change the same block, and the next of them. */
	others?: number;
	other?: string;
	/** What is about to change here as well. */
	coming?: string;
}

const groupOf = (view: ReviewView | undefined, key: string) =>
	view?.groups.find((group) => group.key === key);

/** The row of a change, not where its block leaves. By comparing: a selector cannot have every character a key has. */
const rowOf = (list: HTMLElement, key: string) =>
	[...list.querySelectorAll<HTMLElement>(".fo-review-row")].find(
		({ dataset }) =>
			dataset.reviewKey === key && dataset.reviewPlace !== "leaves",
	);

/** One end of a move: which one it is, and a way to the other. */
function MoveTag({ item, place }: { item: ReviewItem; place: RowPlace }) {
	const { t, review, store } = useRuntime();
	const { move } = item;
	if (!move) return null;
	const leaves = place === "leaves";
	const says = t(leaves ? "review.leaves" : "review.arrives");
	return (
		<button
			type="button"
			className="fo-versions-badge fo-review-move"
			title={t("review.otherEnd")}
			aria-label={`${move.number ?? ""} ${says}. ${t("review.otherEnd")}`}
			onClick={(e) => {
				e.stopPropagation();
				const list = e.currentTarget.closest<HTMLElement>(".fo-blocks");
				review
					.getShown()
					?.session.goAlong(item, leaves ? "to" : "from", (id) => {
						const other =
							list && endOf(list, item, leaves ? "between" : "leaves");
						if (other)
							other.scrollIntoView({
								block: "center",
								behavior: moves() ? "smooth" : "auto",
							});
						else store.scrollToBlock(id, "auto");
					});
			}}
		>
			{move.number ? (
				<span className="fo-review-number">{move.number}</span>
			) : null}
			{says}
			{move.down === leaves ? (
				<VersionIcons.ChevronDown size={13} />
			) : (
				<VersionIcons.ChevronUp size={13} />
			)}
		</button>
	);
}

const reasonOf = (item: ReviewItem | undefined) =>
	item && (item.taken ?? item).change.why;

/** What is said about a change: by whom and why, and what else there is to know. */
export function Says({
	item,
	place,
	current,
	leaves,
	others,
	other,
	writing = false,
}: Pick<
	RowProps,
	"item" | "place" | "current" | "leaves" | "others" | "other"
> & {
	/** One writes in it right now. */
	writing?: boolean;
}) {
	const { t, options, review, store } = useRuntime();
	const { fit, change, set, group, part } = item;
	const lead = item.lead && place !== "leaves";
	/** The first at each place its group is at. */
	const head = (!part || part === "first") && place !== "leaves";
	const whole = head ? groupOf(review.getShown()?.view, group) : undefined;
	const runs = whole?.runs.length ?? 1;
	const notes: string[] = [];
	if (fit.state === "conflict")
		notes.push(t(change.after ? "review.changed" : "review.changedRemoval"));
	else if (fit.state === "gone") notes.push(t("review.gone"));
	const { move } = item;
	/** The move that ends here, and the one that starts here. */
	const comes = place === "between" && move ? item : null;
	const goes = place === "between" ? null : leaves;
	if (!move && change.moved && fit.state !== "gone")
		notes.push(t("review.arrives"));

	const own = set.id === OWN;
	const { taken } = item;
	const from = taken?.set ?? set;
	const name = from.by ?? (own && !taken ? t("review.me") : undefined);
	const by = item.edited
		? name
			? t("review.editedBy", { name })
			: t("review.edited")
		: name;
	// At the other places of the group only what is not said already.
	const why =
		current && (lead || (head && reasonOf(item) !== reasonOf(whole?.items[0])))
			? reasonOf(item)
			: undefined;
	/** From the text to what is said about it: the row is drawn again, and with it this. */
	const toNote = (input: HTMLElement) => {
		const list = input.closest<HTMLElement>(".fo-blocks");
		flushSync(() => {
			(document.activeElement as HTMLElement | null)?.blur();
			store.setActive(null);
		});
		if (list)
			rowOf(list, item.key)
				?.querySelector<HTMLElement>(".fo-review-note")
				?.focus();
	};
	let said: ReactNode = why ? (by ? `${by}：${why}` : why) : null;
	// No line comes above the text while one writes in it.
	const known = useRef(item.edited);
	if (item.edited && current && lead && !why && (known.current || !writing))
		said = by;
	if (own && !taken && current && lead && !options.readOnly)
		said = (
			<>
				{by}：
				<input
					className="fo-review-note"
					defaultValue={change.why}
					placeholder={t("review.addNote")}
					aria-label={t("review.addNote")}
					onMouseDown={(e) => {
						e.stopPropagation();
						if (writing) e.preventDefault();
					}}
					onClick={(e) => {
						e.stopPropagation();
						if (writing) toNote(e.currentTarget);
					}}
					onChange={(e) =>
						review.getShown()?.session.setNote(group, e.target.value)
					}
					onKeyDown={(e) => {
						if (e.nativeEvent.isComposing) return;
						if (e.key === "Enter" || e.key === "Escape") {
							e.preventDefault();
							e.currentTarget
								.closest<HTMLElement>(".fo-review-row")
								?.focus({ preventScroll: true });
						}
						e.stopPropagation();
					}}
				/>
			</>
		);
	return (
		<>
			{said ? (
				<p
					className={`fo-review-why${typeof said === "string" ? "" : " is-own"}`}
				>
					{said}
				</p>
			) : null}
			{notes.length || comes || goes || others || runs > 1 ? (
				<div className="fo-versions-badges">
					{runs > 1 ? (
						<button
							type="button"
							className="fo-versions-badge fo-review-together"
							onClick={(e) => {
								e.stopPropagation();
								const list = e.currentTarget.closest<HTMLElement>(".fo-blocks");
								review.getShown()?.session.goOn(item, (next) => {
									const row = list && rowOf(list, next.key);
									if (row)
										row.scrollIntoView({
											block: "center",
											behavior: moves() ? "smooth" : "auto",
										});
									else store.scrollToBlock(next.at, "auto");
								});
							}}
						>
							{t("review.together", { index: item.run + 1, count: runs })}
							{item.run + 1 < runs ? (
								<VersionIcons.ChevronDown size={13} />
							) : (
								<VersionIcons.ChevronUp size={13} />
							)}
						</button>
					) : null}
					{comes ? <MoveTag item={comes} place="between" /> : null}
					{goes ? <MoveTag item={goes} place="leaves" /> : null}
					{others && other ? (
						<button
							type="button"
							className="fo-versions-badge fo-review-others"
							onClick={(e) => {
								e.stopPropagation();
								review.getShown()?.session.goTo(other, false);
							}}
						>
							{t("review.others", { count: others })}
						</button>
					) : null}
					{notes.map((note) => (
						<span key={note} className="fo-versions-badge">
							{note}
						</span>
					))}
				</div>
			) : null}
		</>
	);
}

/** Decide on this one, right where it is. */
export function RowTools({ group }: { group: string }) {
	const { t, review } = useRuntime();
	return (
		// Without the caret what one writes in is drawn anew, and the press is lost.
		// biome-ignore lint/a11y/noStaticElementInteractions: only keeps the caret
		<div className="fo-review-row-tools" onMouseDown={keepCaret}>
			<button
				type="button"
				className="fo-icon-btn sm"
				title={t("review.reject")}
				aria-label={t("review.reject")}
				onClick={(e) => {
					e.stopPropagation();
					review.decide(false, group);
				}}
			>
				<VersionIcons.Close size={15} />
			</button>
			<button
				type="button"
				className="fo-icon-btn sm"
				title={t("review.accept")}
				aria-label={t("review.accept")}
				onClick={(e) => {
					e.stopPropagation();
					review.decide(true, group);
				}}
			>
				<VersionIcons.Check size={15} />
			</button>
		</div>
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
	others,
	other,
	coming,
	held,
}: RowProps) {
	const runtime = useRuntime();
	const { t, options, review, store } = runtime;
	const ref = useRef<HTMLDivElement>(null);
	const { fit, change, kind, set, group, part } = item;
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
		const box = element.getBoundingClientRect();
		const port = scrolledIn(element);
		// The bar is at the bottom.
		if (box.top < port.top + 60 || box.bottom > port.bottom - 90)
			element.scrollIntoView({ block: "center", behavior: "instant" });
	}, [current, lead, go]);

	const plain = (block: Block | undefined) =>
		block ? <PlainBlock block={block} index={0} ordinal={ordinal} /> : null;

	let body: ReactNode;
	if (place === "leaves") body = plain(fit.before);
	// The block itself is right above; what it was told to say is what is new.
	else if (fit.state === "conflict" && !change.after) body = null;
	else if (fit.state === "gone") body = plain(fit.after);
	else if (kind === "modified" && fit.before && fit.after)
		body = (
			<ModifiedBlock
				before={fit.before}
				after={fit.after}
				index={0}
				ordinal={ordinal}
			/>
		);
	else body = plain(fit.after ?? fit.before);

	const own = set.id === OWN;
	const { taken } = item;
	/** It is in the document, to go on writing. */
	const write = Boolean(own && change.after && !options.readOnly);
	/** Or it can be, to write in it. */
	const take =
		!options.readOnly && place !== "leaves" && canTake(item)
			? (position: FocusPosition) =>
					review.take(group, blockIdOf(change), position)
			: null;
	const goOn = write
		? (position: FocusPosition) => store.focus(at, position)
		: take;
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
			data-writes={(current && goOn && "") ?? undefined}
			data-review-held={held}
			data-part={place === "leaves" ? undefined : part}
			tabIndex={-1}
			onPointerDown={(e) => e.stopPropagation()}
			onMouseDown={(e) => {
				// The row takes the focus, for its keys; not the text around it.
				e.stopPropagation();
			}}
			onClick={(e) => {
				e.stopPropagation();
				if (goOn && current) goOn(caretAt(e));
				else review.getShown()?.session.goTo(group, false);
			}}
			onKeyDown={(e) => {
				if (e.key !== "Enter" || e.metaKey || e.ctrlKey || !goOn) return;
				if (e.target !== e.currentTarget) return;
				e.preventDefault();
				goOn("end");
			}}
		>
			<span className="fo-versions-mark" aria-hidden="true">
				{MARKS[kind]}
			</span>
			<Says
				item={item}
				place={place}
				current={current}
				leaves={leaves}
				others={others}
				other={other}
			/>
			{body ? (
				<div className="fo-versions-row-body">
					<RuntimeContext.Provider value={shadowRuntime(runtime)}>
						{body}
					</RuntimeContext.Provider>
				</div>
			) : null}
			{head && !options.readOnly ? <RowTools group={group} /> : null}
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

/** In the text as it would be: here is one that is not in it, and waits for a decision of its own. */
export function ApartRow({ item, at }: { item: ReviewItem; at: string }) {
	const { t, review } = useRuntime();
	const { before, after } = item.change;
	return (
		<button
			type="button"
			className="fo-review-apart"
			data-review-at={at}
			data-review-place="between"
			onMouseDown={(e) => e.stopPropagation()}
			onClick={(e) => {
				e.stopPropagation();
				keepPlace(e.currentTarget, () =>
					review.getShown()?.session.goTo(item.group, false),
				);
			}}
		>
			<b>{t("review.notIn")}</b>
			<span>{begins(after ?? before)}</span>
			<VersionIcons.ChevronDown size={13} />
		</button>
	);
}

/** What stands for a block of the document; what is new next to it does not. */
const DRAWN =
	".fo-blk[data-block-id], [data-review-at]:not([data-review-place=between])";

/** Scrolling that has stopped that long is over. */
const SCROLLED_MS = 140;
/** What the empty place for something new takes. */
const SLOT = 40;

/** As long as things move to their place, and how: quick at first. */
const GLIDE = { duration: 340, easing: "cubic-bezier(0.22, 0.8, 0.3, 1)" };
/** When changes appear by themselves: to be followed with the eyes. */
const PART = { duration: 620, easing: "cubic-bezier(0.3, 0.9, 0.3, 1)" };

/** Run it when the text has stopped moving, as after a page slid in; soon in any case. */
export function whenStill(root: () => HTMLElement | null, run: () => void) {
	let frame = 0;
	let same = 0;
	let was = "";
	let since = 0;
	const look = (now: number) => {
		since ||= now;
		const list = root()?.querySelector(".fo-blocks");
		const box = list?.getBoundingClientRect();
		const place = box ? `${Math.round(box.left)} ${Math.round(box.top)}` : "";
		same = place && place === was ? same + 1 : 0;
		was = place;
		if (same >= 6 || now - since > 1500) run();
		else frame = requestAnimationFrame(look);
	};
	frame = requestAnimationFrame(look);
	return () => cancelAnimationFrame(frame);
}

/** Run it each time the text was scrolled and stopped, or its box changed. */
export function whenScrolled(root: HTMLElement | null, run: () => void) {
	let timer: ReturnType<typeof setTimeout> | undefined;
	const soon = () => {
		clearTimeout(timer);
		timer = setTimeout(run, SCROLLED_MS);
	};
	// The page may be what scrolls.
	const targets = root ? [root, document] : [document];
	for (const target of targets) target.addEventListener("scroll", soon, true);
	window.addEventListener("resize", soon);
	return () => {
		clearTimeout(timer);
		for (const target of targets)
			target.removeEventListener("scroll", soon, true);
		window.removeEventListener("resize", soon);
	};
}

/** Tells of a block, or of the gap next to it, whether one can see it: not behind the buttons. */
export function inSight(root: HTMLElement | null) {
	const list = root?.querySelector<HTMLElement>(".fo-blocks");
	if (!root || !list) return () => false;
	const scroller = list.closest<HTMLElement>("[data-scroller]");
	const port = scrolledIn(list);
	const room = scroller ? scrollRoom(scroller) : NO_ROOM;
	const top = Math.max(port.top, 0) + room.top;
	let bottom = Math.min(port.bottom, window.innerHeight);
	const page = scroller ?? document.documentElement;
	const bar = root
		.querySelector(".fo-review-controls")
		?.getBoundingClientRect();
	// At the end there is nothing to wait for.
	if (page.scrollHeight - page.scrollTop - page.clientHeight > 2)
		bottom = Math.min(bottom - room.bottom, bar?.height ? bar.top : bottom);
	return (id: string, how: string) => {
		// Where it has a change of its own, that is drawn in its place.
		const at = CSS.escape(id);
		const drawn = [
			...list.querySelectorAll(
				`.fo-blk[data-block-id="${at}"], .fo-review-row[data-review-at="${at}"]`,
			),
		];
		const box = (
			how === "after"
				? drawn[drawn.length - 1]
				: how === "before"
					? drawn[0]
					: (drawn.find(
							(each) => !each.matches("[data-review-place=between]"),
						) ?? drawn[0])
		)?.getBoundingClientRect();
		if (!box) return false;
		if (how === "before") return box.top >= top - 8 && box.top < bottom;
		if (how === "after") return box.bottom > top && box.bottom + SLOT < bottom;
		const seen = Math.min(box.bottom, bottom) - Math.max(box.top, top);
		return seen >= Math.min(60, box.height * 0.6);
	};
}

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
				<b>{move ? MARKS.moved : "+"}</b>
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

/** Where a move ends, or starts. */
const endOf = (
	list: HTMLElement,
	{ key, move }: ReviewItem,
	place: "leaves" | "between",
) => {
	const rows = [...list.querySelectorAll<HTMLElement>(".fo-review-row")];
	if (place === "between")
		return (
			rows.find(
				({ dataset }) =>
					dataset.reviewKey === key && dataset.reviewPlace === "between",
			) ??
			// It is about to be there.
			[...list.querySelectorAll<HTMLElement>(".fo-review-slot")].find(
				({ dataset }) => dataset.reviewSlot?.endsWith(` ${key}`),
			)
		);
	return (
		rows.find(({ dataset }) => dataset.reviewLeaves === key) ??
		// One writes in it.
		list.querySelector<HTMLElement>(
			`.fo-blk[data-block-id="${CSS.escape(move?.from ?? "")}"]`,
		) ??
		undefined
	);
};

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
					? row.getBoundingClientRect().top + 15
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
			const out = Math.max(5, Math.min(18, edge - right - 1));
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

/** It takes its place: it springs up, and a ring goes out from it. */
function arrives(row: HTMLElement) {
	const kind = row.className.match(/ is-(added|removed|modified|moved)/)?.[1];
	const name = { added: "add", removed: "del", modified: "mod", moved: "move" }[
		kind ?? "modified"
	];
	const color = getComputedStyle(row).getPropertyValue(`--fo-ver-${name}`);
	row.animate(
		[
			{ boxShadow: `0 0 0 2px ${color}` },
			{ boxShadow: `0 0 0 3px ${color}`, offset: 0.3 },
			{ boxShadow: "0 0 0 14px transparent" },
		],
		{ duration: 800, easing: "ease-out" },
	);
	row.querySelector(".fo-versions-row-body")?.animate(
		[
			{ opacity: 0, filter: "blur(10px)", transform: "scale(0.94)" },
			{ opacity: 1, filter: "blur(0)", transform: "scale(1.02)", offset: 0.6 },
			{ opacity: 1, filter: "blur(0)", transform: "none" },
		],
		{ duration: 760, easing: "ease-out" },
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
	children,
}: {
	accepted: boolean;
	label: string;
	count: number;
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
				>
					{children}
				</button>
			)}
			onPress={() => review.decide(accepted, null)}
		>
			{(close) => {
				const fitting = accepted ? review.fitting() : count;
				const rest = count - fitting;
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
	const [shown, setShown] = useState(() => {
		try {
			return !localStorage.getItem(TIP_KEY);
		} catch {
			// It cannot be remembered, and must not come each time.
			return false;
		}
	});
	useEffect(() => {
		if (!shown) return;
		try {
			localStorage.setItem(TIP_KEY, "1");
		} catch {}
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
	const { groups, outcome, wide } = view;
	const own = groups.filter(
		({ set, items }) => set.id === OWN && !items[0].taken,
	).length;
	const count = groups.length;
	const fitting = outcome?.taken.size ?? 0;
	const apart = groups.find(({ key }) => !outcome?.taken.has(key));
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
			{apart ? (
				<button
					type="button"
					className="fo-review-tip fo-review-rest"
					onClick={() => review.getShown()?.session.goTo(apart.key)}
				>
					{t("review.rest", { count: count - fitting })}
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
	const { t, options, review, root, mac } = useRuntime();
	const typing = useEditor((s) => s.activeId !== null);
	const { groups, index, open, look } = view;
	const count = groups.length;

	useEffect(() => {
		const element = root.current;
		if (!element || !open) return;
		const onKeyDown = (event: KeyboardEvent) => {
			const { target, key, altKey, shiftKey } = event;
			if (event.defaultPrevented || !(target instanceof HTMLElement)) return;
			// In text these keys are for the text.
			if (target.closest(EDITABLE) || target.closest(".fo-versions")) return;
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
	}, [root, review, open, mac]);

	const alt = mac ? "⌥" : "Alt+";
	if (open && look === "after") return <Whole view={view} />;
	if (!open || look !== "diff") return null;
	return (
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
				{t("versions.position", { current: index + 1, total: count })}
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
					>
						<VersionIcons.Close size={18} />
					</DecideButton>
					<DecideButton accepted label={t("review.accept")} count={count}>
						<VersionIcons.Check size={18} />
					</DecideButton>
					{view.missed ? (
						<Missed count={view.missed} />
					) : count > 1 && !typing ? (
						<HoldTip />
					) : null}
				</>
			)}
		</div>
	);
}
