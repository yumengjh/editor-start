import type { BlockTree } from "../core/blockTree";
import {
	type BlockSpan,
	changedSpan,
	joinLayout,
	type LineRange,
	MarkdownCache,
	type MarkdownLayout,
	parseWithMap,
} from "../markdown";
import { createBlock } from "../model/schema";
import type {
	Block,
	FocusPosition,
	FocusTarget,
	ViewMode,
} from "../model/types";
import {
	applySourceEdit,
	prepareSource,
	replaceSourceMarkdown,
	type SourceEdit,
	type SourceSnapshot,
} from "../source";
import { reconcileSourceBlocks } from "../source/align";
import type { DocStats, OutlineItem } from "./derived";
import { DocumentIndex } from "./documentIndex";
import { StateWatchers } from "./watch";

export interface SlashState {
	blockId: string;
	/** Offset of the "/" character inside the block. */
	from: number;
	query: string;
	rect: { left: number; top: number; bottom: number };
}

export interface Settings {
	width: "narrow" | "wide";
	font: "sans" | "serif";
	focusMode: boolean;
	typewriter: boolean;
	outline: boolean;
	syncScroll: boolean;
	toolbar: boolean;
	/** Floating format toolbar over selected text. */
	inlineToolbar: boolean;
}

export const defaultSettings: Settings = {
	width: "narrow",
	font: "sans",
	focusMode: false,
	typewriter: false,
	outline: true,
	syncScroll: true,
	toolbar: true,
	inlineToolbar: true,
};

/**
 * The editor state. Markdown is not part of it: it is generated on demand
 * with `store.getMarkdown()` / `store.getRanges()`.
 */
export interface EditorState {
	blocks: Block[];
	mode: ViewMode;
	settings: Settings;
	/** Block ids in block-selection mode, in document order. */
	selected: string[];
	/** Block whose editor currently holds focus. */
	activeId: string | null;
	slash: SlashState | null;
	canUndo: boolean;
	canRedo: boolean;
	/** Bumps on every document change. */
	revision: number;
}

/**
 * What caused a document change:
 * - `edit`: typing and editing commands in the block editor;
 * - `undo` / `redo`;
 * - `source`: text typed in the Markdown source editor;
 * - `load`: the document was replaced from outside (`value` prop,
 *   `setMarkdown`, `setBlocks`, file import, new document, `store.load`).
 */
export type ChangeOrigin = "edit" | "undo" | "redo" | "load" | "source";

/** A document change, as passed to `subscribeChanges` listeners and `onChange`. */
export interface EditorChange {
	/** `state.revision` after the change. */
	revision: number;
	origin: ChangeOrigin;
	/**
	 * Ids of the blocks the change modified, inserted, removed or moved, when
	 * the store knows them without comparing documents. Undefined when any
	 * block may have changed (undo, redo, load, source edits, and `commit()`
	 * of a whole new block array).
	 */
	blockIds?: readonly string[];
}

interface Snapshot {
	blocks: Block[];
	focus: FocusTarget | null;
}

export interface CommitOptions {
	/** Consecutive commits with the same key within a short window merge into one undo step. */
	coalesce?: string;
	/** Where the caret should go after the change renders. */
	focus?: FocusTarget | null;
	/** Exact source text when the change came from the Markdown editor. */
	source?: { markdown: string; ranges: LineRange[] };
	/** Skip the undo history (e.g. loading a document). */
	history?: false;
	/** What caused the change: "edit" by default, "source" when `source` is given. */
	origin?: ChangeOrigin;
}

type FocusHandler = (position: FocusPosition) => boolean | undefined;
/** State listener; receives the top-level keys whose values changed. */
export type StateListener = (changed: ReadonlySet<keyof EditorState>) => void;
export type ChangeListener = (change: EditorChange) => void;

/** The Markdown of one blocks array: serialized, or the text typed in the source editor. */
interface Projection {
	blocks: Block[];
	ranges: LineRange[];
	layout?: MarkdownLayout;
	markdown?: string;
	lines?: number;
	sourceSnapshot?: SourceSnapshot;
	sourceDraft?: string;
}

/** What a change helper already knows about the array it commits. */
interface ChangeHint {
	changed?: readonly string[];
	span?: BlockSpan;
}

type BlockScrollAlign = "auto" | "start" | "center" | "end";
type BlockScroller = (
	id: string,
	align: BlockScrollAlign,
	afterAlign?: () => void,
) => boolean;

const COALESCE_MS = 900;
const HISTORY_LIMIT = 300;

function countNewlines(text: string) {
	let n = 0;
	for (let i = text.indexOf("\n"); i !== -1; i = text.indexOf("\n", i + 1)) n++;
	return n;
}

export class EditorStore {
	state: EditorState;
	/** Keyed subscriptions (used by `useEditor`): notified only when a key they read changes. */
	readonly watchers = new StateWatchers();
	private listeners = new Set<StateListener>();
	private changeListeners = new Set<ChangeListener>();
	private blockListeners = new Map<string, Set<() => void>>();
	private undoStack: Snapshot[] = [];
	private redoStack: Snapshot[] = [];
	private lastCoalesce: { key: string; at: number } | null = null;
	private focusHandlers = new Map<string, FocusHandler>();
	private pendingFocus: FocusTarget | null = null;
	private serializer = new MarkdownCache();
	private readonly documentIndex: DocumentIndex;
	private blockScroller: BlockScroller | null = null;
	private projection: Projection | null = null;
	private sourceDraftListeners = new Set<() => void>();
	private selection: { ids: string[]; set: Set<string> } | null = null;
	/** Most recent caret position reported by an editable block. */
	caret: FocusTarget | null = null;

	constructor(blocks: Block[], settings: Settings = defaultSettings) {
		const doc = blocks.length ? blocks : [createBlock("paragraph")];
		this.documentIndex = new DocumentIndex(doc);
		this.state = {
			blocks: doc,
			mode: "wysiwyg",
			settings,
			selected: [],
			activeId: null,
			slash: null,
			canUndo: false,
			canRedo: false,
			revision: 0,
		};
	}

	/* ---------------------------- subscription ---------------------------- */

	/** Listen to every state change. */
	subscribe = (listener: StateListener) => {
		this.listeners.add(listener);
		return () => this.listeners.delete(listener);
	};

	/** Listen to document changes: one call per commit, undo, redo or load. */
	subscribeChanges(listener: ChangeListener): () => void {
		this.changeListeners.add(listener);
		return () => {
			this.changeListeners.delete(listener);
		};
	}

	/** Listen to one block's selected / active state; only called when that block's state changes. */
	subscribeBlock(id: string, listener: () => void): () => void {
		let listeners = this.blockListeners.get(id);
		if (!listeners) {
			listeners = new Set();
			this.blockListeners.set(id, listeners);
		}
		listeners.add(listener);
		return () => {
			listeners.delete(listener);
			if (!listeners.size && this.blockListeners.get(id) === listeners)
				this.blockListeners.delete(id);
		};
	}

	getState = () => this.state;

	private set(patch: Partial<EditorState>) {
		const prev = this.state;
		const next = { ...prev, ...patch };
		this.state = next;
		const changed = new Set<keyof EditorState>();
		for (const key of Object.keys(patch) as Array<keyof EditorState>)
			if (prev[key] !== next[key]) changed.add(key);
		if (this.blockListeners.size) {
			if (changed.has("selected"))
				this.notifySelection(prev.selected, next.selected);
			if (changed.has("activeId")) {
				this.notifyBlock(prev.activeId);
				this.notifyBlock(next.activeId);
			}
		}
		if (changed.size) this.watchers.dispatch(changed);
		for (const l of this.listeners) l(changed);
	}

	private emit(change: EditorChange) {
		for (const l of this.changeListeners) l(change);
	}

	private notifyBlock(id: string | null) {
		const listeners = id ? this.blockListeners.get(id) : undefined;
		if (listeners) for (const l of listeners) l();
	}

	/** Notify the blocks that entered or left the selection. */
	private notifySelection(prev: string[], next: string[]) {
		const before = new Set(prev);
		const after = new Set(next);
		if (this.blockListeners.size < before.size + after.size) {
			for (const id of [...this.blockListeners.keys()])
				if (before.has(id) !== after.has(id)) this.notifyBlock(id);
			return;
		}
		for (const id of before) if (!after.has(id)) this.notifyBlock(id);
		for (const id of after) if (!before.has(id)) this.notifyBlock(id);
	}

	/* ------------------------------ queries ------------------------------- */

	get blockTree(): BlockTree {
		return this.documentIndex.tree;
	}

	setHeightEstimator(estimate: (block: Block) => number): () => void {
		return this.documentIndex.setHeightEstimator(estimate);
	}

	indexOf(id: string) {
		return this.blockTree.indexOf(id);
	}

	get(id: string): Block | undefined {
		return this.state.blocks[this.indexOf(id)];
	}

	isSelected(id: string): boolean {
		const ids = this.state.selected;
		if (ids.length <= 8) return ids.includes(id);
		if (this.selection?.ids !== ids)
			this.selection = { ids, set: new Set(ids) };
		return this.selection.set.has(id);
	}

	isActive(id: string): boolean {
		return this.state.activeId === id;
	}

	/* ----------------------------- markdown ------------------------------- */

	private project(): Projection {
		const blocks = this.state.blocks;
		let projection = this.projection;
		if (!projection || projection.blocks !== blocks) {
			const layout = this.serializer.layout(blocks);
			projection = {
				blocks,
				ranges: layout.ranges,
				layout,
				lines: layout.lines,
			};
			this.projection = projection;
		}
		return projection;
	}

	/**
	 * The document as Markdown. Generated on demand and cached until the
	 * blocks change; only blocks changed since the last call are serialized
	 * again. After an edit in the source editor it is the exact text typed.
	 */
	getMarkdown(): string {
		const projection = this.project();
		projection.markdown ??= projection.layout
			? joinLayout(projection.layout)
			: "";
		return projection.markdown;
	}

	/** Source line range of each block in `getMarkdown()`, in block order. */
	getRanges(): LineRange[] {
		return this.project().ranges;
	}

	/** Source line range of one block in `getMarkdown()`. */
	rangeOf(id: string): LineRange | undefined {
		const ranges = this.getRanges();
		const range = ranges[this.indexOf(id)];
		return range?.id === id ? range : ranges.find((r) => r.id === id);
	}

	/** Block covering a source line; separators map to the following block. */
	indexAtSourceLine(line: number): number {
		const ranges = this.getRanges();
		if (!ranges.length) return -1;
		this.documentIndex.syncLines(ranges);
		return this.blockTree.indexAtLine(line);
	}

	/**
	 * Number of lines in `getMarkdown()` (its count of "\n"), counted
	 * incrementally without generating the Markdown.
	 */
	getLineCount(): number {
		const blocks = this.state.blocks;
		const projection = this.projection;
		if (projection?.blocks !== blocks) return this.serializer.lineCount(blocks);
		projection.lines ??= countNewlines(projection.markdown ?? "");
		return projection.lines;
	}

	/* ---------------------------- derived data ---------------------------- */

	/** Word / character counts and reading time; only changed blocks are counted again. */
	getStats(): DocStats {
		return this.documentIndex.getStats();
	}

	/** First nonempty heading, or the first line of inline text. */
	getTitle(): string {
		return this.documentIndex.getTitle(this.state.blocks);
	}

	/** The headings, in order. The same array is returned while no heading changes. */
	getOutline(): OutlineItem[] {
		return this.documentIndex.getOutline(this.state.blocks);
	}

	/* ------------------------------ changes ------------------------------- */

	commit(blocks: Block[], options: CommitOptions = {}) {
		this.apply(blocks, options, {});
	}

	private updateDocumentIndex(blocks: Block[], hint?: BlockSpan): void {
		const before = this.state.blocks;
		if (before === blocks) return;
		const span = hint ?? changedSpan(before, blocks);
		this.documentIndex.update(before, blocks, span);
		this.serializer.noteLineEdit(before, blocks, span);
	}

	private apply(input: Block[], options: CommitOptions, hint: ChangeHint) {
		let blocks = input;
		let { changed, span } = hint;
		if (blocks.length === 0) {
			blocks = [createBlock("paragraph")];
			changed = undefined;
			span = undefined;
		}
		this.updateDocumentIndex(blocks, span);
		if (options.history !== false) {
			const now = Date.now();
			const merge =
				options.coalesce &&
				this.lastCoalesce?.key === options.coalesce &&
				now - this.lastCoalesce.at < COALESCE_MS;
			if (!merge) {
				this.undoStack.push({ blocks: this.state.blocks, focus: this.caret });
				if (this.undoStack.length > HISTORY_LIMIT) this.undoStack.shift();
			}
			this.lastCoalesce = options.coalesce
				? { key: options.coalesce, at: now }
				: null;
			this.redoStack = [];
		}
		this.projection = options.source
			? {
					blocks,
					markdown: options.source.markdown,
					ranges: options.source.ranges,
				}
			: null;
		if (options.focus !== undefined) this.pendingFocus = options.focus;
		// Drop selected blocks that no longer exist (only when there is a selection).
		let selected = this.state.selected;
		if (selected.length) {
			const kept = selected.filter((id) => this.blockTree.has(id));
			if (kept.length !== selected.length) selected = kept;
		}
		const revision = this.state.revision + 1;
		this.set({
			blocks,
			selected,
			canUndo: this.undoStack.length > 0,
			canRedo: this.redoStack.length > 0,
			revision,
		});
		const origin = options.origin ?? (options.source ? "source" : "edit");
		this.emit(
			changed ? { revision, origin, blockIds: changed } : { revision, origin },
		);
	}

	/** Replace one block and update its tree entry without comparing the arrays. */
	update(id: string, fn: (block: Block) => Block, options: CommitOptions = {}) {
		const blocks = this.state.blocks;
		const index = this.indexOf(id);
		const next = blocks.slice();
		if (index < 0) {
			// Unknown id: commits the unchanged document, as it always has.
			this.apply(next, options, {
				changed: [],
				span: { start: 0, oldEnd: 0, newEnd: 0 },
			});
			return;
		}
		const prev = blocks[index];
		const block = fn(prev);
		next[index] = block;
		const same = block.id === prev.id;
		this.apply(next, options, {
			changed: same ? [id] : [prev.id, block.id],
			span: { start: index, oldEnd: index + 1, newEnd: index + 1 },
		});
	}

	updateProps(
		id: string,
		props: Record<string, unknown>,
		options?: CommitOptions,
	) {
		this.update(
			id,
			(b) => ({ ...b, props: { ...b.props, ...props } }),
			options,
		);
	}

	/** Replace `count` blocks starting at `index` with `inserted` (same indexing as `Array#splice`). */
	splice(
		index: number,
		count: number,
		inserted: Block[],
		options: CommitOptions = {},
	) {
		const blocks = this.state.blocks;
		const len = blocks.length;
		const rel = Math.trunc(index) || 0;
		const start = rel < 0 ? Math.max(len + rel, 0) : Math.min(rel, len);
		const end =
			start + Math.min(Math.max(Math.trunc(count) || 0, 0), len - start);
		// No spread into Array#splice: it overflows the stack for very large pastes.
		const next = blocks.slice(0, start).concat(inserted, blocks.slice(end));
		const changed: string[] = [];
		for (let i = start; i < end; i++) changed.push(blocks[i].id);
		for (const block of inserted) changed.push(block.id);
		this.apply(next, options, {
			changed,
			span: { start, oldEnd: end, newEnd: start + inserted.length },
		});
	}

	insertAfter(id: string | null, inserted: Block[], options?: CommitOptions) {
		const index = id ? this.indexOf(id) + 1 : this.state.blocks.length;
		this.splice(index, 0, inserted, options);
	}

	remove(ids: string[], options: CommitOptions = {}) {
		const set = new Set(ids);
		const removed: string[] = [];
		const next = this.state.blocks.filter((b) => {
			if (!set.has(b.id)) return true;
			removed.push(b.id);
			return false;
		});
		this.apply(next, options, { changed: removed });
	}

	/** Move the given blocks so they start at `toIndex` (index in the original list). */
	move(ids: string[], toIndex: number, options: CommitOptions = {}) {
		const blocks = this.state.blocks;
		const set = new Set(ids);
		const moving = blocks.filter((b) => set.has(b.id));
		if (!moving.length) return;
		const before = blocks.slice(0, toIndex).filter((b) => !set.has(b.id));
		const after = blocks.slice(toIndex).filter((b) => !set.has(b.id));
		const next = [...before, ...moving, ...after];
		if (next.every((b, i) => b === blocks[i])) return;
		this.apply(next, options, { changed: moving.map((b) => b.id) });
	}

	/** The textarea may show a draft while a long code fence is still open. */
	getSourceMarkdown = (): string =>
		this.project().sourceDraft ?? this.getMarkdown();

	subscribeSource = (notify: () => void) => {
		this.sourceDraftListeners.add(notify);
		const unsubscribe = this.subscribeChanges(notify);
		return () => {
			unsubscribe();
			this.sourceDraftListeners.delete(notify);
		};
	};

	/** Apply source text, using a textarea splice when it matches the committed text. */
	setFromSource(
		markdown: string,
		origin: ChangeOrigin = "source",
		edit?: SourceEdit,
	) {
		const projection = this.project();
		const previous = this.getMarkdown();
		if (markdown === previous) {
			this.setSourceDraft(projection, undefined);
			return;
		}
		// The placeholder paragraph has no source range after the text is cleared.
		projection.sourceSnapshot ??= prepareSource(
			projection.ranges.length ? projection.blocks : [],
			{ markdown: previous, ranges: projection.ranges },
		);
		const snapshot = projection.sourceSnapshot;
		const result =
			projection.sourceDraft === undefined &&
			edit &&
			Number.isInteger(edit.from) &&
			Number.isInteger(edit.to) &&
			0 <= edit.from &&
			edit.from <= edit.to &&
			edit.to <= previous.length &&
			markdown.length ===
				previous.length - (edit.to - edit.from) + edit.insert.length &&
			markdown.startsWith(previous.slice(0, edit.from)) &&
			markdown.startsWith(edit.insert, edit.from) &&
			markdown.endsWith(previous.slice(edit.to))
				? applySourceEdit(snapshot, edit)
				: replaceSourceMarkdown(snapshot, markdown);
		if (result.deferred) {
			if (
				origin === "source" &&
				(this.state.mode === "source" || this.state.mode === "split")
			) {
				this.setSourceDraft(projection, result.markdown);
			} else {
				this.commitWholeSource(markdown, origin);
			}
			return;
		}
		// T7's materialized plan keeps unchanged objects and owns any new arrays.
		const blocks = result.plan.length
			? (result.blocks as Block[])
			: projection.blocks;
		const ranges = result.ranges as LineRange[];
		this.commit(blocks, {
			coalesce: origin === "source" ? "source" : undefined,
			source: { markdown, ranges },
			origin,
		});
		if (
			this.projection?.ranges === ranges &&
			this.projection.markdown === markdown
		) {
			this.projection.sourceSnapshot = result;
		}
	}

	private setSourceDraft(projection: Projection, markdown: string | undefined) {
		if (projection.sourceDraft === markdown) return;
		projection.sourceDraft = markdown;
		for (const notify of this.sourceDraftListeners) notify();
	}

	private commitWholeSource(markdown: string, origin: ChangeOrigin) {
		const parsed = parseWithMap(markdown);
		const { blocks } = reconcileSourceBlocks(
			this.state.blocks,
			parsed.blocks,
			[],
			undefined,
		);
		const ranges = parsed.ranges.map((range, i) => ({
			...range,
			id: blocks[i].id,
		}));
		this.commit(blocks, { source: { markdown, ranges }, origin });
	}

	private flushSourceDraft() {
		const draft = this.projection?.sourceDraft;
		if (draft !== undefined) this.commitWholeSource(draft, "source");
	}

	load(blocks: Block[]) {
		this.undoStack = [];
		this.redoStack = [];
		this.apply(blocks, { history: false, focus: null, origin: "load" }, {});
		this.set({
			canUndo: false,
			canRedo: false,
			selected: this.state.selected.length ? [] : this.state.selected,
		});
	}

	/* ------------------------------ history ------------------------------- */

	undo() {
		const snap = this.undoStack.pop();
		if (!snap) return;
		this.redoStack.push({ blocks: this.state.blocks, focus: this.caret });
		this.restore(snap, "undo");
	}

	redo() {
		const snap = this.redoStack.pop();
		if (!snap) return;
		this.undoStack.push({ blocks: this.state.blocks, focus: this.caret });
		this.restore(snap, "redo");
	}

	private restore(snap: Snapshot, origin: ChangeOrigin) {
		this.lastCoalesce = null;
		this.projection = null;
		this.updateDocumentIndex(snap.blocks);
		const focus =
			snap.focus && this.blockTree.has(snap.focus.blockId) ? snap.focus : null;
		this.pendingFocus = focus;
		const revision = this.state.revision + 1;
		this.set({
			blocks: snap.blocks,
			selected: this.state.selected.length ? [] : this.state.selected,
			slash: null,
			canUndo: this.undoStack.length > 0,
			canRedo: this.redoStack.length > 0,
			revision,
		});
		this.emit({ revision, origin });
	}

	/* ------------------------------- focus -------------------------------- */

	registerBlockScroller(scroll: BlockScroller): () => void {
		this.blockScroller = scroll;
		return () => {
			if (this.blockScroller === scroll) this.blockScroller = null;
		};
	}

	/** Scroll an editor surface to a block, mounting it if necessary. */
	scrollToBlock(
		id: string,
		align: BlockScrollAlign = "auto",
		afterAlign?: () => void,
	): boolean {
		return this.blockScroller?.(id, align, afterAlign) ?? false;
	}

	registerFocus(id: string, handler: FocusHandler) {
		this.focusHandlers.set(id, handler);
		if (this.pendingFocus?.blockId === id) this.flushFocus();
		return () => {
			if (this.focusHandlers.get(id) === handler) this.focusHandlers.delete(id);
		};
	}

	/** Focus a block now if it is mounted, otherwise after the next render. */
	focus(blockId: string, position: FocusPosition) {
		const handler = this.focusHandlers.get(blockId);
		if (handler) {
			this.pendingFocus = null;
			if (this.state.selected.length) this.set({ selected: [] });
			if (handler(position) === false) this.select([blockId]);
		} else {
			this.pendingFocus = { blockId, position };
			this.scrollToBlock(blockId);
		}
	}

	/** Called after every render of the block list. */
	flushFocus() {
		const target = this.pendingFocus;
		if (!target) return;
		this.pendingFocus = null;
		this.focus(target.blockId, target.position);
	}

	/** The block that was edited most recently (survives blur, for toolbar buttons). */
	lastActiveId: string | null = null;

	setActive(id: string | null) {
		if (id) this.lastActiveId = id;
		if (this.state.activeId !== id) this.set({ activeId: id });
	}

	/* ---------------------------- selection ------------------------------- */

	select(ids: string[]) {
		const set = new Set(ids);
		const ordered = this.state.blocks
			.filter((b) => set.has(b.id))
			.map((b) => b.id);
		const same =
			ordered.length === this.state.selected.length &&
			ordered.every((id, i) => id === this.state.selected[i]);
		if (!same) this.set({ selected: ordered, slash: null });
	}

	selectRange(fromId: string, toId: string) {
		const a = this.indexOf(fromId);
		const b = this.indexOf(toId);
		if (a < 0 || b < 0) return;
		const [lo, hi] = a < b ? [a, b] : [b, a];
		this.select(this.state.blocks.slice(lo, hi + 1).map((x) => x.id));
	}

	clearSelection() {
		if (this.state.selected.length) this.set({ selected: [] });
	}

	/* ------------------------------- misc --------------------------------- */

	setSlash(slash: SlashState | null) {
		this.set({ slash });
	}

	setMode(mode: ViewMode) {
		if (
			(this.state.mode === "source" || this.state.mode === "split") &&
			mode !== "source" &&
			mode !== "split"
		) {
			this.flushSourceDraft();
		}
		this.set({ mode, slash: null });
	}

	setSettings(patch: Partial<Settings>) {
		this.set({ settings: { ...this.state.settings, ...patch } });
	}
}
