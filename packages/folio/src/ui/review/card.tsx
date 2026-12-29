import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { getCompared } from "../../blocks/registry";
import { textOf } from "../../model/inline";
import { hasContent } from "../../model/schema";
import type { Block } from "../../model/types";
import { blockIdOf } from "../../review/changes";
import { OWN, type ReviewSet } from "../../review/types";
import { tableRows } from "../../versions/canonical";
import { diffBlock, diffLines } from "../../versions/inlineDiff";
import {
	type CardSource,
	LowCard,
	lineAt,
	listIn,
	type SideCard,
	useBeside,
	useFollow,
} from "../beside";
import { useEditor, useRuntime } from "../context";
import { keepCaret } from "../domView";
import { codeOf, inlineDiffHtml, propBadges } from "../versions/DiffBlocks";
import { VersionIcons } from "../versions/icons";
import type { ReviewHost } from "./host";
import type { RowPlace } from "./layer";
import {
	begins,
	isOption,
	moves,
	partsOf,
	type ReviewGroup,
	type ReviewItem,
	type ReviewView,
} from "./session";
import { lineEnd, seenOf } from "./sight";
import {
	cellName,
	lineKey,
	putLineBack,
	type WasInTable,
	type WasLine,
	wasInTable,
} from "./was";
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
	const clash =
		fit.state === "conflict" || fit.state === "gone" || item.choices;
	const number = item.move?.number;
	const other = leaves !== item ? leaves?.move?.number : undefined;
	return (
		<span className="fo-versions-mark" aria-hidden="true">
			{clash ? (
				<b className="fo-review-clash">
					{item.choices?.every(isOption) ? "?" : "!"}
				</b>
			) : number ? (
				<span className="fo-review-number">{number}</span>
			) : (
				MARKS[kind]
			)}
			{other ? <span className="fo-review-number">{other}</span> : null}
		</span>
	);
}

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

type Say = (key: string, values?: Record<string, string | number>) => string;

/** In a few words, what it does: to choose by. */
export function whatOf(item: ReviewItem, t: Say): string {
	const what = (item.choices && item.change.option) || whatHere(item, t);
	return item.along
		? t("review.what.along", { what, count: item.along })
		: what;
}

function whatHere({ change, kind, move, fit }: ReviewItem, t: Say): string {
	const { before } = change;
	const after = fit.after ?? change.after;
	if (!after || kind === "removed") return t("review.what.remove");
	if (move && move.after === undefined) return t("review.what.first");
	if (move?.after)
		return t("review.what.moveTo", { text: short(move.after, 12) });
	if (move || kind === "moved") return t("review.what.move");
	if (before && textOf(before.content) === textOf(after.content)) {
		const ticked = Boolean(after.props.checked);
		if (ticked !== Boolean(before.props.checked))
			return t(ticked ? "review.what.tick" : "review.what.untick");
		return t("review.what.change");
	}
	const text = begins(after);
	return text ? t("review.what.become", { text }) : t("review.what.change");
}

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
						else store.scrollToBlock(id, "center");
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

/** The cell of a table the caret is in, as "row:column". */
function useCell(id: string): string | undefined {
	const { root } = useRuntime();
	const [cell, setCell] = useState<string>();
	useLayoutEffect(() => {
		const look = () => {
			const at = document.activeElement?.closest<HTMLElement>("[data-cell]");
			if (
				at &&
				root.current?.contains(at) &&
				at.closest<HTMLElement>("[data-block-id]")?.dataset.blockId === id
			)
				setCell(at.dataset.cell);
		};
		look();
		document.addEventListener("focusin", look);
		return () => document.removeEventListener("focusin", look);
	}, [root, id]);
	return cell;
}

/** So many are shown beside the text without being asked for. */
const FEW = 4;
/** So much of a name, or of a row that is gone. */
const short = (text: string, most: number) =>
	text.length > most ? `${text.slice(0, most)}…` : text;

/** What was in a table, cell by cell in its order, and a way to each. The one with the caret stands out where it is. */
function WasTable({
	before,
	after,
	where,
	open,
	setOpen,
}: {
	before: Block;
	after: Block;
	where: "beside" | "below";
	/** All of it is shown. */
	open: boolean;
	setOpen: (open: boolean) => void;
}) {
	const { t, store, root, review, options } = useRuntime();
	const { id } = after;
	const cell = useCell(id);
	const all = useMemo(() => wasInTable(before, after), [before, after]);
	const isHere = (was: WasInTable) =>
		was.kind === "cell" && `${was.row}:${was.column}` === cell;
	const here = all.findIndex(isHere);
	const ref = useRef<HTMLDivElement>(null);
	const latest = useRef({ here, setOpen });
	latest.current = { here, setOpen };
	const pointed = review.getShown()?.session.pointed;
	const told = pointed?.block === id ? pointed : null;
	/** The line whose mark in the table was pressed, until the caret goes on. */
	const [mark, setMark] = useState<{ line: string; cell: typeof cell }>();
	const line = mark && mark.cell === cell ? mark.line : null;
	// biome-ignore lint/correctness/useExhaustiveDependencies: a mark was pressed, also the same one again
	useEffect(() => {
		const session = review.getShown()?.session;
		if (!told || !session) return;
		session.pointed = null;
		setMark({ line: told.line, cell });
		latest.current.setOpen(true);
	}, [told]);
	// biome-ignore lint/correctness/useExhaustiveDependencies: another cell has the caret
	useEffect(() => {
		const { here, setOpen } = latest.current;
		if (where === "beside" && here >= FEW) setOpen(true);
	}, [cell, where]);
	// biome-ignore lint/correctness/useExhaustiveDependencies: another one stands out, or more are there
	useLayoutEffect(() => {
		const line =
			ref.current?.querySelector<HTMLElement>(".is-told") ??
			ref.current?.querySelector<HTMLElement>(".is-here");
		// At the bottom all of the card is scrolled, not the lines alone.
		const list = line?.closest<HTMLElement>(
			where === "below" ? ".fo-review-card" : ".fo-review-cells",
		);
		if (!line || !list) return;
		// Only the list: the page stays where it is.
		const [at, port] = [line, list].map((e) => e.getBoundingClientRect());
		if (at.top < port.top + 12) list.scrollTop -= port.top + 12 - at.top;
		else if (at.bottom > port.bottom - 12)
			list.scrollTop += at.bottom - port.bottom + 12;
	}, [here, open, line]);
	/** With a finger it is scrolled there, and the card is not dragged. */
	const scrolls = (list: HTMLElement | null) => {
		list?.toggleAttribute(
			"data-scrolls",
			list.scrollHeight > list.clientHeight + 1,
		);
	};
	if (!all.length) return null;
	// At the bottom there is room for one.
	const first = where === "beside" ? 0 : Math.max(0, here);
	const few = where === "beside" ? FEW : here >= 0 || all.length === 1 ? 1 : 0;
	const shown = open ? all : all.slice(first, first + few);
	const rest = all.length - few;
	const go = (row: number, column: number) => {
		const end = textOf(tableRows(after)?.[row]?.[column]).length;
		store.focus(id, { cell: [row, column], start: end, end });
		const box = root.current
			?.querySelector(`[data-block-id="${CSS.escape(id)}"]`)
			?.querySelector(`[data-cell="${row}:${column}"]`);
		box?.scrollIntoView({ block: "nearest", inline: "nearest" });
	};
	const putBack = (was: WasLine) => {
		store.updateProps(id, putLineBack(before, after, was));
		if (was.kind === "row") go(was.at, 0);
		else go(0, was.at);
	};
	const more =
		rest > 0 ? (
			<button
				type="button"
				className="fo-review-more"
				aria-expanded={open}
				onClick={(e) => {
					e.stopPropagation();
					setOpen(!open);
				}}
			>
				{open
					? t("review.fewer")
					: t(few ? "review.more" : "review.wasMany", { count: rest })}
				{open ? (
					<VersionIcons.ChevronUp size={13} />
				) : (
					<VersionIcons.ChevronDown size={13} />
				)}
			</button>
		) : null;
	/** At the bottom a line of its own would be hidden: there is little room. */
	const aside = where === "below";
	return (
		<div ref={ref} className="fo-review-was is-table">
			{shown.length || aside ? (
				<div className="fo-review-was-head">
					{shown.length ? <span>{t("review.was")}</span> : null}
					{aside ? more : null}
				</div>
			) : null}
			<div ref={scrolls} className="fo-review-cells">
				{shown.map((was) => {
					if (was.kind !== "cell")
						return (
							<div
								key={lineKey(was)}
								className={`fo-review-cell${lineKey(was) === line ? " is-told" : ""}`}
							>
								{was.back && !options.readOnly ? (
									<button
										type="button"
										className="fo-review-back-line"
										title={t("review.putBackLine")}
										onClick={(e) => {
											e.stopPropagation();
											putBack(was);
										}}
									>
										{t("review.putBack")}
									</button>
								) : null}
								<b>
									{t(`review.gone${was.kind === "row" ? "Row" : "Column"}`)}
								</b>
								<span className="fo-versions-del">
									{was.texts.length
										? short(was.texts.join(t("review.and")), 60)
										: t("review.nothing")}
								</span>
							</div>
						);
					const { row, column, edits } = was;
					const name = cellName(after, row, column);
					return (
						<button
							key={`${row}:${column}`}
							type="button"
							className={`fo-review-cell${isHere(was) ? " is-here" : ""}`}
							title={t("review.toCell")}
							onClick={(e) => {
								e.stopPropagation();
								go(row, column);
							}}
						>
							<b>
								{name
									? name.map((part) => short(part, 12)).join(" · ")
									: t("review.cell", { row: row + 1, column: column + 1 })}
							</b>
							<span
								// biome-ignore lint/security/noDangerouslySetInnerHtml: built from escaped runs (runsToHtml)
								dangerouslySetInnerHTML={{
									__html: inlineDiffHtml(edits, "base"),
								}}
							/>
						</button>
					);
				})}
			</div>
			{aside ? null : more}
		</div>
	);
}

/** The block as it was: in what one writes there is no place for what is gone. */
function Was({
	item,
	...more
}: {
	item: ReviewItem;
	where: "beside" | "below";
	open: boolean;
	setOpen: (open: boolean) => void;
}) {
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
		if (after.type === "table") return [];
		const { content } = diffBlock(before, after);
		return hasContent(before) && content.some(({ kind }) => kind === "delete")
			? [inlineDiffHtml(content, "base")]
			: [];
	}, [before, after, rewritten]);
	if (before && after?.type === "table")
		return <WasTable before={before} after={after} {...more} />;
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

/** What a card is about. */
interface About {
	group: ReviewGroup;
	item: ReviewItem;
	leaves: boolean;
	current: boolean;
}

/** A card. Without anything to say there is none: who changed it is not enough. */
function Card({
	view,
	about: { group, item, leaves, current },
	where,
	writing,
	joined = false,
}: {
	view: ReviewView;
	about: About;
	where: "beside" | "below";
	writing: boolean;
	/** On a card with more: also when there is nothing to say but to decide. */
	joined?: boolean;
}) {
	const { t, options, review, store, root } = useRuntime();
	/** The change all of whose old words are shown. */
	const [opened, setOpened] = useState<string>();
	const { fit, change, set, taken, move } = item;
	const own = set.id === OWN;
	const nameOf = (set: ReviewSet) =>
		set.by ?? (set.id === OWN ? t("review.me") : undefined);
	const { choices } = item;
	const versions = choices?.every(isOption);
	const whyOf = (each: ReviewItem) =>
		each.change.why ??
		partsOf(each).find(({ change }) => change.why)?.change.why;
	const whys = new Set(versions ? choices?.map(whyOf) : []);
	/** Of all the versions: it is said above them, and not with each. */
	const shared = versions
		? (set.why ?? (whys.size === 1 ? [...whys][0] : undefined))
		: undefined;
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
		// Of versions each has its own with its name.
		const why = versions
			? (source.set.why ?? shared)
			: (source.change.why ??
				group.items
					.flatMap(sourcesOf)
					.find(
						({ set, change }) =>
							set.id === source.set.id && change.group === source.change.group,
					)?.change.why);
		if (
			(by || why) &&
			!voices.some((other) => other.by === by && other.why === why)
		)
			voices.push({ by, why });
	}
	const note = current && own && !taken && !options.readOnly;
	const row = view.rows.get(blockIdOf(change));
	const here = !leaves && row?.own?.key === item.key ? row : undefined;
	const others = [
		...new Set(
			here?.others.flatMap((other) =>
				choices?.some(({ key }) => key === other.key)
					? []
					: [
							nameOf(other.taken?.from[0].set ?? other.set) ??
								t("review.someone"),
						],
			),
		),
	];
	/** What is changed here goes elsewhere as well. */
	const goes = current ? here?.leaves : undefined;
	const runs = current ? group.runs.length : 1;
	const states =
		current && item.kind === "modified" && fit.before && fit.after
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
	/** It tells what is different itself. */
	const tells = states && getCompared(states.after.type);
	const badges = diff
		? propBadges(
				{
					...diff,
					props: tells ? [] : diff.props.filter((prop) => prop !== tick),
				},
				states.before,
				states.after,
				t,
			)
		: [];
	if (tick) badges.push(t(tick.after ? "review.ticked" : "review.unticked"));
	if (current && !move && change.moved && fit.state !== "gone")
		badges.push(t("review.arrives"));
	const moving = current ? move : undefined;
	const tags = moving || goes || runs > 1;
	const decides = where === "beside" && !options.readOnly;
	const open = opened === item.key && writing;
	const was = writing ? (
		<Was
			key={item.key}
			item={item}
			where={where}
			open={open}
			setOpen={(open) => setOpened(open ? item.key : undefined)}
		/>
	) : null;
	if (
		!joined &&
		!note &&
		!clash &&
		!choices &&
		!badges.length &&
		!others.length &&
		!tags &&
		!was &&
		!voices.some(({ why }) => why)
	)
		return null;
	return (
		// biome-ignore lint/a11y/noStaticElementInteractions: a press on it leaves the caret in the text
		// biome-ignore lint/a11y/useKeyWithClickEvents: as above
		<aside
			className={`${joined ? "fo-review-joined" : `fo-review-card is-${where}`}${current ? " is-current" : ""}${open ? " is-open" : ""}${choices ? " has-choices" : ""}`}
			aria-label={t("review.about")}
			onMouseDown={keepCaret}
			onPointerDown={(e) => e.stopPropagation()}
			onClick={(e) => {
				e.stopPropagation();
				if (!current)
					review.getShown()?.session.goTo(group.key, false, {
						key: item.key,
						leaves: false,
					});
			}}
		>
			{decides && !group.busy ? <RowTools group={group.key} /> : null}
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
									else store.scrollToBlock(next.at, "center");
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
					{moving ? (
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
			{choices ? (
				<div className="fo-review-choices">
					<div className="fo-review-choose">
						<p className="fo-review-clashes">
							{t(versions ? "review.versions" : "review.choose", {
								count: choices.length,
							})}
						</p>
						{versions && !options.readOnly ? (
							<button
								type="button"
								className="fo-review-none"
								onClick={(e) => {
									e.stopPropagation();
									review.decide(
										false,
										choices.map((each) => each.group),
									);
								}}
							>
								{t("review.none")}
							</button>
						) : null}
					</div>
					{choices.map((each) => {
						const said = whyOf(each);
						const why = versions && said === shared ? undefined : said;
						// By whom, where that is not the same for all.
						const name = choices.every(({ set }) => set.by === each.set.by)
							? undefined
							: nameOf(each.set);
						const chosen = each.key === item.key;
						return (
							<button
								key={each.key}
								type="button"
								className="fo-review-choice"
								aria-pressed={chosen}
								onClick={(e) => {
									e.stopPropagation();
									review.getShown()?.session.goTo(each.group, true, {
										key: each.key,
										leaves: false,
									});
								}}
							>
								<b>{whatOf(each, t)}</b>
								{(!chosen || versions) && (name || why) ? (
									<span>{[name, why].filter(Boolean).join("：")}</span>
								) : null}
							</button>
						);
					})}
					<p>{t(versions ? "review.versionsHow" : "review.chooseHow")}</p>
				</div>
			) : null}
			{others.length ? (
				<p className="fo-review-others">
					{t("review.others", { names: others.join(t("review.and")) })}
				</p>
			) : null}
			{was}
		</aside>
	);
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

/** So far a row reaches out of the text. */
const LEDGE = 10;

/** Where the changes are drawn, by their keys. */
function rowsIn(list: HTMLElement) {
	const rows = new Map<string, HTMLElement>();
	for (const row of list.querySelectorAll<HTMLElement>(".fo-review-row")) {
		const { reviewKey, reviewPlace } = row.dataset;
		if (reviewKey && reviewPlace !== "leaves") rows.set(reviewKey, row);
	}
	return (item: ReviewItem, leaves: boolean) =>
		leaves
			? endOf(list, item, "leaves")
			: (rows.get(item.key) ??
				list.querySelector<HTMLElement>(
					`:scope .fo-blk[data-review-writing][data-block-id="${CSS.escape(blockIdOf(item.change))}"]`,
				));
}

/** The cards to show: where a reason is given, or where one has to choose. */
function aboutAll(view: ReviewView, all: boolean): About[] {
	const { groups, index, spot } = view;
	const out: About[] = [];
	groups.forEach((group, i) => {
		const current = i === index;
		if (!current && !all) return;
		const said = new Set<string>();
		const reasons = (item: ReviewItem) =>
			sourcesOf(item)
				.map(({ change }) => change.why ?? "")
				.join("\u0000");
		if (current && spot) {
			said.add(reasons(spot.item));
			said.add(reasons(group.items[0]));
			out.push({ group, ...spot, current });
		}
		if (!all) return;
		for (const item of group.items) {
			if (current && item.key === spot?.item.key) continue;
			const why = reasons(item);
			const chooses =
				item.fit.state === "gone" ||
				item.fit.state === "conflict" ||
				Boolean(item.choices);
			// It is said once for all that belongs together.
			if (!chooses && (said.has(why) || !why.replaceAll("\u0000", ""))) {
				if (!view.rows.get(blockIdOf(item.change))?.others.length) continue;
			}
			said.add(why);
			out.push({ group, item, leaves: false, current: false });
		}
	});
	return out;
}

/** Left of the marks in the margin; nearer where the margin is small, as on a phone. */
const OUT = 20;

/** The text a change conflicts with, right above the row of the change. */
function above(row: HTMLElement | null | undefined): HTMLElement | null {
	const block = row?.previousElementSibling;
	return row?.dataset.reviewHeld === "below" && block instanceof HTMLElement
		? block
		: null;
}

/**
 * The places that are decided on together may be far apart: out of each frame
 * goes a short line to the left, and one down the margin joins them. The two
 * texts of a conflict, to choose from, are joined in the same way.
 */
export function Together({ view }: { view: ReviewView }) {
	const { store } = useRuntime();
	const ref = useRef<SVGSVGElement>(null);
	const group = view.groups[view.index];
	const latest = useRef(group);
	latest.current = group;
	const listOf = () =>
		ref.current
			?.closest(".fo-review-beside")
			?.parentElement?.querySelector<HTMLElement>(".fo-blocks") ?? null;
	const lay = () => {
		const line = ref.current?.firstElementChild;
		const list = listOf();
		const { current: now } = latest;
		if (!ref.current || !line || !list) return;
		const find = rowsIn(list);
		const places: { item: ReviewItem; row?: HTMLElement | null }[] = (
			now?.runs ?? []
		).map((item) => ({ item, row: find(item, false) }));
		// Among several places the line is about those.
		if (places.length === 1) {
			const [{ item, row }] = places;
			const block = above(row);
			if (block) places.unshift({ item, row: block });
		}
		if (places.length < 2) return line.setAttribute("d", "");
		const origin = ref.current.getBoundingClientRect();
		const all = list.getBoundingClientRect();
		const drawn = list.querySelector<HTMLElement>(".fo-blk[data-block-id]");
		const first = store.indexOf(drawn?.dataset.blockId ?? "");
		/** Where the frames begin. */
		let left: number | null = null;
		const ends = places.map(({ item, row }) => {
			if (!row) {
				// A long text is only drawn where one is: the line goes on that way.
				const above = store.indexOf(item.at) < first;
				return { y: (above ? all.top : all.bottom) - origin.top, row: false };
			}
			const box = seenOf(row).getBoundingClientRect();
			// The frame of a row is as wide as the row; that of a block is wider.
			if (row.matches(".fo-review-row"))
				left ??= row.getBoundingClientRect().left;
			// Below the mark, which is at the first line.
			const y = Math.min(box.top + 31, box.bottom - 7) - origin.top;
			return { y: Math.round(y) + 0.5, row: true };
		});
		const from = left ?? all.left - LEDGE;
		const port =
			list.closest("[data-scroller]")?.getBoundingClientRect().left ?? 0;
		const x = Math.round(Math.max(from - OUT, port + 3) - origin.left) + 0.5;
		const top = Math.min(...ends.map(({ y }) => y));
		const bottom = Math.max(...ends.map(({ y }) => y));
		const edge = from - origin.left;
		line.setAttribute(
			"d",
			`M${x} ${top}V${bottom}${ends
				.filter(({ row }) => row)
				.map(({ y }) => `M${x} ${y}H${edge}`)
				.join("")}`,
		);
	};
	useFollow(listOf, lay);
	return (
		<svg
			ref={ref}
			className="fo-review-ties fo-review-joins"
			aria-hidden="true"
		>
			<path className="is-current" />
		</svg>
	);
}

/** Beside the text: it can be written in while one writes in its change. */
function BesideCard({ view, about }: { view: ReviewView; about: About }) {
	const writing = useWriting(view);
	return (
		<Card
			view={view}
			about={about}
			where="beside"
			writing={writing && about.current}
		/>
	);
}

/**
 * What there is to say and to decide about one of these blocks, on the card of
 * who is why it changes: about the current change, else about the first.
 */
export function Joined({
	view,
	blocks,
	where,
}: {
	view: ReviewView;
	blocks: readonly string[];
	where: "beside" | "below";
}) {
	const writing = useWriting(view);
	const { groups, index, spot } = view;
	const isHere = ({ change }: ReviewItem) => blocks.includes(blockIdOf(change));
	const now = groups[index];
	const group = now?.items.some(isHere)
		? now
		: groups.find(({ items }) => items.some(isHere));
	const current = group === now;
	const item =
		current && spot && isHere(spot.item)
			? spot.item
			: group?.items.find(isHere);
	if (!group || !item) return null;
	return (
		<Card
			view={view}
			about={{ group, item, leaves: false, current }}
			where={where}
			writing={writing && current}
			joined
		/>
	);
}

/**
 * The cards beside their changes, for the column they share with others.
 * `elsewhere`: blocks whose changes are on the card of somebody else.
 */
export function reviewCards(
	view: ReviewView,
	all: boolean,
	review: ReviewHost,
	elsewhere: ReadonlySet<string>,
): SideCard[] {
	const cards = aboutAll(view, all).filter(
		({ item }) => !elsewhere.has(blockIdOf(item.change)),
	);
	const source: CardSource = {
		places: review.getShown()?.session.dragged ?? new Map(),
		locate(list) {
			const find = rowsIn(list);
			const byKey = new Map(cards.map((about) => [about.item.key, about]));
			return (key) => {
				const about = byKey.get(key);
				const row = about && find(about.item, about.leaves);
				if (!row) return null;
				const box = seenOf(row).getBoundingClientRect();
				return {
					row,
					// A sticker may reach out of the text, to under the buttons.
					top: Math.max(box.top, list.getBoundingClientRect().top),
					from: {
						...lineEnd(row, lineAt(box)),
						via: row.getBoundingClientRect().right,
					},
				};
			};
		},
	};
	return cards.map((about) => ({
		key: about.item.key,
		source,
		current: about.current,
		body: <BesideCard view={view} about={about} />,
	}));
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
	const { review } = useRuntime();
	const wide = useBeside();
	const writing = useWriting(view);
	const [about] = wide || (typing && !writing) ? [] : aboutAll(view, false);
	return (
		<LowCard
			place={typing ? "typing" : "below"}
			places={review.getShown()?.session.dragged ?? new Map()}
			find={(list) => {
				const row = about && rowsIn(list)(about.item, about.leaves);
				return row ? { box: seenOf(row).getBoundingClientRect() } : null;
			}}
		>
			{about ? (
				<Card view={view} about={about} where="below" writing={writing} />
			) : null}
		</LowCard>
	);
}
