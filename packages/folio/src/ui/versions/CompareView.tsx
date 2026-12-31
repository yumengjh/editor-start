import {
	type KeyboardEvent,
	memo,
	type ReactNode,
	useCallback,
	useEffect,
	useMemo,
	useRef,
	useState,
} from "react";
import { floats, indentOf, isListBlock } from "../../model/schema";
import type { Block } from "../../model/types";
import type { BlockChange } from "../../versions/diff";
import {
	type CompareSide,
	type Comparison,
	type ContentCache,
	invertComparison,
} from "../../versions/integration/compare";
import type { VersionController } from "../../versions/integration/controller";
import {
	buildRows,
	type CompareRow,
	type SplitCell,
	splitRow,
} from "../../versions/integration/rows";
import { RuntimeContext, useRuntime } from "../context";
import { shadowRuntime } from "../shadow";
import { floatsAtEnds } from "../virtual/ends";
import { FenwickHeights } from "../virtual/fenwick";
import type { Measurement } from "../virtual/types";
import { VirtualList, type VirtualListHandle } from "../virtual/VirtualList";
import { type DiffSide, ModifiedBlock, PlainBlock } from "./DiffBlocks";
import { dateFormats, versionTitle } from "./format";
import type { VersionsHost, VersionsView } from "./host";
import { VersionIcons } from "./icons";

/** Changes whose contents load before the comparison shows. */
const PRELOAD_CHANGES = 400;
/** Rows whose contents load before a comparison of two versions shows. */
const PRELOAD_ROWS = 120;
/** Wait for typing to pause before comparing the document again. */
const REFRESH_MS = 250;
/** Narrower than this, two columns fall back to one. */
export const SPLIT_MIN_WIDTH = 900;

const UNFOLDED = { minFold: Number.POSITIVE_INFINITY };

type BlockRow = Extract<CompareRow, { kind: "block" }>;
type FoldRow = Extract<CompareRow, { kind: "fold" }>;
type Side = BlockRow["side"];

interface Loaded {
	/** The selection and options this comparison was made for. */
	key: string;
	comparison: Comparison;
	/** Compared with the previous version, and there is none. */
	oldest: boolean;
}

/** Blocks of one comparison's rows, from the live document or loaded content. */
class RowContent {
	private readonly made = new Map<string, Block>();

	constructor(
		readonly comparison: Comparison,
		private readonly cache: ContentCache,
	) {}

	private side(side: Side) {
		return side === "base" ? this.comparison.base : this.comparison.target;
	}

	hash(side: Side, index: number): string | undefined {
		return this.side(side).entries[index]?.hash;
	}

	/** The block, or undefined while its content is not loaded. */
	block(side: Side, index: number): Block | undefined {
		const { blocks, entries } = this.side(side);
		if (blocks) return blocks[index];
		const entry = entries[index];
		if (!entry) return undefined;
		// One object per block, so memoized rows keep rendering nothing new.
		const key = `${entry.id}\u0000${entry.hash}`;
		let block = this.made.get(key);
		if (!block) {
			const content = this.cache.get(entry.hash);
			if (!content) return undefined;
			block = { ...content, id: entry.id };
			this.made.set(key, block);
		}
		return block;
	}
}

function preloadHashes(comparison: Comparison, unfolded: boolean): string[] {
	const baseLive = Boolean(comparison.base.blocks);
	const live = Boolean(comparison.target.blocks);
	const hashes: string[] = [];
	for (const change of comparison.changes.slice(0, PRELOAD_CHANGES)) {
		if (change.kind !== "added" && !baseLive) hashes.push(change.before.hash);
		if (change.kind !== "removed" && !live) hashes.push(change.after.hash);
	}
	if (!live) {
		const { rows } = buildRows(comparison, unfolded ? UNFOLDED : {});
		for (const row of rows.slice(0, PRELOAD_ROWS)) {
			if (row.kind !== "block") continue;
			const side = row.side === "base" ? comparison.base : comparison.target;
			const hash = side.entries[row.index]?.hash;
			if (hash) hashes.push(hash);
		}
	}
	return hashes;
}

/** What lies over the text reaches down over so many of the blocks after it. */
const UNDER = 8;

/** A rough row height until the row is measured. */
function estimate(row: CompareRow, block: Block | undefined): number {
	if (row.kind === "fold") return 44;
	if (floats(block)) return 0;
	return (
		estimateBlock(block) +
		(row.status === "modified" || row.status === "moved" ? 26 : 0)
	);
}

function estimateBlock(block: Block | undefined): number {
	let height = 34;
	if (floats(block)) return 0;
	if (block?.type === "heading")
		height = 60 - Math.min(3, Number(block.props.level) || 1) * 8;
	else if (block && Array.isArray(block.content)) {
		let chars = 0;
		for (const run of block.content) chars += run.text.length;
		height = 34 + Math.floor(chars / 80) * 28;
	} else if (block?.type === "code")
		height = 40 + 22 * String(block.props.code ?? "").split("\n").length;
	else if (block?.type === "table")
		height =
			16 + 38 * (Array.isArray(block.props.rows) ? block.props.rows.length : 1);
	else if (block?.type === "image") height = 260;
	else if (block?.type === "sticker") height = 160;
	return height;
}

/** The number a numbered list item shows, counted on its own side. */
function ordinalOf(
	content: RowContent,
	side: Side,
	index: number,
	block: Block,
): number {
	if (block.type !== "numbered") return 0;
	const level = indentOf(block);
	let first = block;
	let count = 1;
	for (let i = index - 1, steps = 0; i >= 0 && steps < 500; i--, steps++) {
		const previous = content.block(side, i);
		if (floats(previous)) continue;
		if (!previous || !isListBlock(previous)) break;
		const depth = indentOf(previous);
		if (depth > level) continue;
		if (depth < level || previous.type !== block.type) break;
		first = previous;
		count++;
	}
	const start = Number(first.props.start);
	return (Number.isFinite(start) && start > 0 ? start : 1) + count - 1;
}

const MARKS: Record<BlockRow["status"], string> = {
	unchanged: "",
	added: "+",
	removed: "−",
	modified: "~",
	moved: "↕",
};

const RowView = memo(function RowView({
	row,
	block,
	before,
	ordinal,
	current,
	onRestore,
}: {
	row: BlockRow;
	block: Block;
	before?: Block;
	ordinal: number;
	current: boolean;
	onRestore?: (change: BlockChange) => void;
}) {
	const { t } = useRuntime();
	const { status, change } = row;
	/** Its row has no height, and nothing beside what lies over the text. */
	const over = floats(block) && (!before || floats(before));
	const moved =
		change &&
		!over &&
		(change.kind === "moved" || (change.kind === "modified" && change.moved))
			? t("versions.movedFrom", { position: change.before.index + 1 })
			: undefined;
	const restoreLabel =
		status === "removed"
			? t("versions.restoreBlock")
			: status === "added"
				? t("versions.removeBlock")
				: status === "moved"
					? t("versions.moveBack")
					: t("versions.revertBlock");
	return (
		<div
			className={`fo-versions-row is-${status}${current ? " is-current" : ""}${onRestore && change ? " can-restore" : ""}`}
			data-row-key={row.key}
			data-floats={over ? "" : undefined}
			tabIndex={-1}
		>
			{status !== "unchanged" ? (
				<>
					<span className="fo-versions-mark" aria-hidden="true">
						{MARKS[status]}
					</span>
					<span className="fo-versions-sr">
						{t(`versions.status.${status}`)}
					</span>
				</>
			) : null}
			<div className="fo-versions-row-body">
				{status === "modified" && before ? (
					<ModifiedBlock
						before={before}
						after={block}
						index={row.index}
						ordinal={ordinal}
						extra={moved}
					/>
				) : (
					<>
						{moved ? (
							<div className="fo-versions-badges">
								<span className="fo-versions-badge">{moved}</span>
							</div>
						) : null}
						<PlainBlock block={block} index={row.index} ordinal={ordinal} />
					</>
				)}
			</div>
			{onRestore && change ? (
				<button
					type="button"
					className="fo-icon-btn sm fo-versions-row-restore"
					title={restoreLabel}
					aria-label={restoreLabel}
					onClick={() => onRestore(change)}
				>
					<VersionIcons.Restore size={15} />
				</button>
			) : null}
		</div>
	);
});

/** One column of a side-by-side row. */
const SplitCellView = memo(function SplitCellView({
	cell,
	status,
	block,
	before,
	after,
	ordinal,
	badge,
}: {
	cell: SplitCell;
	status: BlockRow["status"];
	block: Block;
	/** Both states of a modified block. */
	before?: Block;
	after?: Block;
	ordinal: number;
	badge?: string;
}) {
	const part: DiffSide = cell.side === "base" ? "base" : "target";
	return (
		<div className={`fo-versions-cell is-${cell.side} is-${status}`}>
			<span className="fo-versions-mark" aria-hidden="true">
				{cell.mark}
			</span>
			<div className="fo-versions-row-body">
				{status === "modified" && before && after ? (
					<ModifiedBlock
						before={before}
						after={after}
						index={cell.index}
						ordinal={ordinal}
						extra={badge}
						side={part}
					/>
				) : (
					<>
						{badge ? (
							<div className="fo-versions-badges">
								<span className="fo-versions-badge">{badge}</span>
							</div>
						) : null}
						<PlainBlock block={block} index={cell.index} ordinal={ordinal} />
					</>
				)}
			</div>
		</div>
	);
});

const FoldView = memo(function FoldView({
	row,
	onExpand,
}: {
	row: FoldRow;
	onExpand(key: string): void;
}) {
	const { t } = useRuntime();
	const count = (row.to - row.from).toLocaleString(t("versions.locale"));
	return (
		<div className="fo-versions-fold" data-row-key={row.key}>
			<button
				type="button"
				className="fo-versions-fold-btn"
				onClick={() => onExpand(row.key)}
			>
				<VersionIcons.ChevronDown size={14} />
				{t("versions.unchanged", { count })}
			</button>
		</div>
	);
});

/** For what is around the comparison. */
export interface CompareState {
	/** The comparison is there. */
	known: boolean;
	/** The change last gone to, from 0, and how many there are. */
	position: number;
	total: number;
	go(to: number): void;
}

export interface CompareViewProps {
	host: VersionsHost;
	controller: VersionController;
	view: VersionsView & { selected: string };
	readOnly: boolean;
	/** Tools of a narrow page in place of the row of all of them; one column. */
	frame?: {
		top(state: CompareState): ReactNode;
		bottom(state: CompareState): ReactNode;
	};
}

/** The label of one side of a comparison. */
function sideLabel(
	side: CompareSide,
	t: ReturnType<typeof useRuntime>["t"],
	formats: ReturnType<typeof dateFormats>,
): { name: string; when: string } {
	if (side.version)
		return {
			name: versionTitle(side.version, t),
			when: formats.full(side.version.createdAt),
		};
	return {
		name: t(side.blocks ? "versions.current" : "versions.emptyDoc"),
		when: "",
	};
}

/**
 * Read-only comparison of two states of the document (a version with the
 * document, with the version before it, or with another version): in two
 * aligned columns or one, changed blocks marked, unchanged runs folded or
 * left out, rendered with the virtual list so huge documents stay fast.
 */
export function CompareView({
	host,
	controller,
	view,
	readOnly,
	frame,
}: CompareViewProps) {
	const runtime = useRuntime();
	const { t, store, mac } = runtime;
	const { selected, base } = view;
	const preview = Boolean(frame) && view.preview;
	const against = preview ? "itself" : view.against;
	const swapped = !preview && view.swapped;
	const onlyChanges = !preview && view.onlyChanges;
	const formats = useMemo(() => dateFormats(t), [t]);
	const [liveRevision, setLiveRevision] = useState(0);
	const [loaded, setLoaded] = useState<Loaded | null>(null);
	const [error, setError] = useState<string | null>(null);
	const live = against === "current";
	const otherVersion = against === "version" ? base : null;
	const requestKey = `${selected}\n${against}\n${otherVersion}\n${swapped}`;

	// Two columns need room: narrower, fall back to one.
	const rootRef = useRef<HTMLDivElement>(null);
	const [wide, setWide] = useState(true);
	/** Only then is it said why there is one column. */
	const [askedForTwo, setAskedForTwo] = useState(false);
	useEffect(() => {
		const element = rootRef.current;
		if (!element || typeof ResizeObserver === "undefined") return;
		const observer = new ResizeObserver(() => {
			setWide(element.clientWidth >= SPLIT_MIN_WIDTH);
		});
		observer.observe(element);
		return () => observer.disconnect();
	}, []);
	const split = !frame && view.layout === "split" && wide;

	// Follow the document while comparing with it.
	useEffect(() => {
		if (!live) return;
		let timer: ReturnType<typeof setTimeout> | undefined;
		const off = store.subscribeChanges(() => {
			clearTimeout(timer);
			timer = setTimeout(() => setLiveRevision((n) => n + 1), REFRESH_MS);
		});
		return () => {
			off();
			clearTimeout(timer);
		};
	}, [store, live]);

	// biome-ignore lint/correctness/useExhaustiveDependencies: liveRevision compares again after document edits
	useEffect(() => {
		let active = true;
		setError(null);
		void (async () => {
			let comparison: Comparison;
			let oldest = false;
			if (against === "current")
				comparison = await controller.compare(selected, null);
			else if (against === "itself")
				comparison = await controller.compare(selected, selected);
			else if (against === "version" && otherVersion) {
				// The older version goes first.
				const [a, b] = await Promise.all([
					controller.get(selected),
					controller.get(otherVersion),
				]);
				const older =
					a && b && b.createdAt > a.createdAt ? selected : otherVersion;
				const newer = older === selected ? otherVersion : selected;
				comparison = await controller.compare(older, newer);
			} else {
				const previous = await controller.previous(selected);
				oldest = !previous;
				comparison = await controller.compare(previous?.id ?? null, selected);
			}
			if (swapped) comparison = invertComparison(comparison);
			await controller.comparer.content.load(
				preloadHashes(comparison, against === "itself"),
			);
			if (active) setLoaded({ key: requestKey, comparison, oldest });
		})().catch((reason: unknown) => {
			if (active)
				setError(reason instanceof Error ? reason.message : String(reason));
		});
		return () => {
			active = false;
		};
	}, [controller, selected, against, otherVersion, swapped, liveRevision]);

	const current = loaded?.key === requestKey ? loaded : null;

	// A new comparison starts with every fold closed, at its first change.
	const [lastKey, setLastKey] = useState(requestKey);
	const [expanded, setExpanded] = useState<ReadonlySet<string>>(
		() => new Set(),
	);
	const [cursor, setCursor] = useState(-1);
	if (lastKey !== requestKey) {
		setLastKey(requestKey);
		setExpanded(new Set());
		setCursor(-1);
	}

	const content = useMemo(
		() =>
			current
				? new RowContent(current.comparison, controller.comparer.content)
				: null,
		[current, controller],
	);
	const model = useMemo(() => {
		if (!current || !content) return null;
		const liveBlocks = current.comparison.target.blocks;
		return buildRows(current.comparison, {
			expanded,
			onlyChanges,
			reach: (change) =>
				[
					"before" in change && content.block("base", change.before.index),
					"after" in change && content.block("target", change.after.index),
				].some((block) => block && floats(block))
					? UNDER
					: 0,
			...(preview ? UNFOLDED : {}),
			indexOf:
				liveBlocks && liveBlocks === store.state.blocks
					? (id) => store.indexOf(id)
					: undefined,
		});
	}, [current, content, expanded, onlyChanges, preview, store]);

	// Row heights: estimates, replaced by measurements kept per row key.
	const measured = useRef(new Map<string, number>());
	const [, setMeasureRevision] = useState(0);
	// Measurements depend on the layout: keep one set per layout.
	const layoutKey = split ? "s:" : "u:";
	const heights = useMemo(() => {
		if (!model || !content) return new FenwickHeights();
		return new FenwickHeights(
			model.rows.map((row) => {
				const known = measured.current.get(layoutKey + row.key);
				if (known !== undefined) return known;
				if (row.kind !== "block") return estimate(row, undefined);
				const height = estimate(row, content.block(row.side, row.index));
				if (!split || row.change?.kind !== "modified") return height;
				// The old state may be the taller one.
				return Math.max(
					height,
					estimate(row, content.block("base", row.change.before.index)),
				);
			}),
		);
	}, [model, content, split, layoutKey]);
	const onMeasure = useCallback(
		(measurements: readonly Measurement[]) => {
			let changed = false;
			for (const { index, key, height } of measurements) {
				measured.current.set(layoutKey + String(key), height);
				if (
					index < heights.size &&
					Math.abs(heights.heightOf(index) - height) > 0.5
				) {
					heights.set(index, height);
					changed = true;
				}
			}
			if (changed) setMeasureRevision((n) => n + 1);
		},
		[heights, layoutKey],
	);

	const ends = useMemo(
		() =>
			model && content
				? floatsAtEnds(model.rows.length, (i) => {
						const row = model.rows[i];
						return (
							row.kind === "block" && floats(content.block(row.side, row.index))
						);
					}).map((i) => model.rows[i].key)
				: [],
		[model, content],
	);

	// Contents of rows scrolled into view, loaded after the render that needs them.
	const missing = useRef(new Set<string>());
	const loading = useRef(new Set<string>());
	const [, setContentRevision] = useState(0);
	useEffect(() => {
		if (!missing.current.size) return;
		const hashes = [...missing.current].filter((h) => !loading.current.has(h));
		missing.current.clear();
		if (!hashes.length) return;
		for (const hash of hashes) loading.current.add(hash);
		void controller.comparer.content
			.load(hashes)
			.catch(() => undefined)
			.finally(() => {
				for (const hash of hashes) loading.current.delete(hash);
				setContentRevision((n) => n + 1);
			});
	});

	const shadow = shadowRuntime(runtime);

	const canRestore =
		!readOnly &&
		live &&
		Boolean(current) &&
		current?.comparison.target.blocks === store.state.blocks;
	const restoreChange = useCallback(
		(change: BlockChange) => {
			if (!current) return;
			controller
				.restoreChange(current.comparison, change)
				.catch((reason: unknown) => {
					setError(reason instanceof Error ? reason.message : String(reason));
				})
				.finally(() => setLiveRevision((n) => n + 1));
		},
		[controller, current],
	);

	// Change navigation.
	const listRef = useRef<VirtualListHandle>(null);
	const viewRef = useRef<HTMLDivElement>(null);
	const total = model?.changes.length ?? 0;
	const position = total ? Math.min(Math.max(cursor, 0), total - 1) : -1;
	const go = useCallback(
		(next: number, focus: boolean) => {
			if (!model?.changes.length) return;
			const index = Math.min(Math.max(next, 0), model.changes.length - 1);
			setCursor(index);
			const rowIndex = model.changes[index];
			listRef.current?.scrollToIndex(rowIndex, "center");
			if (!focus) return;
			const key = model.rows[rowIndex].key;
			requestAnimationFrame(() =>
				requestAnimationFrame(() => {
					viewRef.current
						?.querySelector<HTMLElement>(`[data-row-key="${CSS.escape(key)}"]`)
						?.focus({ preventScroll: true });
				}),
			);
		},
		[model],
	);
	useEffect(() => {
		if (model && cursor === -1 && model.changes.length) go(0, false);
	}, [model, cursor, go]);
	// The list starts over when the layout changes: bring the change back.
	const positionRef = useRef(position);
	positionRef.current = position;
	// biome-ignore lint/correctness/useExhaustiveDependencies: runs when the layout changes
	useEffect(() => {
		if (positionRef.current >= 0)
			requestAnimationFrame(() => go(positionRef.current, false));
	}, [layoutKey]);

	const expand = useCallback((key: string) => {
		setExpanded((previous) => new Set(previous).add(key));
	}, []);

	const onKeyDown = (e: KeyboardEvent) => {
		if (!e.altKey || e.metaKey || e.ctrlKey) return;
		if (e.key === "ArrowDown" || e.key === "ArrowUp") {
			e.preventDefault();
			go(position + (e.key === "ArrowDown" ? 1 : -1), true);
		}
	};

	const counts = useMemo(() => {
		const result = { added: 0, removed: 0, modified: 0, moved: 0 };
		for (const change of current?.comparison.changes ?? [])
			result[change.kind]++;
		return result;
	}, [current]);
	const alt = mac ? "⌥" : "Alt+";
	// The only change of a narrow page needs no frame around it.
	const framed = position >= 0 && !(frame && total === 1);
	const currentRow = framed ? (model?.changes[position] ?? -1) : -1;

	/** A missing block: ask for its content and draw a placeholder row. */
	const pending = (key: string, hashes: Array<string | undefined>) => {
		for (const hash of hashes) if (hash) missing.current.add(hash);
		return <div className="fo-versions-row is-loading" data-row-key={key} />;
	};

	const renderUnified = (row: BlockRow, index: number) => {
		if (!content) return null;
		const block = content.block(row.side, row.index);
		const change = row.change;
		const before =
			change?.kind === "modified"
				? content.block("base", change.before.index)
				: undefined;
		if (!block || (change?.kind === "modified" && !before))
			return pending(row.key, [
				block ? undefined : content.hash(row.side, row.index),
				change?.kind === "modified" && !before ? change.before.hash : undefined,
			]);
		return (
			<RowView
				row={row}
				block={block}
				before={before}
				ordinal={ordinalOf(content, row.side, row.index, block)}
				current={index === currentRow}
				onRestore={canRestore && change ? restoreChange : undefined}
			/>
		);
	};

	const renderSplit = (row: BlockRow, index: number) => {
		if (!content) return null;
		const { left, right } = splitRow(row);
		const leftBlock = left ? content.block(left.side, left.index) : null;
		const rightBlock = right ? content.block(right.side, right.index) : null;
		if (leftBlock === undefined || rightBlock === undefined)
			return pending(row.key, [
				left && !leftBlock ? content.hash(left.side, left.index) : undefined,
				right && !rightBlock
					? content.hash(right.side, right.index)
					: undefined,
			]);
		const { change, status } = row;
		const modified = status === "modified";
		const over = [leftBlock, rightBlock].every(
			(block) => !block || floats(block),
		);
		const moved =
			change &&
			!over &&
			(change.kind === "moved" || (change.kind === "modified" && change.moved));
		const cellView = (cell: SplitCell | null, block: Block | null) => {
			if (!cell || !block)
				return <div className="fo-versions-cell is-empty" aria-hidden="true" />;
			const badge = moved
				? cell.side === "base"
					? t("versions.movedTo", { position: change.after.index + 1 })
					: t("versions.movedFrom", { position: change.before.index + 1 })
				: undefined;
			return (
				<SplitCellView
					cell={cell}
					status={status}
					block={block}
					before={modified ? (leftBlock ?? undefined) : undefined}
					after={modified ? (rightBlock ?? undefined) : undefined}
					ordinal={ordinalOf(content, cell.side, cell.index, block)}
					badge={badge}
				/>
			);
		};
		const restoreLabel =
			status === "removed"
				? t("versions.restoreBlock")
				: status === "added"
					? t("versions.removeBlock")
					: status === "moved"
						? t("versions.moveBack")
						: t("versions.revertBlock");
		return (
			<div
				className={`fo-versions-row is-split is-${status}${index === currentRow ? " is-current" : ""}`}
				data-row-key={row.key}
				data-floats={over ? "" : undefined}
				tabIndex={-1}
			>
				{status !== "unchanged" ? (
					<span className="fo-versions-sr">
						{t(`versions.status.${status}`)}
					</span>
				) : null}
				{cellView(left, leftBlock)}
				{cellView(right, rightBlock)}
				{canRestore && change ? (
					<button
						type="button"
						className="fo-icon-btn sm fo-versions-row-restore"
						title={restoreLabel}
						aria-label={restoreLabel}
						onClick={() => restoreChange(change)}
					>
						<VersionIcons.Restore size={15} />
					</button>
				) : null}
			</div>
		);
	};

	const renderRow = (index: number) => {
		if (!model || !content) return null;
		const row = model.rows[index];
		if (row.kind === "fold") return <FoldView row={row} onExpand={expand} />;
		return split ? renderSplit(row, index) : renderUnified(row, index);
	};

	const labels = current
		? {
				base: sideLabel(current.comparison.base, t, formats),
				target: sideLabel(current.comparison.target, t, formats),
			}
		: null;
	const againstTabs = [
		{ value: "current", label: t("versions.current") },
		{ value: "previous", label: t("versions.previous") },
	] as const;

	const state: CompareState = {
		known: Boolean(current),
		position,
		total,
		go: (to) => go(to, true),
	};

	return (
		// biome-ignore lint/a11y/noStaticElementInteractions: Alt+↑/↓ move between changes anywhere in the view
		<div ref={rootRef} className="fo-versions-compare" onKeyDown={onKeyDown}>
			{frame ? (
				frame.top(state)
			) : (
				<div className="fo-versions-compare-head">
					<div
						className="fo-segmented"
						role="tablist"
						aria-label={t("versions.compareWith")}
					>
						{againstTabs.map(({ value, label }) => (
							<button
								key={value}
								type="button"
								role="tab"
								aria-selected={against === value}
								className={against === value ? "on" : ""}
								onClick={() => host.compareAgainst(value)}
							>
								{label}
							</button>
						))}
						{base ? (
							<span
								className={`fo-versions-base-tab${against === "version" ? " on" : ""}`}
							>
								<button
									type="button"
									role="tab"
									aria-selected={against === "version"}
									onClick={() => host.compareWith(base)}
								>
									{t("versions.baseVersion")}
								</button>
								<button
									type="button"
									className="fo-versions-base-clear"
									title={t("versions.clearBase")}
									aria-label={t("versions.clearBase")}
									onClick={() => host.compareWith(null)}
								>
									<VersionIcons.Close size={12} />
								</button>
							</span>
						) : null}
					</div>
					<button
						type="button"
						className={`fo-icon-btn sm${swapped ? " on" : ""}`}
						title={t("versions.swap")}
						aria-label={t("versions.swap")}
						aria-pressed={swapped}
						onClick={() => host.swap()}
					>
						<VersionIcons.Swap size={16} />
					</button>
					<span className="fo-versions-head-sep" />
					<div className="fo-segmented fo-versions-layout">
						{(["split", "unified"] as const).map((layout) => (
							<button
								key={layout}
								type="button"
								aria-pressed={split === (layout === "split")}
								className={split === (layout === "split") ? "on" : ""}
								title={t(`versions.layouts.${layout}`)}
								onClick={() => {
									setAskedForTwo(layout === "split");
									host.setLayout(layout);
								}}
							>
								{layout === "split" ? (
									<VersionIcons.Columns size={15} />
								) : (
									<VersionIcons.Rows size={15} />
								)}
								<span className="fo-versions-layout-label">
									{t(`versions.layouts.${layout}`)}
								</span>
							</button>
						))}
					</div>
					<label className="fo-versions-only">
						<input
							type="checkbox"
							checked={onlyChanges}
							onChange={(e) => host.setOnlyChanges(e.target.checked)}
						/>
						{t("versions.onlyChanges")}
					</label>
					{current ? (
						<span className="fo-versions-summary">
							<span>
								{t("versions.summary", {
									count: current.comparison.changes.length,
								})}
							</span>
							{counts.added ? (
								<span className="is-added">+{counts.added}</span>
							) : null}
							{counts.removed ? (
								<span className="is-removed">−{counts.removed}</span>
							) : null}
							{counts.modified ? (
								<span className="is-modified">~{counts.modified}</span>
							) : null}
							{counts.moved ? (
								<span className="is-moved">↕{counts.moved}</span>
							) : null}
						</span>
					) : null}
					<div className="fo-versions-nav">
						<button
							type="button"
							className="fo-icon-btn sm"
							disabled={position <= 0}
							title={`${t("versions.prevChange")}  ${alt}↑`}
							aria-label={t("versions.prevChange")}
							onClick={() => go(position - 1, true)}
						>
							<VersionIcons.ChevronUp size={16} />
						</button>
						<span className="fo-versions-position" aria-live="polite">
							{total
								? t("versions.position", { current: position + 1, total })
								: current
									? t("versions.noChanges")
									: ""}
						</span>
						<button
							type="button"
							className="fo-icon-btn sm"
							disabled={!total || position >= total - 1}
							title={`${t("versions.nextChange")}  ${alt}↓`}
							aria-label={t("versions.nextChange")}
							onClick={() => go(position + 1, true)}
						>
							<VersionIcons.ChevronDown size={16} />
						</button>
					</div>
				</div>
			)}
			{askedForTwo && !split && !frame ? (
				<p className="fo-versions-note">{t("versions.narrow")}</p>
			) : null}
			{current?.oldest && !swapped ? (
				<p className="fo-versions-note">{t("versions.noPrevious")}</p>
			) : null}
			{error ? (
				<p className="fo-versions-error" role="alert">
					{t("versions.error", { message: error })}
				</p>
			) : null}
			{labels && !frame ? (
				<div className={`fo-versions-columns${split ? " is-split" : ""}`}>
					<div className="fo-versions-column is-base">
						<span className="fo-versions-column-mark">−</span>
						<span className="fo-versions-column-name">{labels.base.name}</span>
						<span className="fo-versions-column-when">{labels.base.when}</span>
					</div>
					{split ? null : (
						<span className="fo-versions-column-arrow" aria-hidden="true">
							→
						</span>
					)}
					<div className="fo-versions-column is-target">
						<span className="fo-versions-column-mark">+</span>
						<span className="fo-versions-column-name">
							{labels.target.name}
						</span>
						<span className="fo-versions-column-when">
							{labels.target.when}
						</span>
					</div>
				</div>
			) : null}
			<div
				ref={viewRef}
				className={`fo-versions-view${split ? " is-split" : ""}`}
				aria-busy={!current}
			>
				{model && content ? (
					<RuntimeContext.Provider value={shadow}>
						<VirtualList
							key={preview ? "itself" : layoutKey}
							ref={listRef}
							count={model.rows.length}
							getKey={(index) => model.rows[index].key}
							indexOfKey={(key) => model.indexOfKey.get(String(key)) ?? -1}
							renderItem={renderRow}
							heightIndex={heights}
							pinnedKeys={ends}
							onMeasure={onMeasure}
							scrollTarget="self"
							className="fo-versions-scroller"
						/>
					</RuntimeContext.Provider>
				) : error ? null : (
					<div className="fo-versions-loading">{t("versions.loading")}</div>
				)}
			</div>
			{frame?.bottom(state)}
		</div>
	);
}
