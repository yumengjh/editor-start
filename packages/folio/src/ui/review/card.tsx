import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { hasContent } from "../../model/schema";
import { blockIdOf } from "../../review/changes";
import { OWN, type ReviewSet } from "../../review/types";
import {
	diffBlock,
	diffLines,
	type TableCellChange,
} from "../../versions/inlineDiff";
import { useEditor, useRuntime } from "../context";
import { keepCaret } from "../domView";
import { codeOf, inlineDiffHtml, propBadges } from "../versions/DiffBlocks";
import { VersionIcons } from "../versions/icons";
import type { RowPlace } from "./layer";
import { moves, partsOf, type ReviewItem, type ReviewView } from "./session";
import { statesOf, useRewritten } from "./writing";

/*
 * What is said about the current change: by whom, why, what state it is in and
 * how it was. None of it is in the text, which would move by it: with room it
 * is beside the text, else above the bar at the bottom, or above the
 * keyboard's toolbar while one writes.
 */

const MARKS = { added: "+", removed: "−", modified: "~", moved: "↕" };

/** In the margin: what happens here, and which end of a move this is. */
export function Mark({
	item,
	leaves,
}: {
	item: ReviewItem;
	/** The block also goes elsewhere. */
	leaves?: ReviewItem;
}) {
	const { fit, kind } = item;
	const clash = fit.state === "conflict" || fit.state === "gone";
	const number = item.move?.number;
	const other = leaves !== item ? leaves?.move?.number : undefined;
	return (
		<span className="fo-versions-mark" aria-hidden="true">
			{clash ? (
				<b className="fo-review-clash">!</b>
			) : number ? (
				<span className="fo-review-number">{number}</span>
			) : (
				MARKS[kind]
			)}
			{other ? <span className="fo-review-number">{other}</span> : null}
		</span>
	);
}

const listIn = (root: HTMLElement | null) =>
	root?.querySelector<HTMLElement>(".fo-blocks") ?? null;

/** The row of a change, not where its block leaves. By comparing: a selector cannot have every character a key has. */
const rowOf = (list: HTMLElement, key: string) =>
	[...list.querySelectorAll<HTMLElement>(".fo-review-row")].find(
		({ dataset }) =>
			dataset.reviewKey === key && dataset.reviewPlace !== "leaves",
	);

/** Where a move ends, or starts. */
export const endOf = (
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

/** One end of a move: which one it is, and a way to the other. */
function MoveTag({ item, place }: { item: ReviewItem; place: RowPlace }) {
	const { t, review, store, root } = useRuntime();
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
				const list = listIn(root.current);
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

const sourcesOf = (item: ReviewItem) => item.taken?.from ?? partsOf(item);

/** The block as it was: in what one writes there is no place for what is gone. */
function Was({ item }: { item: ReviewItem }) {
	const { t } = useRuntime();
	const states = statesOf(item);
	// Then it is above the new one.
	const rewritten = useRewritten(item);
	const { before, after } = states ?? {};
	const lines = useMemo(() => {
		if (!before || !after || rewritten) return [];
		if (after.type === "code")
			return diffLines(codeOf(before), codeOf(after))
				.filter(({ kind }) => kind === "delete")
				.map(({ edits }) =>
					inlineDiffHtml(
						edits.map(({ text }) => ({ kind: "delete" as const, text })),
						"base",
					),
				);
		const { content, table } = diffBlock(before, after);
		if (after.type === "table")
			return (table?.cells ?? [])
				.filter(
					(cell): cell is Exclude<TableCellChange, { kind: "added" }> =>
						cell.kind !== "added",
				)
				.map((cell) =>
					inlineDiffHtml(
						cell.kind === "modified"
							? cell.edits
							: cell.before.map(({ text }) => ({ kind: "delete", text })),
						"base",
					),
				);
		return hasContent(before) && content.some(({ kind }) => kind === "delete")
			? [inlineDiffHtml(content, "base")]
			: [];
	}, [before, after, rewritten]);
	if (!lines.length) return null;
	return (
		<p
			className="fo-review-was"
			data-code={after?.type === "code" || undefined}
		>
			{t("review.was")}：
			{lines.map((html, i) => (
				<span
					// biome-ignore lint/suspicious/noArrayIndexKey: lines are positional
					key={i}
					// biome-ignore lint/security/noDangerouslySetInnerHtml: built from escaped runs (runsToHtml)
					dangerouslySetInnerHTML={{ __html: html }}
				/>
			))}
		</p>
	);
}

/** The card. Without anything to say, and to press, there is none. */
function Card({
	view,
	where,
	writing,
}: {
	view: ReviewView;
	where: "beside" | "below";
	writing: boolean;
}) {
	const { t, options, review, store, root } = useRuntime();
	const { spot } = view;
	const group = view.groups[view.index];
	if (!spot || !group) return null;
	const { item, leaves } = spot;
	const { fit, change, set, taken, move } = item;
	const own = set.id === OWN;
	const nameOf = (set: ReviewSet) =>
		set.by ?? (set.id === OWN ? t("review.me") : undefined);
	/** Each who proposed it, once for each reason. */
	const voices: Array<{ by?: string; why?: string }> = [];
	for (const source of sourcesOf(item)) {
		const name = nameOf(source.set);
		const by = item.edited
			? name
				? t("review.editedBy", { name })
				: t("review.edited")
			: name;
		// It is said once for all that belongs together.
		const why =
			source.change.why ??
			group.items
				.flatMap(sourcesOf)
				.find(
					({ set, change }) =>
						set.id === source.set.id && change.group === source.change.group,
				)?.change.why;
		if (
			(by || why) &&
			!voices.some((other) => other.by === by && other.why === why)
		)
			voices.push({ by, why });
	}
	const note = own && !taken && !options.readOnly;
	const row = view.rows.get(blockIdOf(change));
	const here = !leaves && row?.own?.key === item.key ? row : undefined;
	const others = [
		...new Set(
			here?.others.map(
				({ set, taken }) =>
					nameOf(taken?.from[0].set ?? set) ?? t("review.someone"),
			),
		),
	];
	/** What is changed here goes elsewhere as well. */
	const goes = here?.leaves;
	const runs = group.runs.length;
	const states =
		item.kind === "modified" && fit.before && fit.after
			? { before: fit.before, after: fit.after }
			: null;
	const clash =
		fit.state === "gone"
			? t("review.gone")
			: fit.state === "conflict" && change.after
				? t("review.changed")
				: null;
	const diff = states && diffBlock(states.before, states.after);
	const tick = diff?.props.find(({ key }) => key === "checked");
	const badges = diff
		? propBadges(
				{ ...diff, props: diff.props.filter((prop) => prop !== tick) },
				states.before,
				states.after,
				t,
			)
		: [];
	if (tick) badges.push(t(tick.after ? "review.ticked" : "review.unticked"));
	if (!move && change.moved && fit.state !== "gone")
		badges.push(t("review.arrives"));
	const tags = move || goes || runs > 1;
	const decides = where === "beside" && !options.readOnly;
	if (
		!voices.length &&
		!clash &&
		!badges.length &&
		!others.length &&
		!tags &&
		!writing &&
		!decides
	)
		return null;
	return (
		// biome-ignore lint/a11y/noStaticElementInteractions: a press on it leaves the caret in the text
		// biome-ignore lint/a11y/useKeyWithClickEvents: as above
		<aside
			className={`fo-review-card is-${where}`}
			aria-label={t("review.about")}
			onMouseDown={keepCaret}
			onPointerDown={(e) => e.stopPropagation()}
			onClick={(e) => e.stopPropagation()}
		>
			{decides ? <RowTools group={group.key} /> : null}
			{voices.map(({ by, why }) => (
				<p
					key={note ? item.key : `${by}\u0000${why}`}
					className={`fo-review-why${note ? " is-own" : ""}`}
				>
					{by ? <b>{by}</b> : null}
					{by && (why || note) ? "：" : null}
					{note ? (
						<input
							key={item.key}
							className="fo-review-note"
							defaultValue={change.why}
							placeholder={t("review.addNote")}
							aria-label={t("review.addNote")}
							onChange={(e) =>
								review.getShown()?.session.setNote(group.key, e.target.value)
							}
							onKeyDown={(e) => {
								if (e.nativeEvent.isComposing) return;
								if (e.key === "Enter" || e.key === "Escape") {
									e.preventDefault();
									e.currentTarget.blur();
									const list = listIn(root.current);
									const element = list && rowOf(list, item.key);
									element?.focus({ preventScroll: true });
								}
								e.stopPropagation();
							}}
						/>
					) : (
						why
					)}
				</p>
			))}
			{clash ? <p className="fo-review-clashes">{clash}</p> : null}
			{tags || badges.length ? (
				<div className="fo-versions-badges">
					{runs > 1 ? (
						<button
							type="button"
							className="fo-versions-badge fo-review-together"
							onClick={() =>
								review.getShown()?.session.goOn(item, (next) => {
									const list = listIn(root.current);
									const element = list && rowOf(list, next.key);
									if (element)
										element.scrollIntoView({
											block: "center",
											behavior: moves() ? "smooth" : "auto",
										});
									else store.scrollToBlock(next.at, "auto");
								})
							}
						>
							{t("review.together", { index: item.run + 1, count: runs })}
							{item.run + 1 < runs ? (
								<VersionIcons.ChevronDown size={13} />
							) : (
								<VersionIcons.ChevronUp size={13} />
							)}
						</button>
					) : null}
					{move ? (
						<MoveTag item={item} place={leaves ? "leaves" : "between"} />
					) : null}
					{goes ? <MoveTag item={goes} place="leaves" /> : null}
					{badges.map((badge) => (
						<span key={badge} className="fo-versions-badge">
							{badge}
						</span>
					))}
				</div>
			) : null}
			{others.length ? (
				<p className="fo-review-others">
					{t("review.others", { names: others.join(t("review.and")) })}
				</p>
			) : null}
			{writing ? <Was key={item.key} item={item} /> : null}
		</aside>
	);
}

/** From the text to the card, clear of the line of a move. */
const GAP = 28;
/** Narrower than this it is no longer read, and goes to the bottom. */
const LEAST = 168;
const MOST = 264;

/** How wide a card beside the text may be; 0: there is no room. */
function useBeside(): number {
	const { root } = useRuntime();
	const mode = useEditor((s) => s.mode);
	const [wide, setWide] = useState(0);
	// biome-ignore lint/correctness/useExhaustiveDependencies: another mode is another list
	useLayoutEffect(() => {
		const element = root.current;
		if (!element) return;
		const measure = () => {
			const list = listIn(element);
			if (!list) return;
			const scroller = list.closest<HTMLElement>("[data-scroller]");
			const edge = scroller
				? scroller.getBoundingClientRect().left +
					scroller.clientLeft +
					scroller.clientWidth
				: document.documentElement.clientWidth;
			const room = edge - list.getBoundingClientRect().right - GAP - 20;
			setWide(room < LEAST ? 0 : Math.min(Math.round(room), MOST));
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

/** One writes in the change the card is about. */
const useWriting = (view: ReviewView) => {
	const activeId = useEditor((s) => s.activeId);
	const { spot } = view;
	return Boolean(
		spot &&
			spot.item.set.id === OWN &&
			activeId === blockIdOf(spot.item.change),
	);
};

/** The card beside its change. */
export function Beside({ view }: { view: ReviewView }) {
	const ref = useRef<HTMLDivElement>(null);
	const wide = useBeside();
	const writing = useWriting(view);
	const [at, setAt] = useState<{ top: number; left: number } | null>(null);
	const { spot, go } = view;
	const key = spot?.item.key;
	const latest = useRef(spot);
	latest.current = spot;
	// biome-ignore lint/correctness/useExhaustiveDependencies: `writing` and `go` put another element there
	useLayoutEffect(() => {
		const anchor = ref.current;
		const list =
			anchor?.parentElement?.querySelector<HTMLElement>(".fo-blocks");
		if (!anchor || !list || !wide || !key) return;
		const measure = () => {
			const { current: now } = latest;
			if (!now) return;
			const { item, leaves } = now;
			const element = leaves
				? endOf(list, item, "leaves")
				: (rowOf(list, item.key) ??
					list.querySelector<HTMLElement>(
						`:scope .fo-blk[data-review-writing][data-block-id="${CSS.escape(blockIdOf(item.change))}"]`,
					));
			// Not drawn yet, or no longer: a long text is drawn as one gets there.
			if (!element) return setAt(null);
			const origin = anchor.getBoundingClientRect();
			const next = {
				top: Math.round(element.getBoundingClientRect().top - origin.top),
				left: Math.round(
					list.getBoundingClientRect().right - origin.left + GAP,
				),
			};
			setAt((was) =>
				was?.top === next.top && was.left === next.left ? was : next,
			);
		};
		let timers: ReturnType<typeof setTimeout>[] = [];
		// Rows that slide to their place are there after that.
		const follow = () => {
			for (const timer of timers) clearTimeout(timer);
			measure();
			timers = [120, 370, 650, 1030].map((ms) => setTimeout(measure, ms));
		};
		follow();
		const observer = new ResizeObserver(follow);
		observer.observe(list);
		document.addEventListener("scroll", measure, true);
		return () => {
			for (const timer of timers) clearTimeout(timer);
			observer.disconnect();
			document.removeEventListener("scroll", measure, true);
		};
	}, [key, spot?.leaves, wide, writing, go]);
	return (
		<div ref={ref} className="fo-review-beside">
			{wide && at ? (
				<div style={{ top: at.top, left: at.left, width: wide }}>
					<Card view={view} where="beside" writing={writing} />
				</div>
			) : null}
		</div>
	);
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
			const field = document.activeElement?.matches(".fo-review-note");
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

/** The card at the bottom, where there is no room beside the text. */
export function Below({
	view,
	typing = false,
}: {
	view: ReviewView;
	/** Above the keyboard's toolbar: only what one writes in is worth the room. */
	typing?: boolean;
}) {
	const ref = useRef<HTMLDivElement>(null);
	const wide = useBeside();
	const writing = useWriting(view);
	useAboveKeyboard(ref);
	return (
		<div ref={ref} className="fo-review-below">
			{wide || (typing && !writing) ? null : (
				<Card view={view} where="below" writing={writing} />
			)}
		</div>
	);
}
