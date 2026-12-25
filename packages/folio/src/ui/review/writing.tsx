import { useLayoutEffect, useRef, useState } from "react";
import { rangeForOffsets } from "../../dom/selection";
import { textOf } from "../../model/inline";
import { hasContent } from "../../model/schema";
import type { Block, Run } from "../../model/types";
import {
	diffBlock,
	diffLines,
	type InlineEdit,
} from "../../versions/inlineDiff";
import { tableGrid } from "../../versions/tableGrid";
import { RuntimeContext, useRuntime } from "../context";
import { shadowRuntime } from "../shadow";
import { codeOf, isRewritten, ModifiedBlock } from "../versions/DiffBlocks";
import { Mark } from "./card";
import type { ReviewItem } from "./session";
import { lineKey, wasInTable } from "./was";

/*
 * One writes in a change. The block takes the place of the row, and the caret
 * is in it, so it must stay one and the same: what makes it a change is drawn
 * around it (`Over`, `Under`), and what is new in it is measured and coloured
 * from outside (`Words`).
 */

export interface WritingProps {
	item: ReviewItem;
	current: boolean;
	/** It was drawn as a change before: it keeps its measures. Not while one only begins to write. */
	whole: boolean;
}

/** Both states of a text, code or table that is changed, not new. */
export function statesOf({ fit, kind }: ReviewItem) {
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
export const useRewritten = (item: ReviewItem) =>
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

/** Around the text, and the old one above it where all of it is new. */
export function Over({ item, current, whole }: WritingProps) {
	const runtime = useRuntime();
	const states = statesOf(item);
	const rewritten = useRewritten(item);
	return (
		<>
			<div
				className={`fo-review-on is-${item.kind}${current ? " is-current" : ""}`}
				data-part={item.part}
				aria-hidden="true"
			>
				<Mark item={item} />
			</div>
			{whole && rewritten && states ? (
				// biome-ignore lint/a11y/noStaticElementInteractions: a press here must not take the caret away
				<div
					className="fo-review-was"
					onPointerDown={(e) => e.stopPropagation()}
					onMouseDown={(e) => {
						e.stopPropagation();
						e.preventDefault();
					}}
				>
					<RuntimeContext.Provider value={shadowRuntime(runtime)}>
						<ModifiedBlock
							before={states.before}
							after={states.after}
							index={0}
							ordinal={0}
							side="base"
						/>
					</RuntimeContext.Provider>
				</div>
			) : null}
		</>
	);
}

/** On the text. */
export const Under = ({ item }: WritingProps) => (
	<Words item={item} whole={useRewritten(item)} />
);

type Draw = (rect: DOMRect, kind: "word" | "block" | "format" | "box") => void;

/** What is new in a text, where it is on the screen. */
function markText(
	text: HTMLElement,
	before: Run[],
	after: Run[],
	edits: (content: Run[]) => readonly InlineEdit[],
	mark: Draw,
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
	mark: Draw,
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
		const { rows, columns, cells } = tableGrid(before, after);
		cells.forEach((line, r) => {
			line.forEach((cell, c) => {
				if (cell.kind !== "added" && cell.kind !== "modified") return;
				const box = body.querySelector<HTMLElement>(
					`[data-cell="${rows[r].after}:${columns[c].after}"]`,
				);
				if (!box) return;
				const text = box.querySelector<HTMLElement>("[data-rich]");
				if (cell.kind === "added" || !text) {
					mark(box.getBoundingClientRect(), "block");
					return;
				}
				const now = cell.edits.filter(({ kind }) => kind !== "delete");
				markText(
					text,
					[{ text: "" }],
					now.map(({ text: part }) => ({ text: part })),
					() => cell.edits,
					mark,
				);
			});
		});
		return;
	}
	const box = body.querySelector(".fo-todo-box");
	if (box && Boolean(before.props.checked) !== Boolean(after.props.checked))
		mark(box.getBoundingClientRect(), "box");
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

/** Where rows and columns of a table are gone: a line, and what tells of them. */
function markGone(block: HTMLElement, before: Block, after: Block) {
	const at = new Map<string, string>();
	// Several at one place are one mark; it leads to the first.
	for (const was of wasInTable(before, after))
		if (was.kind !== "cell" && !at.has(`${was.kind} ${was.at}`))
			at.set(`${was.kind} ${was.at}`, lineKey(was));
	const table = block.querySelector("table")?.getBoundingClientRect();
	if (!table) return [];
	return [...at].flatMap(([place, line]) => {
		const [kind, index] = place.split(" ");
		const row = kind === "row";
		const cell = (i: number) =>
			block
				.querySelector(`[data-cell="${row ? `${i}:0` : `0:${i}`}"]`)
				?.getBoundingClientRect();
		const next = cell(Number(index));
		const edge = row
			? (next?.top ?? table.bottom)
			: (next?.left ?? table.right);
		return [{ row, line, edge, table }];
	});
}

/** Colours what is new, from outside: the text is the browser's while one writes. */
function Words({ item, whole }: { item: ReviewItem; whole: boolean }) {
	const ref = useRef<HTMLDivElement>(null);
	const latest = useRef(item);
	latest.current = item;
	const measure = useRef(() => {});
	const { t, review } = useRuntime();
	const about = useRef({ t, review });
	about.current = { t, review };
	useLayoutEffect(() => {
		const layer = ref.current;
		const block = layer?.closest<HTMLElement>(".fo-blk[data-block-id]");
		if (!layer || !block) return;
		let frame = 0;
		let last = "";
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
				if (states.after.type === "table")
					for (const { row, line, edge, table } of markGone(
						block,
						states.before,
						states.after,
					)) {
						const left = Math.max(table.left, port?.left ?? table.left);
						const right = Math.min(table.right, port?.right ?? table.right);
						if (!row && (edge < left - 1 || edge > right + 1)) continue;
						const { t, review } = about.current;
						const seam = document.createElement("i");
						seam.className = `is-gone is-${row ? "row" : "column"}`;
						seam.style.cssText = row
							? `left:${left - origin.left}px;top:${edge - origin.top - 1}px;width:${right - left}px;height:2px`
							: `left:${edge - origin.left - 1}px;top:${table.top - origin.top}px;width:2px;height:${table.height}px`;
						const tag = document.createElement("button");
						tag.type = "button";
						// The card says the same, and can be reached with the keyboard.
						tag.tabIndex = -1;
						tag.title = t(`review.gone${row ? "Row" : "Column"}`);
						tag.dataset.line = line;
						tag.onclick = () =>
							review.getShown()?.session.pointAt(states.after.id, line);
						seam.append(tag);
						marks.push(seam);
					}
			}
			// The same ones stay: a press may be on one of them.
			const drawn = marks.map((mark) => mark.outerHTML).join("");
			if (drawn !== last) layer.replaceChildren(...marks);
			last = drawn;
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
	return (
		// biome-ignore lint/a11y/noStaticElementInteractions: a press here must not take the caret away
		<div
			ref={ref}
			className="fo-review-words"
			aria-hidden="true"
			onPointerDown={(e) => e.stopPropagation()}
			onMouseDown={(e) => {
				e.stopPropagation();
				e.preventDefault();
			}}
			onClick={(e) => e.stopPropagation()}
		/>
	);
}
