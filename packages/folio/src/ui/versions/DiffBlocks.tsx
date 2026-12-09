import { type CSSProperties, useMemo } from "react";
import { getDecoration } from "../../blocks/registry";
import type { Translate } from "../../i18n";
import { runsToHtml } from "../../model/inline";
import { hasContent, indentOf } from "../../model/schema";
import type { Block, Run } from "../../model/types";
import { tableRows } from "../../versions/canonical";
import {
	type BlockDiff,
	diffBlock,
	type InlineEdit,
	type TableDiff,
	type TextEdit,
} from "../../versions/inlineDiff";
import { BlockView } from "../BlockView";
import { useT } from "../context";

const TRAILING_BREAK = /<br data-trailing="">$/;

function escapeHtml(text: string): string {
	return text
		.replace(/&/g, "&amp;")
		.replace(/</g, "&lt;")
		.replace(/>/g, "&gt;");
}

function runHtml(run: Run): string {
	return runsToHtml([run]).replace(TRAILING_BREAK, "");
}

/** Rich text with insertions, deletions and formatting changes marked. */
export function inlineDiffHtml(edits: readonly InlineEdit[]): string {
	let html = "";
	for (const edit of edits) {
		const marks = edit.kind === "format" ? edit.after : edit.marks;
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
	if (edits[edits.length - 1]?.text.endsWith("\n"))
		html += '<br data-trailing="">';
	return html;
}

/** Plain text (code) with insertions and deletions marked. */
export function textDiffHtml(edits: readonly TextEdit[]): string {
	let html = "";
	for (const { kind, text } of edits) {
		const inner = escapeHtml(text);
		if (kind === "insert")
			html += `<ins class="fo-versions-ins">${inner}</ins>`;
		else if (kind === "delete")
			html += `<del class="fo-versions-del">${inner}</del>`;
		else html += inner;
	}
	return html;
}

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
	const text = typeof value === "string" ? value : JSON.stringify(value);
	return text.length > 40 ? `${text.slice(0, 39)}…` : text;
}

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
		badges.push(
			`${label === key ? change.key : label}: ${formatValue(change.before, t)} → ${formatValue(change.after, t)}`,
		);
	}
	return badges;
}

const noop = () => {};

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
}: Omit<DiffProps, "before"> & { diff: BlockDiff }) {
	const deco = getDecoration(after.type) ?? {};
	const Prefix = deco.Prefix;
	const html = useMemo(() => inlineDiffHtml(diff.content), [diff]);
	return (
		<div
			className={`fo-blk fo-blk-${after.type}`}
			data-lh={Number(after.props.lineHeight) ? "" : undefined}
			style={blockStyle(after)}
		>
			<div className="fo-blk-body">
				<div
					className={`fo-tb fo-tb-${after.type} ${deco.className?.(after) ?? ""}`}
				>
					{Prefix ? (
						<Prefix block={after} index={index} ordinal={ordinal} readOnly />
					) : null}
					<div
						className="fo-rich"
						contentEditable={false}
						// biome-ignore lint/security/noDangerouslySetInnerHtml: built from escaped runs (runsToHtml)
						dangerouslySetInnerHTML={{ __html: html }}
					/>
				</div>
			</div>
		</div>
	);
}

function CodeDiff({ after, edits }: { after: Block; edits: TextEdit[] }) {
	const html = useMemo(() => textDiffHtml(edits), [edits]);
	return (
		<div className="fo-blk fo-blk-code">
			<div className="fo-blk-body">
				<div className="fo-code-block">
					<pre
						className="fo-versions-code"
						data-language={String(after.props.language ?? "")}
					>
						{/* biome-ignore lint/security/noDangerouslySetInnerHtml: escaped text */}
						<code dangerouslySetInnerHTML={{ __html: html }} />
					</pre>
				</div>
			</div>
		</div>
	);
}

function TableDiffView({
	before,
	after,
	diff,
}: {
	before: Block;
	after: Block;
	diff: TableDiff;
}) {
	const beforeRows = tableRows(before) ?? [];
	const afterRows = tableRows(after) ?? [];
	const changes = new Map(
		diff.cells.map((cell) => [`${cell.row}:${cell.column}`, cell]),
	);
	const rowCount = Math.max(diff.rows.before, diff.rows.after);
	const columnCount = Math.max(diff.columns.before, diff.columns.after);
	const rows = [];
	for (let r = 0; r < rowCount; r++) {
		const cells = [];
		for (let c = 0; c < columnCount; c++) {
			const change = changes.get(`${r}:${c}`);
			let html: string;
			let className: string | undefined;
			if (change?.kind === "added") {
				html = runsToHtml(change.after);
				className = "is-added";
			} else if (change?.kind === "removed") {
				html = runsToHtml(change.before);
				className = "is-removed";
			} else if (change?.kind === "modified") {
				html = inlineDiffHtml(change.edits);
				className = "is-modified";
			} else html = runsToHtml(afterRows[r]?.[c] ?? beforeRows[r]?.[c] ?? []);
			const Cell = r === 0 ? "th" : "td";
			cells.push(
				<Cell
					key={c}
					className={className}
					// biome-ignore lint/security/noDangerouslySetInnerHtml: built from escaped runs
					dangerouslySetInnerHTML={{ __html: html }}
				/>,
			);
		}
		rows.push(<tr key={r}>{cells}</tr>);
	}
	return (
		<div className="fo-blk fo-blk-table">
			<div className="fo-blk-body">
				<div className="fo-table-block">
					<div className="fo-table-scroll">
						<table>
							<tbody>{rows}</tbody>
						</table>
					</div>
				</div>
			</div>
		</div>
	);
}

/** A modified block: its changes marked inline, property changes as badges. */
export function ModifiedBlock({
	before,
	after,
	index,
	ordinal,
	extra,
}: DiffProps & { extra?: string }) {
	const t = useT();
	const diff = useMemo(() => diffBlock(before, after), [before, after]);
	const badges = propBadges(diff, before, after, t);
	if (extra) badges.unshift(extra);
	let body: React.ReactNode;
	if (hasContent(after))
		body = (
			<TextDiff after={after} diff={diff} index={index} ordinal={ordinal} />
		);
	else if (diff.code) body = <CodeDiff after={after} edits={diff.code} />;
	else if (diff.table?.cells.length)
		body = <TableDiffView before={before} after={after} diff={diff.table} />;
	else
		body = (
			<BlockView
				block={after}
				index={index}
				ordinal={ordinal}
				readOnly
				onHandleDown={noop}
			/>
		);
	return (
		<>
			{badges.length ? (
				<div className="fo-versions-badges">
					{badges.map((badge) => (
						<span key={badge} className="fo-versions-badge">
							{badge}
						</span>
					))}
				</div>
			) : null}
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
