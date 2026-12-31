import {
	type CSSProperties,
	type TdHTMLAttributes,
	useLayoutEffect,
	useMemo,
	useRef,
} from "react";
import {
	getBlockView,
	getCompared,
	getDecoration,
} from "../../blocks/registry";
import { openBorders } from "../../blocks/schemas";
import { cleanMarks, writeMarks } from "../../code/marks";
import type { Translate } from "../../i18n";
import { runsToHtml, textOf } from "../../model/inline";
import { floats, hasContent, indentOf } from "../../model/schema";
import {
	nameAreas,
	TABLE_OPTIONS,
	type TableOption,
	type TableProps,
	tableLayout,
} from "../../model/table";
import type { Block, Run } from "../../model/types";
import {
	type BlockDiff,
	diffBlock,
	diffLines,
	type InlineEdit,
	type LineEdit,
	likeness,
	type TextEdit,
} from "../../versions/inlineDiff";
import { tableGrid } from "../../versions/tableGrid";
import { BlockView } from "../BlockView";
import { useT } from "../context";
import { useLooks } from "../domView";
import { bringAside } from "./aside";

const TRAILING_BREAK = /<br data-trailing="">$/;

function escapeHtml(text: string): string {
	return text
		.replace(/&/g, "&amp;")
		.replace(/</g, "&lt;")
		.replace(/>/g, "&gt;");
}

function runHtml(run: Run): string {
	return runsToHtml([run], false, "view").replace(TRAILING_BREAK, "");
}

/**
 * Which state of a modified block to draw: both merged (insertions and
 * deletions inline), only the old one (deletions marked) or only the new one
 * (insertions marked).
 */
export type DiffSide = "both" | "base" | "target";

/** Whether an edit appears on a side: the old side has no insertions, the new no deletions. */
const shows = (kind: string, side: DiffSide) =>
	side === "both" || (side === "base" ? kind !== "insert" : kind !== "delete");

/** Rich text with insertions, deletions and formatting changes marked. */
export function inlineDiffHtml(
	edits: readonly InlineEdit[],
	side: DiffSide = "both",
): string {
	let html = "";
	const shown = edits.filter((edit) => shows(edit.kind, side));
	for (const edit of shown) {
		const marks =
			edit.kind === "format"
				? side === "base"
					? edit.before
					: edit.after
				: edit.marks;
		const inner = runHtml(
			marks ? { text: edit.text, marks } : { text: edit.text },
		);
		if (edit.kind === "insert")
			html += `<ins class="fo-versions-ins">${inner}</ins>`;
		else if (edit.kind === "delete")
			html += `<del class="fo-versions-del">${inner}</del>`;
		else if (edit.kind === "format")
			html += `<span class="fo-versions-fmt">${inner}</span>`;
		else html += inner;
	}
	// A trailing newline needs a sentinel to be visible (as in runsToHtml).
	if (shown[shown.length - 1]?.text.endsWith("\n"))
		html += '<br data-trailing="">';
	return html;
}

/** Plain text (code) with insertions and deletions marked. */
export function textDiffHtml(
	edits: readonly TextEdit[],
	side: DiffSide = "both",
): string {
	let html = "";
	for (const { kind, text } of edits) {
		if (!shows(kind, side)) continue;
		const inner = escapeHtml(text);
		if (kind === "insert")
			html += `<ins class="fo-versions-ins">${inner}</ins>`;
		else if (kind === "delete")
			html += `<del class="fo-versions-del">${inner}</del>`;
		else html += inner;
	}
	return html;
}

/**
 * The same object for the same text. For another one React writes it into the
 * page anew, and Safari may lay out in between: for that moment a long block has
 * no height, the text is shorter, and the page moves up to where that ends.
 */
const useHtml = (html: string) => useMemo(() => ({ __html: html }), [html]);

export const codeOf = (block: Block) =>
	typeof block.props.code === "string" ? block.props.code : "";

/** Code, line by line: what goes over what comes instead. */
export function linesDiffHtml(
	lines: readonly LineEdit[],
	side: DiffSide = "both",
): string {
	let html = "";
	for (const { kind, edits } of lines) {
		if (!shows(kind, side)) continue;
		const state =
			kind === "insert" ? " is-added" : kind === "delete" ? " is-removed" : "";
		html += `<span class="fo-versions-line${state}">${textDiffHtml(edits)}\n</span>`;
	}
	return html;
}

/** Less of a text than this is left: marks in it would be harder to read than both. */
const READABLE = 0.4;
/** Short texts are easy to read either way. */
const SHORT = 12;

/** Blocks one looks at rather than reads: both are shown. */
function isPicture(before: Block, after: Block): boolean {
	if (before.type !== after.type || !getBlockView(after.type)) return false;
	if (["code", "table", "divider"].includes(after.type)) return false;
	const { type } = after;
	if (type !== "image" && type !== "sticker") return true;
	return before.props.src !== after.props.src;
}

/** Too long to be read in a badge, such as a picture or a drawing. */
const unreadable = (value: unknown) =>
	(typeof value === "object" && value !== null) ||
	(typeof value === "string" && value.length > 80);

/** So little is left of a text that both are shown, one after the other. */
export const isRewritten = (before: Block, after: Block, diff: BlockDiff) =>
	hasContent(before) &&
	hasContent(after) &&
	textOf(before.content).length >= SHORT &&
	textOf(after.content).length >= SHORT &&
	likeness(diff.content) < READABLE;

/** The inline style BlockView gives a block (indent, alignment, line height). */
function blockStyle(block: Block): CSSProperties | undefined {
	const text = hasContent(block);
	const indent = indentOf(block);
	const align = text ? (block.props.align as string | undefined) : undefined;
	const lineHeight = text ? Number(block.props.lineHeight) || 0 : 0;
	if (!indent && !align && !lineHeight) return undefined;
	return {
		...(indent ? { "--indent": indent } : {}),
		...(lineHeight ? { "--lh": lineHeight } : {}),
		...(align ? { textAlign: align } : {}),
	} as CSSProperties;
}

function typeName(block: Block, t: Translate): string {
	if (block.type === "heading") {
		const level = Number(block.props.level) || 1;
		return level <= 3
			? t(`blocks.h${level}`)
			: `${t("blocks.heading")} ${level}`;
	}
	const key = `blocks.${block.type}`;
	const name = t(key);
	return name === key ? block.type : name;
}

function formatValue(value: unknown, t: Translate): string {
	if (value === undefined || value === null || value === "")
		return t("versions.none");
	if (typeof value === "boolean") return value ? "✓" : "✗";
	const marks = cleanMarks(value);
	const areas =
		Array.isArray(value) &&
		value.length > 0 &&
		value.every((area) => Number.isInteger(area?.row));
	const text =
		typeof value === "string"
			? value
			: areas
				? nameAreas(value)
				: marks
					? writeMarks(marks)
					: JSON.stringify(value);
	return text.length > 40 ? `${text.slice(0, 39)}…` : text;
}

/** `right` in words, and a share of the width as such. */
function wordsFor(
	{ type }: Block,
	key: string,
	value: unknown,
	t: Translate,
): string {
	if (key === "align" && typeof value === "string") {
		const name = `toolbar.align_${value}`;
		const said = t(name);
		if (said !== name) return said;
	}
	if (type === "image" && key === "width" && typeof value === "number")
		return `${value}%`;
	if (type === "sticker") {
		if (key === "place" && (value === "line" || value === "free"))
			return t(`sticker.${value}`);
		if (typeof value === "number")
			return key === "rotate"
				? `${value}°`
				: `${Math.round(value * 1000) / 10}%`;
	}
	return formatValue(value, t);
}

/** What a block is that says nothing about it: that is no change to tell of. */
const USUAL: Record<string, unknown> = {
	checked: false,
	collapsed: false,
	indent: 0,
	flip: false,
	behind: false,
	rotate: 0,
};

/** Short descriptions of a block's type and property changes. */
export function propBadges(
	diff: BlockDiff,
	before: Block,
	after: Block,
	t: Translate,
): string[] {
	const badges: string[] = [];
	if (
		diff.type ||
		(before.type === "heading" && diff.props.some((p) => p.key === "level"))
	)
		badges.push(`${typeName(before, t)} → ${typeName(after, t)}`);
	for (const change of diff.props) {
		if (change.key === "level" && after.type === "heading") continue;
		const key = `versions.props.${change.key}`;
		const label = t(key);
		if (change.key === "align" && after.type === "table") {
			// With a column more or less the list is another, and no text is moved.
			const [old, now] = [before, after].map(({ props }) =>
				Array.isArray(props.align) ? props.align : [],
			);
			const moved = tableGrid(before, after).columns.some(
				(column) =>
					column.before !== null &&
					column.after !== null &&
					(old[column.before] ?? null) !== (now[column.after] ?? null),
			);
			if (moved) badges.push(label);
			continue;
		}
		// A table says only what differs from the usual.
		const usual =
			after.type === "table"
				? TABLE_OPTIONS[change.key as TableOption]
				: USUAL[change.key];
		if (
			usual !== undefined &&
			(change.before ?? usual) === (change.after ?? usual)
		)
			continue;
		const name = label === key ? change.key : label;
		const from = wordsFor(before, change.key, change.before ?? usual, t);
		const to = wordsFor(after, change.key, change.after ?? usual, t);
		// The same cells in another color.
		badges.push(from === to ? name : `${name}: ${from} → ${to}`);
	}
	return badges;
}

export const Badges = ({ badges }: { badges: readonly string[] }) =>
	badges.length ? (
		<div className="fo-versions-badges">
			{badges.map((badge) => (
				<span key={badge} className="fo-versions-badge">
					{badge}
				</span>
			))}
		</div>
	) : null;

const noop = () => {};

/** A block whose plugin draws what changes in it (`BlockDefinition.compare`). */
export function ComparedBlock({
	block,
	was,
	side,
	index,
	ordinal,
	onUpdate,
}: {
	block: Block;
	was?: Block;
	side?: "before" | "after";
	index: number;
	ordinal: number;
	onUpdate?: (props: Block["props"]) => void;
}) {
	const Compared = getCompared(block.type);
	return Compared ? (
		<div
			className={`fo-blk fo-blk-${block.type}`}
			data-floats={floats(block) ? "" : undefined}
		>
			<div className="fo-blk-body">
				<Compared
					block={block}
					was={was}
					side={side}
					index={index}
					ordinal={ordinal}
					readOnly={!onUpdate}
					onUpdate={onUpdate}
				/>
			</div>
		</div>
	) : null;
}

interface DiffProps {
	before: Block;
	after: Block;
	index: number;
	ordinal: number;
}

/** A text block drawn like TextBlock, with its text changes marked. */
function TextDiff({
	after,
	diff,
	index,
	ordinal,
	side,
}: Omit<DiffProps, "before"> & { diff: BlockDiff; side: DiffSide }) {
	const deco = getDecoration(after.type) ?? {};
	const Prefix = deco.Prefix;
	const { looks, slot } = useLooks(after.type);
	const slotProps = { block: after, index, ordinal, readOnly: true };
	const extra = looks.map((look) => look.className?.(after) ?? "").join(" ");
	const html = useMemo(() => inlineDiffHtml(diff.content, side), [diff, side]);
	const content = useHtml(html);
	return (
		<div
			className={`fo-blk fo-blk-${after.type} ${extra}`}
			data-ticked={
				diff.props.some(({ key }) => key === "checked") ? "" : undefined
			}
			data-lh={Number(after.props.lineHeight) ? "" : undefined}
			style={blockStyle(after)}
		>
			<div className="fo-blk-body">
				<div
					className={`fo-tb fo-tb-${after.type} ${deco.className?.(after) ?? ""}`}
				>
					{slot("prefix", slotProps) ??
						(Prefix ? <Prefix {...slotProps} /> : null)}
					<div
						className="fo-rich"
						contentEditable={false}
						// biome-ignore lint/security/noDangerouslySetInnerHtml: built from escaped runs (runsToHtml)
						dangerouslySetInnerHTML={content}
					/>
					{slot("end", slotProps)}
					{slot("below", slotProps)}
				</div>
			</div>
		</div>
	);
}

function CodeDiff({
	after,
	before,
	side,
}: {
	after: Block;
	before: Block;
	side: DiffSide;
}) {
	const html = useMemo(
		() => linesDiffHtml(diffLines(codeOf(before), codeOf(after)), side),
		[before, after, side],
	);
	const content = useHtml(html);
	const ref = useRef<HTMLPreElement>(null);
	// biome-ignore lint/correctness/useExhaustiveDependencies: for what is drawn then
	useLayoutEffect(() => {
		const first = ref.current?.querySelector<HTMLElement>(
			".fo-versions-line:is(.is-added, .is-removed)",
		);
		if (first) bringAside(first);
	}, [html]);
	return (
		<div className="fo-blk fo-blk-code">
			<div className="fo-blk-body">
				<div className="fo-code-block">
					<pre
						ref={ref}
						className="fo-versions-code"
						data-language={String(after.props.language ?? "")}
					>
						{/* biome-ignore lint/security/noDangerouslySetInnerHtml: escaped text */}
						<code dangerouslySetInnerHTML={content} />
					</pre>
				</div>
			</div>
		</div>
	);
}

function Cell({
	as: Tag,
	html,
	...rest
}: { as: "td" | "th"; html: string } & TdHTMLAttributes<HTMLTableCellElement>) {
	// biome-ignore lint/security/noDangerouslySetInnerHtml: built from escaped runs
	return <Tag {...rest} dangerouslySetInnerHTML={useHtml(html)} />;
}

function TableDiffView({
	before,
	after,
	side,
}: {
	before: Block;
	after: Block;
	side: DiffSide;
}) {
	const base = side === "base";
	const props = (base ? before : after).props as TableProps;
	const grid = useMemo(() => tableGrid(before, after), [before, after]);
	const layout = tableLayout(props);
	const rows = grid.rows.map((row, r) => {
		// Where it is in the table whose colors and merged cells are shown.
		const y = base ? row.before : row.after;
		const as = (row.after ?? row.before) === 0 ? "th" : "td";
		const cells = grid.columns.map((column, c) => {
			const x = base ? column.before : column.after;
			const placed = y !== null && x !== null;
			if (placed && layout.covered(y, x)) return null;
			const cell = grid.cells[r][c];
			let html = "";
			let className: string | undefined;
			if (cell.kind === "modified") {
				html = inlineDiffHtml(cell.edits, side);
				className = "is-modified";
			} else if (cell.kind === "equal")
				html = runsToHtml(cell.runs, false, "view");
			else if (cell.kind === "none") className = "is-empty";
			else {
				const hidden = cell.kind === "added" ? base : side === "target";
				if (!hidden) html = runsToHtml(cell.runs, false, "view");
				className = hidden ? "is-empty" : `is-${cell.kind}`;
			}
			const { rows, cols } = placed ? layout.span(y, x) : { rows: 1, cols: 1 };
			return (
				<Cell
					as={as}
					// biome-ignore lint/suspicious/noArrayIndexKey: cells are positional
					key={c}
					className={className}
					rowSpan={rows}
					colSpan={cols}
					data-shaded={placed && layout.shaded(y, x) ? "" : undefined}
					// What changed has the color that says so.
					style={{
						backgroundColor:
							className || !placed ? undefined : layout.fill(y, x),
					}}
					html={html}
				/>
			);
		});
		// biome-ignore lint/suspicious/noArrayIndexKey: rows are positional
		return <tr key={r}>{cells}</tr>;
	});
	return (
		<div className="fo-blk fo-blk-table">
			<div className="fo-blk-body">
				<div className="fo-table-block">
					<div className="fo-table-scroll">
						<table data-open={openBorders(props)}>
							<tbody>{rows}</tbody>
						</table>
					</div>
				</div>
			</div>
		</div>
	);
}

/**
 * A modified block: its changes marked inline, property changes as badges.
 * In two columns each side draws its own state (`side`), and only the new
 * side lists the property changes.
 */
export function ModifiedBlock({
	before,
	after,
	index,
	ordinal,
	extra,
	side = "both",
	quiet = false,
	onUpdate,
}: DiffProps & {
	extra?: string;
	side?: DiffSide;
	/** What it was and is besides the text is said elsewhere. */
	quiet?: boolean;
	/** For one that draws its changes itself: goes on writing in them. */
	onUpdate?: (props: Block["props"]) => void;
}) {
	const t = useT();
	const diff = useMemo(() => diffBlock(before, after), [before, after]);
	const looks = isPicture(before, after);
	const picture = side === "both" && looks;
	/** It lies over the text: what is said of it would take room that it has not. */
	const over = floats(before) && floats(after);
	const compares =
		(picture || (looks && over)) && Boolean(getCompared(after.type));
	const named = compares
		? { ...diff, props: [] }
		: looks
			? {
					...diff,
					props: diff.props.filter(
						(prop) => !unreadable(prop.before) && !unreadable(prop.after),
					),
				}
			: diff;
	const badges =
		side === "base" || quiet || over ? [] : propBadges(named, before, after, t);
	if (extra && !over) badges.unshift(extra);
	const shown = side === "base" ? before : after;
	let body: React.ReactNode;
	const apart = side === "both" && isRewritten(before, after, diff);
	if (compares && over)
		body = (
			<ComparedBlock
				block={after}
				was={before}
				side={
					side === "both" ? undefined : side === "base" ? "before" : "after"
				}
				index={index}
				ordinal={ordinal}
				onUpdate={onUpdate}
			/>
		);
	// It has no height of its own: both are where they are, one over the other.
	else if (side === "both" && (floats(before) || floats(after)))
		body = (
			<div className="fo-versions-floats">
				<div className="fo-versions-part is-removed">
					<PlainBlock block={before} index={index} ordinal={ordinal} />
				</div>
				<div className="fo-versions-part is-added">
					<PlainBlock block={after} index={index} ordinal={ordinal} />
				</div>
			</div>
		);
	else if (compares)
		body = (
			<ComparedBlock
				block={after}
				was={before}
				index={index}
				ordinal={ordinal}
				onUpdate={onUpdate}
			/>
		);
	else if (picture || apart)
		body = (
			<div className={picture ? "fo-versions-pair" : "fo-versions-both"}>
				<div className="fo-versions-part is-removed">
					<PlainBlock block={before} index={index} ordinal={ordinal} />
				</div>
				<div className="fo-versions-part is-added">
					<PlainBlock block={after} index={index} ordinal={ordinal} />
				</div>
			</div>
		);
	else if (hasContent(shown))
		body = (
			<TextDiff
				after={shown}
				diff={diff}
				index={index}
				ordinal={ordinal}
				side={side}
			/>
		);
	else if (diff.code)
		body = <CodeDiff before={before} after={after} side={side} />;
	else if (diff.table?.cells.length)
		body = <TableDiffView before={before} after={after} side={side} />;
	else
		body = (
			<BlockView
				block={shown}
				index={index}
				ordinal={ordinal}
				readOnly
				onHandleDown={noop}
			/>
		);
	return (
		<>
			<Badges badges={badges} />
			{body}
		</>
	);
}

/** Any other row: the block drawn read-only, as in the editor. */
export function PlainBlock({
	block,
	index,
	ordinal,
}: {
	block: Block;
	index: number;
	ordinal: number;
}) {
	return (
		<BlockView
			block={block}
			index={index}
			ordinal={ordinal}
			readOnly
			onHandleDown={noop}
		/>
	);
}
