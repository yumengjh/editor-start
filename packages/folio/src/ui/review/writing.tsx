import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { rangeForOffsets } from "../../dom/selection";
import { textOf } from "../../model/inline";
import { hasContent } from "../../model/schema";
import type { Block, Run } from "../../model/types";
import {
	diffBlock,
	diffLines,
	type InlineEdit,
} from "../../versions/inlineDiff";
import { RuntimeContext, useRuntime } from "../context";
import { shadowRuntime } from "../shadow";
import {
	Badges,
	codeOf,
	inlineDiffHtml,
	isRewritten,
	ModifiedBlock,
	propBadges,
} from "../versions/DiffBlocks";
import { MARKS, RowTools, Says } from "./layer";
import type { ReviewItem, ReviewRows } from "./session";

/*
 * One writes in a change. The block takes the place of the row, and the caret
 * is in it, so it must stay one and the same: what makes it a change is drawn
 * around it (`Over`, `Under`), and what is new in it is measured and coloured
 * from outside (`Words`).
 */

export interface WritingProps {
	item: ReviewItem;
	rows: ReviewRows;
	current: boolean;
	/** It was drawn as a change before: all that was said there stays. Not while one only begins to write. */
	whole: boolean;
}

/** Both states of a text, code or table that is changed, not new. */
function statesOf({ fit, kind }: ReviewItem) {
	const { before, after } = fit;
	if (kind !== "modified" || !before || !after) return null;
	const alike =
		hasContent(before) && hasContent(after)
			? true
			: before.type === after.type &&
				(after.type === "code" || after.type === "table");
	return alike ? { before, after } : null;
}

/** As it was when one came: the text must not jump while one writes. */
const useRewritten = (item: ReviewItem) =>
	useState(() => {
		const states = statesOf(item);
		return Boolean(
			states &&
				isRewritten(
					states.before,
					states.after,
					diffBlock(states.before, states.after),
				),
		);
	})[0];

/** The block as it was, if something of it is gone. */
function Was({ item, whole }: { item: ReviewItem; whole: boolean }) {
	const runtime = useRuntime();
	const states = statesOf(item);
	const { t } = runtime;
	const { before, after } = states ?? {};
	const gone = useMemo(() => {
		if (!before || !after) return false;
		if (after.type === "code")
			return diffLines(codeOf(before), codeOf(after)).some(
				({ kind }) => kind === "delete",
			);
		const { content, table } = diffBlock(before, after);
		return after.type === "table"
			? Boolean(table?.cells.some(({ kind }) => kind !== "added"))
			: content.some(({ kind }) => kind === "delete");
	}, [before, after]);
	if (!before || !after || !(gone || whole)) return null;
	const text = !whole && hasContent(before);
	return (
		// biome-ignore lint/a11y/noStaticElementInteractions: a press here must not take the caret away
		<div
			className={`fo-review-was${whole ? " is-whole" : text ? " is-text" : ""}`}
			onPointerDown={(e) => e.stopPropagation()}
			onMouseDown={(e) => {
				e.stopPropagation();
				e.preventDefault();
			}}
		>
			{whole ? null : text ? (
				<p className="fo-review-why">
					{t("review.was")}：
					<span
						// biome-ignore lint/security/noDangerouslySetInnerHtml: built from escaped runs (runsToHtml)
						dangerouslySetInnerHTML={{
							__html: inlineDiffHtml(diffBlock(before, after).content, "base"),
						}}
					/>
				</p>
			) : (
				<p className="fo-review-why">{t("review.was")}</p>
			)}
			{text ? null : (
				<RuntimeContext.Provider value={shadowRuntime(runtime)}>
					<ModifiedBlock
						before={before}
						after={after}
						index={0}
						ordinal={0}
						side="base"
					/>
				</RuntimeContext.Provider>
			)}
		</div>
	);
}

/** Around the text and above it. */
export function Over({ item, rows, current, whole }: WritingProps) {
	const { t } = useRuntime();
	const rewritten = useRewritten(item);
	const { before, after } = item.fit;
	const badges =
		whole && item.kind === "modified" && before && after
			? propBadges(diffBlock(before, after), before, after, t)
			: [];
	return (
		<>
			<div
				className={`fo-review-on is-${item.kind}${current ? " is-current" : ""}`}
				data-part={item.part}
				aria-hidden="true"
			>
				<span className="fo-versions-mark">{MARKS[item.kind]}</span>
			</div>
			{whole ? (
				// biome-ignore lint/a11y/noStaticElementInteractions: a press here must not take the caret away
				<div
					className="fo-review-says"
					onPointerDown={(e) => e.stopPropagation()}
					onMouseDown={(e) => {
						e.stopPropagation();
						e.preventDefault();
					}}
				>
					<Says
						item={item}
						place="own"
						current={current}
						leaves={rows.leaves}
						others={rows.others.length}
						other={rows.others[0]}
						writing
					/>
					<Badges badges={badges} />
				</div>
			) : null}
			{whole && rewritten ? <Was item={item} whole /> : null}
		</>
	);
}

/** On the text and below it. */
export function Under({ item, whole }: WritingProps) {
	const rewritten = useRewritten(item);
	const head = !item.part || item.part === "first";
	return (
		<>
			<Words item={item} whole={rewritten} />
			{whole && !rewritten ? <Was item={item} whole={false} /> : null}
			{whole && head ? <RowTools group={item.group} /> : null}
		</>
	);
}

type Mark = (rect: DOMRect, kind: "word" | "block" | "format") => void;

/** What is new in a text, where it is on the screen. */
function markText(
	text: HTMLElement,
	before: Run[],
	after: Run[],
	edits: (content: Run[]) => readonly InlineEdit[],
	mark: Mark,
) {
	// While an input method is at it, the text is ahead of the document.
	const written = text.textContent ?? "";
	const ahead = written !== textOf(after);
	let at = 0;
	for (const { kind, text: part } of edits(
		ahead ? [{ text: written }] : after,
	)) {
		if (kind === "delete") continue;
		const end = at + part.length;
		if (kind === "insert" || (kind === "format" && !ahead && before.length))
			for (const rect of rangeForOffsets(text, at, end).getClientRects())
				if (rect.width) mark(rect, kind === "insert" ? "word" : "format");
		at = end;
	}
}

function markBlock(
	block: HTMLElement,
	before: Block,
	after: Block,
	whole: boolean,
	mark: Mark,
) {
	const body = block.querySelector<HTMLElement>(":scope > .fo-blk-body");
	if (!body) return;
	if (after.type === "code") {
		const lines = body.querySelectorAll<HTMLElement>(".fo-ln");
		let at = 0;
		for (const { kind } of diffLines(codeOf(before), codeOf(after))) {
			if (kind === "delete") continue;
			const line = lines[at++];
			if (line && kind === "insert")
				mark(line.getBoundingClientRect(), "block");
		}
		return;
	}
	if (after.type === "table") {
		for (const cell of diffBlock(before, after).table?.cells ?? []) {
			if (cell.kind === "removed") continue;
			const box = body.querySelector<HTMLElement>(
				`[data-cell="${cell.row}:${cell.column}"]`,
			);
			if (!box) continue;
			const text = box.querySelector<HTMLElement>("[data-rich]");
			if (cell.kind === "added" || !text)
				mark(box.getBoundingClientRect(), "block");
			else {
				const now = cell.edits.filter(({ kind }) => kind !== "delete");
				markText(
					text,
					[{ text: "" }],
					now.map(({ text: part }) => ({ text: part })),
					() => cell.edits,
					mark,
				);
			}
		}
		return;
	}
	const text = body.querySelector<HTMLElement>("[data-rich]");
	if (!text) return;
	if (whole) mark(text.getBoundingClientRect(), "block");
	else
		markText(
			text,
			before.content ?? [],
			after.content ?? [],
			(content) => diffBlock(before, { ...after, content }).content,
			mark,
		);
}

/** Colours what is new, from outside: the text is the browser's while one writes. */
function Words({ item, whole }: { item: ReviewItem; whole: boolean }) {
	const ref = useRef<HTMLDivElement>(null);
	const latest = useRef(item);
	latest.current = item;
	const measure = useRef(() => {});
	useLayoutEffect(() => {
		const layer = ref.current;
		const block = layer?.closest<HTMLElement>(".fo-blk[data-block-id]");
		if (!layer || !block) return;
		let frame = 0;
		measure.current = () => {
			cancelAnimationFrame(frame);
			frame = 0;
			const states = statesOf(latest.current);
			const marks: HTMLElement[] = [];
			if (states) {
				const origin = layer.getBoundingClientRect();
				// What is scrolled out of a wide table or code is not marked beside it.
				const port = block
					.querySelector(".fo-table-scroll, .fo-code-block")
					?.getBoundingClientRect();
				markBlock(block, states.before, states.after, whole, (rect, kind) => {
					const left = Math.max(rect.left, port?.left ?? rect.left);
					const right = Math.min(rect.right, port?.right ?? rect.right);
					if (right <= left) return;
					const box = document.createElement("i");
					box.className = `is-${kind}`;
					box.style.cssText = `left:${left - origin.left}px;top:${rect.top - origin.top}px;width:${right - left}px;height:${rect.height}px`;
					marks.push(box);
				});
			}
			layer.replaceChildren(...marks);
		};
		const soon = () => {
			frame ||= requestAnimationFrame(() => measure.current());
		};
		const observer = new ResizeObserver(soon);
		observer.observe(block);
		block.addEventListener("input", soon);
		block.addEventListener("scroll", soon, true);
		return () => {
			cancelAnimationFrame(frame);
			observer.disconnect();
			block.removeEventListener("input", soon);
			block.removeEventListener("scroll", soon, true);
		};
	}, [whole]);
	// biome-ignore lint/correctness/useExhaustiveDependencies: another item is another text
	useLayoutEffect(() => measure.current(), [item, whole]);
	return <div ref={ref} className="fo-review-words" aria-hidden="true" />;
}
