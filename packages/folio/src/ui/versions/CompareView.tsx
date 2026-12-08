import {
	type KeyboardEvent,
	memo,
	useCallback,
	useEffect,
	useMemo,
	useRef,
	useState,
} from "react";
import { createBlock, indentOf, isListBlock } from "../../model/schema";
import type { Block } from "../../model/types";
import { EditorStore } from "../../store/store";
import type { BlockChange } from "../../versions/diff";
import type {
	Comparison,
	ContentCache,
} from "../../versions/integration/compare";
import type { VersionController } from "../../versions/integration/controller";
import { buildRows, type CompareRow } from "../../versions/integration/rows";
import { type Runtime, RuntimeContext, useRuntime } from "../context";
import { FenwickHeights } from "../virtual/fenwick";
import type { Measurement } from "../virtual/types";
import { VirtualList, type VirtualListHandle } from "../virtual/VirtualList";
import { ModifiedBlock, PlainBlock } from "./DiffBlocks";
import { VersionIcons } from "./icons";

/** Changes whose contents load before the comparison shows. */
const PRELOAD_CHANGES = 400;
/** Rows whose contents load before a comparison of two versions shows. */
const PRELOAD_ROWS = 120;
/** Wait for typing to pause before comparing the document again. */
const REFRESH_MS = 250;

type BlockRow = Extract<CompareRow, { kind: "block" }>;
type FoldRow = Extract<CompareRow, { kind: "fold" }>;
type Side = BlockRow["side"];

interface Loaded {
	selected: string;
	against: "current" | "previous";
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

function preloadHashes(comparison: Comparison): string[] {
	const live = Boolean(comparison.target.blocks);
	const hashes: string[] = [];
	for (const change of comparison.changes.slice(0, PRELOAD_CHANGES)) {
		if (change.kind !== "added") hashes.push(change.before.hash);
		if (change.kind !== "removed" && !live) hashes.push(change.after.hash);
	}
	if (!live) {
		const { rows } = buildRows(comparison);
		for (const row of rows.slice(0, PRELOAD_ROWS)) {
			if (row.kind !== "block") continue;
			const side = row.side === "base" ? comparison.base : comparison.target;
			const hash = side.entries[row.index]?.hash;
			if (hash) hashes.push(hash);
		}
	}
	return hashes;
}

/** A rough row height until the row is measured. */
function estimate(row: CompareRow, block: Block | undefined): number {
	if (row.kind === "fold") return 44;
	let height = 34;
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
	if (row.status === "modified" || row.status === "moved") height += 26;
	return height;
}

/** The number a numbered list item shows, counted on its own side. */
function ordinalOf(content: RowContent, row: BlockRow, block: Block): number {
	if (block.type !== "numbered") return 0;
	const level = indentOf(block);
	let first = block;
	let count = 1;
	for (let i = row.index - 1, steps = 0; i >= 0 && steps < 500; i--, steps++) {
		const previous = content.block(row.side, i);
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
	const moved =
		change &&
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
			className={`fo-versions-row is-${status}${current ? " is-current" : ""}`}
			data-row-key={row.key}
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

export interface CompareViewProps {
	controller: VersionController;
	selected: string;
	against: "current" | "previous";
	readOnly: boolean;
	onAgainst(against: "current" | "previous"): void;
}

/**
 * Read-only comparison of a version with the document or with the version
 * before it: changed blocks marked, unchanged runs folded, rendered with the
 * virtual list so huge documents stay fast.
 */
export function CompareView({
	controller,
	selected,
	against,
	readOnly,
	onAgainst,
}: CompareViewProps) {
	const runtime = useRuntime();
	const { t, store, mac } = runtime;
	const [liveRevision, setLiveRevision] = useState(0);
	const [loaded, setLoaded] = useState<Loaded | null>(null);
	const [error, setError] = useState<string | null>(null);

	// Follow the document while comparing with it.
	useEffect(() => {
		if (against !== "current") return;
		let timer: ReturnType<typeof setTimeout> | undefined;
		const off = store.subscribeChanges(() => {
			clearTimeout(timer);
			timer = setTimeout(() => setLiveRevision((n) => n + 1), REFRESH_MS);
		});
		return () => {
			off();
			clearTimeout(timer);
		};
	}, [store, against]);

	// biome-ignore lint/correctness/useExhaustiveDependencies: liveRevision compares again after document edits
	useEffect(() => {
		let active = true;
		setError(null);
		void (async () => {
			let comparison: Comparison;
			let oldest = false;
			if (against === "current")
				comparison = await controller.compare(selected, null);
			else {
				const previous = await controller.previous(selected);
				oldest = !previous;
				comparison = await controller.compare(previous?.id ?? null, selected);
			}
			await controller.comparer.content.load(preloadHashes(comparison));
			if (active) setLoaded({ selected, against, comparison, oldest });
		})().catch((reason: unknown) => {
			if (active)
				setError(reason instanceof Error ? reason.message : String(reason));
		});
		return () => {
			active = false;
		};
	}, [controller, selected, against, liveRevision]);

	const current =
		loaded?.selected === selected && loaded.against === against ? loaded : null;

	// A new selection starts with every fold closed, at its first change.
	const selectionKey = `${selected}\n${against}`;
	const [lastKey, setLastKey] = useState(selectionKey);
	const [expanded, setExpanded] = useState<ReadonlySet<string>>(
		() => new Set(),
	);
	const [cursor, setCursor] = useState(-1);
	if (lastKey !== selectionKey) {
		setLastKey(selectionKey);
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
		if (!current) return null;
		const live = current.comparison.target.blocks;
		return buildRows(current.comparison, {
			expanded,
			indexOf:
				live && live === store.state.blocks
					? (id) => store.indexOf(id)
					: undefined,
		});
	}, [current, expanded, store]);

	// Row heights: estimates, replaced by measurements kept per row key.
	const measured = useRef(new Map<string, number>());
	const [, setMeasureRevision] = useState(0);
	const heights = useMemo(() => {
		if (!model || !content) return new FenwickHeights();
		return new FenwickHeights(
			model.rows.map(
				(row) =>
					measured.current.get(row.key) ??
					estimate(
						row,
						row.kind === "block"
							? content.block(row.side, row.index)
							: undefined,
					),
			),
		);
	}, [model, content]);
	const onMeasure = useCallback(
		(measurements: readonly Measurement[]) => {
			let changed = false;
			for (const { index, key, height } of measurements) {
				measured.current.set(String(key), height);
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
		[heights],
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

	// Blocks render read-only against a store of their own, so their focus
	// and selection hooks never reach the editor.
	const [shadowStore] = useState(
		() => new EditorStore([createBlock("paragraph")], store.state.settings),
	);
	const shadow = useMemo<Runtime>(
		() => ({
			...runtime,
			id: `${runtime.id}-versions`,
			store: shadowStore,
			options: {
				...runtime.options,
				readOnly: true,
				slashMenu: false,
				inlineToolbar: false,
				blockHandles: false,
				markdownShortcuts: false,
			},
			slash: { current: null },
		}),
		[runtime, shadowStore],
	);

	const canRestore =
		!readOnly &&
		against === "current" &&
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
	const currentRow = position >= 0 ? (model?.changes[position] ?? -1) : -1;

	const renderRow = (index: number) => {
		if (!model || !content) return null;
		const row = model.rows[index];
		if (row.kind === "fold") return <FoldView row={row} onExpand={expand} />;
		const block = content.block(row.side, row.index);
		const change = row.change;
		const before =
			change?.kind === "modified"
				? content.block("base", change.before.index)
				: undefined;
		if (!block || (change?.kind === "modified" && !before)) {
			const hash = content.hash(row.side, row.index);
			if (!block && hash) missing.current.add(hash);
			if (change?.kind === "modified" && !before)
				missing.current.add(change.before.hash);
			return (
				<div className="fo-versions-row is-loading" data-row-key={row.key} />
			);
		}
		return (
			<RowView
				row={row}
				block={block}
				before={before}
				ordinal={ordinalOf(content, row, block)}
				current={index === currentRow}
				onRestore={canRestore && change ? restoreChange : undefined}
			/>
		);
	};

	return (
		// biome-ignore lint/a11y/noStaticElementInteractions: Alt+↑/↓ move between changes anywhere in the view
		<div className="fo-versions-compare" onKeyDown={onKeyDown}>
			<div className="fo-versions-compare-head">
				<div
					className="fo-segmented"
					role="tablist"
					aria-label={t("versions.compareWith")}
				>
					{(["current", "previous"] as const).map((value) => (
						<button
							key={value}
							type="button"
							role="tab"
							aria-selected={against === value}
							className={against === value ? "on" : ""}
							onClick={() => onAgainst(value)}
						>
							{t(
								value === "current" ? "versions.current" : "versions.previous",
							)}
						</button>
					))}
				</div>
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
			{current?.oldest ? (
				<p className="fo-versions-note">{t("versions.noPrevious")}</p>
			) : null}
			{error ? (
				<p className="fo-versions-error" role="alert">
					{t("versions.error", { message: error })}
				</p>
			) : null}
			<div ref={viewRef} className="fo-versions-view" aria-busy={!current}>
				{model && content ? (
					<RuntimeContext.Provider value={shadow}>
						<VirtualList
							ref={listRef}
							count={model.rows.length}
							getKey={(index) => model.rows[index].key}
							indexOfKey={(key) => model.indexOfKey.get(String(key)) ?? -1}
							renderItem={renderRow}
							heightIndex={heights}
							onMeasure={onMeasure}
							scrollTarget="self"
							className="fo-versions-scroller"
						/>
					</RuntimeContext.Provider>
				) : error ? null : (
					<div className="fo-versions-loading">{t("versions.loading")}</div>
				)}
			</div>
		</div>
	);
}
