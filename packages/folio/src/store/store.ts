import type { BlockTree } from "../core/blockTree";
import {
	type BlockSpan,
	changedSpan,
	joinLayout,
	type LineRange,
	MarkdownCache,
	type MarkdownLayout,
	type ParagraphIndent,
	parseWithMap,
} from "../markdown";
import { createBlock, getSchema } from "../model/schema";
import type { TableBorders } from "../model/table";
import type {
	Block,
	FocusPosition,
	FocusTarget,
	ViewMode,
} from "../model/types";
import { HEADING_WEIGHT } from "../model/weight";
import type { CopiedData, Pasted, PastedData } from "../plugin";
import {
	applyIndexedSourceEdit,
	applySourceEdit,
	type IndexedSource,
	partitionSource,
	prepareSource,
	reparseSourceDraft,
	replaceSourceMarkdown,
	type SourceEdit,
	type SourceSnapshot,
} from "../source";
import { reconcileSourceBlocks } from "../source/align";
import { updateCanonicalSource } from "../source/canonical";
import { countNewlines } from "../source/lineIndex";
import { SourceText } from "../source/text";
import type { DocStats, OutlineItem } from "./derived";
import { DocumentIndex } from "./documentIndex";
import { applyBlockChanges, type RemoteBlockChange } from "./remote";
import {
	type EditorSelection,
	type OrderedTextRange,
	sameSelection,
	type TextPoint,
} from "./selection";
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
	/** Of the text: one of `BUILT_IN_FONTS`, or of the host's `fonts`. */
	font: string;
	focusMode: boolean;
	typewriter: boolean;
	outline: boolean;
	syncScroll: boolean;
	toolbar: boolean;
	/** Floating format toolbar over selected text. */
	inlineToolbar: boolean;
	/** Emoji in the host's `emojiFont`, or as the device draws them. */
	emoji: "font" | "system";
	/** The gap between Chinese and Latin text; only where the host leaves it on. */
	spacing: boolean;
	/** What an indented paragraph moves in: its first line, or all of it. */
	paragraphIndent: ParagraphIndent;
	/** Of headings where the text says nothing: one of `TEXT_WEIGHTS`. */
	headingWeight: number;
	/** Which lines a table has that someone puts in. Those there are stay as they are. */
	tableBorders: TableBorders;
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
	emoji: "font",
	spacing: true,
	paragraphIndent: "first",
	headingWeight: HEADING_WEIGHT,
	tableBorders: "all",
};

/**
 * The editor state. Markdown is not part of it: it is generated on demand
 * with `store.getMarkdown()` / `store.getRanges()`.
 */
export interface EditorState {
	blocks: Block[];
	mode: ViewMode;
	settings: Settings;
	/**
	 * The editor-managed selection: a block range, or a text range across
	 * blocks. Null while the browser's own selection (inside one block) is
	 * in use.
	 */
	selection: EditorSelection | null;
	/** Block whose editor currently holds focus. */
	activeId: string | null;
	slash: SlashState | null;
	canUndo: boolean;
	canRedo: boolean;
	/** Bumps on every document change. */
	revision: number;
	/** Blocks that are in the document and not shown, see `setHidden`. */
	hidden: ReadonlySet<string>;
	/** Bumps when what plugins show may have changed without the document. */
	refreshes: number;
}

/**
 * What caused a document change:
 * - `edit`: typing and editing commands in the block editor;
 * - `undo` / `redo`;
 * - `source`: text typed in the Markdown source editor;
 * - `load`: the document was replaced from outside (`value` prop,
 *   `setMarkdown`, `setBlocks`, file import, new document, `store.load`).
 * - `remote`: blocks changed elsewhere arrived through a sync provider
 *   (`store.applyRemote`); not an undo step.
 */
export type ChangeOrigin =
	| "edit"
	| "undo"
	| "redo"
	| "load"
	| "source"
	| "remote";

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
	selection: EditorSelection | null;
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
	/**
	 * The next commit with this coalesce key joins this undo step however
	 * late it comes (a deletion followed by the IME text that replaces it).
	 */
	joinNext?: string;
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
	indexedSource?: IndexedSource;
	sourceDraft?: string | SourceText;
}

/** What a change helper already knows about the array it commits. */
interface ChangeHint {
	changed?: readonly string[];
	span?: BlockSpan;
	source?: { index: IndexedSource; edits: SourceEdit[] };
}

type BlockScrollAlign = "auto" | "start" | "center" | "end";
type BlockScroller = (
	id: string,
	align: BlockScrollAlign,
	afterAlign?: () => void,
) => boolean;

const NONE: ReadonlySet<string> = new Set();

const COALESCE_MS = 900;
/** How long `joinNext` waits for the commit it joins. */
const JOIN_MS = 60_000;
const HISTORY_LIMIT = 300;

/** Large snapshot replacements are reloaded by the source view. */
const SOURCE_RELOAD_BLOCKS = 2048;

interface SourceSync {
	version: number;
	previous: SourceEdit[] | null;
	canonical?: IndexedSource;
}

export class EditorStore {
	state: EditorState;
	/** Keyed subscriptions (used by `useEditor`): notified only when a key they read changes. */
	readonly watchers = new StateWatchers();
	private listeners = new Set<StateListener>();
	private changeListeners = new Set<ChangeListener>();
	private blockListeners = new Map<string, Set<() => void>>();
	/** Subscribed blocks last known to be block-selected. */
	private selectedSeen = new Set<string>();
	private undoStack: Snapshot[] = [];
	private redoStack: Snapshot[] = [];
	private lastCoalesce: { key: string; at: number; join?: boolean } | null =
		null;
	/** Open `transact()` calls, and whether the transaction saved its undo step. */
	private transaction: { depth: number; saved: boolean } | null = null;
	private focusHandlers = new Map<string, FocusHandler>();
	private pendingFocus: FocusTarget | null = null;
	private serializer = new MarkdownCache();
	private readonly documentIndex: DocumentIndex;
	private blockScroller: BlockScroller | null = null;
	private projection: Projection | null = null;
	/** What the plugins make of blocks that become HTML. */
	forHtml: (blocks: Block[]) => Block[] = (blocks) => blocks;
	/** What is copied, as the plugins want it. */
	forCopy: (copied: CopiedData, blocks: Block[]) => CopiedData = (copied) =>
		copied;
	/** What the plugins make of what is pasted. */
	readPasted: (data: PastedData) => Pasted | null = () => null;
	private hiddenBy = new Map<string, ReadonlySet<string>>();
	private sourceSync?: SourceSync;
	private sourceDraftListeners = new Set<() => void>();
	/**
	 * By block: the size that text begins with while there is none. The next
	 * item of a list goes on in the size of the one before. Not in the document,
	 * which keeps sizes with the text that has them.
	 */
	readonly startSizes = new Map<string, string>();
	/** The caret, or where it was last: undo puts it back there. */
	caret: FocusTarget | null = null;

	constructor(blocks: Block[], settings: Settings = defaultSettings) {
		const doc = blocks.length ? blocks : [createBlock("paragraph")];
		this.documentIndex = new DocumentIndex(doc);
		this.state = {
			blocks: doc,
			mode: "wysiwyg",
			settings,
			selection: null,
			activeId: null,
			slash: null,
			canUndo: false,
			canRedo: false,
			revision: 0,
			hidden: NONE,
			refreshes: 0,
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
		if (this.isSelected(id)) this.selectedSeen.add(id);
		return () => {
			listeners.delete(listener);
			if (!listeners.size && this.blockListeners.get(id) === listeners) {
				this.blockListeners.delete(id);
				this.selectedSeen.delete(id);
			}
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
			const blocksSelected =
				prev.selection?.kind === "blocks" || next.selection?.kind === "blocks";
			if (blocksSelected && (changed.has("selection") || changed.has("blocks")))
				this.notifySelection();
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

	/**
	 * Notify the subscribed (mounted) blocks that entered or left the block
	 * selection. The selection is a range, so each is checked by position:
	 * O(subscribed × log n), whatever the size of the range.
	 */
	private notifySelection() {
		for (const id of [...this.blockListeners.keys()]) {
			const now = this.isSelected(id);
			if (now === this.selectedSeen.has(id)) continue;
			if (now) this.selectedSeen.add(id);
			else this.selectedSeen.delete(id);
			this.notifyBlock(id);
		}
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

	/** Whether block `id` is block-selected: O(log n), whatever the range size. */
	isSelected(id: string): boolean {
		const range = this.blockRange();
		if (!range) return false;
		const index = this.indexOf(id);
		return index >= range.start && index <= range.end;
	}

	isActive(id: string): boolean {
		return this.state.activeId === id;
	}

	/* ------------------------------- hidden ------------------------------- */

	/**
	 * Leave blocks out of the block editor, such as what is folded or done. They
	 * stay in the document, in its Markdown and in the preview. Each `owner` has
	 * a list of its own; giving a new one replaces it, an empty one ends it.
	 */
	setHidden(owner: string, ids: Iterable<string>) {
		const own = new Set(ids);
		const before = this.hiddenBy.get(owner) ?? NONE;
		if (own.size === before.size && [...own].every((id) => before.has(id)))
			return;
		if (own.size) this.hiddenBy.set(owner, own);
		else this.hiddenBy.delete(owner);
		const lists = [...this.hiddenBy.values()];
		this.set({
			hidden:
				lists.length < 2
					? (lists[0] ?? NONE)
					: new Set(lists.flatMap((list) => [...list])),
		});
	}

	/** Not shown now. What is being written in stays until the caret leaves it. */
	isHidden(id: string | undefined): boolean {
		return (
			id !== undefined &&
			this.state.hidden.has(id) &&
			this.state.activeId !== id
		);
	}

	/** Show one block again, such as a match of a search, until its owner says otherwise. */
	reveal(id: string) {
		if (!this.state.hidden.has(id)) return;
		for (const [owner, ids] of [...this.hiddenBy])
			if (ids.has(id))
				this.setHidden(
					owner,
					[...ids].filter((each) => each !== id),
				);
	}

	/** Have plugins look again: something they show changed outside the document. */
	refresh() {
		this.set({ refreshes: this.state.refreshes + 1 });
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
		projection.markdown ??=
			projection.indexedSource?.markdown.slice(0) ??
			(projection.layout ? joinLayout(projection.layout) : "");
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

	/** Words and characters of the blocks from `start` up to, without, `end`. */
	countBlocks(start: number, end: number): Pick<DocStats, "words" | "chars"> {
		return this.documentIndex.countRange(this.state.blocks, start, end);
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

	private updateDocumentIndex(blocks: Block[], span: BlockSpan): void {
		const before = this.state.blocks;
		if (before === blocks) return;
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
		span ??= changedSpan(this.state.blocks, blocks);
		this.updateDocumentIndex(blocks, span);
		if (options.history !== false) {
			const now = Date.now();
			const last = this.lastCoalesce;
			const merge =
				options.coalesce &&
				last?.key === options.coalesce &&
				now - last.at < (last.join ? JOIN_MS : COALESCE_MS);
			const tx = this.transaction;
			if (!merge && !tx?.saved) {
				this.undoStack.push(this.snapshot());
				if (this.undoStack.length > HISTORY_LIMIT) this.undoStack.shift();
			}
			if (tx) tx.saved = true;
			this.lastCoalesce = options.joinNext
				? { key: options.joinNext, at: now, join: true }
				: options.coalesce
					? { key: options.coalesce, at: now }
					: null;
			this.redoStack = [];
		}
		const origin =
			options.origin ?? (options.source || hint.source ? "source" : "edit");
		const projection = hint.source
			? this.indexedProjection(blocks, hint.source.index)
			: options.source
				? { blocks, ...options.source }
				: null;
		this.replaceProjection(
			blocks,
			span,
			projection,
			origin,
			hint.source?.edits,
		);
		if (options.focus !== undefined) this.pendingFocus = options.focus;
		const selection = this.validSelection(this.state.selection, blocks);
		const revision = this.state.revision + 1;
		this.set({
			blocks,
			selection,
			canUndo: this.undoStack.length > 0,
			canRedo: this.redoStack.length > 0,
			revision,
		});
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

	/**
	 * Fill in props that arrive late, such as the address of an upload. Not an
	 * undo step: the undo and redo snapshots get them too, so stepping through
	 * history never brings back the block without them. With a function: only
	 * where it returns some, asked for each state the block was in.
	 */
	patchProps(
		id: string,
		props:
			| Record<string, unknown>
			| ((block: Block) => Record<string, unknown> | null),
	) {
		const more = (block: Block) =>
			typeof props === "function" ? props(block) : props;
		// Snapshots share unchanged blocks; keep sharing the patched ones.
		const patched = new Map<Block, Block>();
		const patch = (blocks: Block[]): Block[] => {
			const index = blocks.findIndex((b) => b.id === id);
			if (index < 0) return blocks;
			const block = blocks[index];
			let next = patched.get(block);
			if (!next) {
				const added = more(block);
				next = added
					? { ...block, props: { ...block.props, ...added } }
					: block;
				patched.set(block, next);
			}
			if (next === block) return blocks;
			const out = blocks.slice();
			out[index] = next;
			return out;
		};
		const rebase = (snap: Snapshot): Snapshot => ({
			...snap,
			blocks: patch(snap.blocks),
		});
		this.undoStack = this.undoStack.map(rebase);
		this.redoStack = this.redoStack.map(rebase);
		if (this.indexOf(id) < 0) return;
		this.flushSourceDraft();
		const at = this.indexOf(id);
		if (at < 0) return;
		const blocks = patch(this.state.blocks);
		if (blocks === this.state.blocks) return;
		this.apply(
			blocks,
			{ history: false },
			{ changed: [id], span: { start: at, oldEnd: at + 1, newEnd: at + 1 } },
		);
	}

	/**
	 * Another address for a picture, in every block that has it: see
	 * `BlockSchema.pictures`. Like `patchProps` not a step of its own; a block
	 * that only undo or redo brings back has it as well.
	 */
	replacePicture(from: string, to: string) {
		const swap = (block: Block) =>
			getSchema(block.type)?.pictures?.swap(block, from, to) ?? null;
		const seen = new Set<Block>();
		const ids = new Set<string>();
		for (const { blocks } of [this.state, ...this.undoStack, ...this.redoStack])
			for (const block of blocks) {
				if (seen.has(block)) continue;
				seen.add(block);
				if (!ids.has(block.id) && swap(block)) ids.add(block.id);
			}
		for (const id of ids) this.patchProps(id, swap);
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
	getSourceMarkdown = (): string => {
		const draft = this.project().sourceDraft;
		return draft === undefined
			? this.getMarkdown()
			: typeof draft === "string"
				? draft
				: draft.slice(0);
	};

	/** Monotonically increasing version of the exact text shown in the source editor. */
	getSourceVersion(): number {
		this.ensureSourceIndex();
		return this.sourceSync?.version ?? 0;
	}

	/** Apply sequential UTF-16 splices as one source transaction. */
	applySourceEdits(
		baseVersion: number,
		edits: readonly SourceEdit[],
		origin: ChangeOrigin = "source",
	): number | null {
		if (baseVersion !== (this.sourceSync?.version ?? 0)) return null;
		if (edits.length === 0) return baseVersion;
		const index = this.ensureSourceIndex();
		const projection = this.project();
		const initialDraft = projection.sourceDraft;
		let draft =
			typeof initialDraft === "string"
				? SourceText.from(initialDraft)
				: initialDraft;
		const before = draft ?? index.markdown;
		// A serialized placeholder has a range, but parses as an empty document.
		let next =
			index.markdown.length === 0
				? { ...index, blocks: [], ranges: [] }
				: index;
		let span: BlockSpan | undefined;
		for (const edit of edits) {
			const update = draft
				? reparseSourceDraft(next, draft.splice(edit))
				: applyIndexedSourceEdit(next, edit);
			if (update.deferred) {
				draft = update.markdown;
			} else {
				draft = undefined;
				if (update.plan.length === 0) next = { ...update, blocks: next.blocks };
				else next = update;
				const { from, to } = update.affected;
				span = {
					start: from,
					oldEnd: to,
					newEnd: to + next.blocks.length - index.blocks.length,
				};
			}
		}
		const changes = before.editsTo(draft ?? next.markdown);
		if (changes.length === 0) return baseVersion;
		const version = baseVersion + 1;
		if (draft || next.markdown === index.markdown) {
			this.setSourceDraft(projection, draft, changes);
		} else {
			const blocks =
				next.blocks.length || index.ranges.length
					? (next.blocks as Block[])
					: projection.blocks;
			this.apply(
				blocks,
				{ coalesce: origin === "source" ? "source" : undefined, origin },
				{
					span:
						edits.length === 1 && index.ranges.length && index.markdown.length
							? span
							: undefined,
					source: { index: next, edits: changes },
				},
			);
		}
		return version;
	}

	/** Return the splices from the previous source version, or null after a reload. */
	sourceChangesSince(version: number): SourceEdit[] | null {
		const current = this.sourceSync?.version ?? 0;
		if (version === current) return [];
		const edits = this.sourceSync?.previous;
		return version === current - 1 && edits
			? edits.map((edit) => ({ ...edit }))
			: null;
	}

	private indexedProjection(
		blocks: Block[],
		indexedSource: IndexedSource,
	): Projection {
		return {
			blocks,
			indexedSource,
			ranges: indexedSource.ranges as LineRange[],
			lines: indexedSource.lfCount,
		};
	}

	private ensureSourceIndex(): IndexedSource {
		this.sourceSync ??= { version: 0, previous: null };
		const sync = this.sourceSync;
		const projection = this.project();
		if (!sync.canonical) {
			const layout =
				projection.layout ?? this.serializer.layout(projection.blocks);
			const markdown = projection.layout
				? this.getMarkdown()
				: joinLayout(layout);
			sync.canonical = partitionSource(
				prepareSource(projection.blocks, { markdown, ranges: layout.ranges }),
			);
		}
		projection.indexedSource ??= projection.layout
			? sync.canonical
			: partitionSource(
					projection.sourceSnapshot ??
						prepareSource(projection.ranges.length ? projection.blocks : [], {
							markdown: this.getMarkdown(),
							ranges: projection.ranges,
						}),
				);
		return projection.indexedSource;
	}

	private recordSourceChanges(edits: SourceEdit[] | null) {
		if (!this.sourceSync || edits?.length === 0) return;
		this.sourceSync.version++;
		this.sourceSync.previous = edits;
	}

	private sourceText(projection: Projection | null): SourceText | undefined {
		const draft = projection?.sourceDraft;
		if (draft !== undefined)
			return typeof draft === "string" ? SourceText.from(draft) : draft;
		return projection?.indexedSource?.markdown;
	}

	private replaceProjection(
		blocks: Block[],
		span: BlockSpan,
		projection: Projection | null,
		origin: ChangeOrigin,
		sourceEdits?: SourceEdit[],
	) {
		const sync = this.sourceSync;
		const before = this.sourceText(this.projection);
		this.projection = projection;
		if (!sync) return;
		if (origin === "load") {
			sync.canonical = undefined;
			this.recordSourceChanges(null);
			return;
		}
		if (
			sync.canonical &&
			Math.max(span.oldEnd, span.newEnd) - span.start <= SOURCE_RELOAD_BLOCKS
		) {
			const index = projection?.indexedSource;
			const reuse =
				index && sourceEdits?.length === 1 && before === sync.canonical.markdown
					? { index, edit: sourceEdits[0] }
					: undefined;
			sync.canonical = updateCanonicalSource(
				sync.canonical,
				blocks,
				span,
				this.serializer,
				reuse,
			);
		} else {
			sync.canonical = undefined;
		}
		if (!projection && sync.canonical)
			this.projection = this.indexedProjection(blocks, sync.canonical);
		if (sourceEdits) {
			this.recordSourceChanges(sourceEdits);
			return;
		}
		if (projection?.markdown !== undefined)
			projection.indexedSource = partitionSource(
				prepareSource(projection.ranges.length ? blocks : [], {
					markdown: projection.markdown,
					ranges: projection.ranges,
				}),
			);
		const after = this.sourceText(this.projection);
		this.recordSourceChanges(before && after ? before.editsTo(after) : null);
	}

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

	private setSourceDraft(
		projection: Projection,
		markdown: string | SourceText | undefined,
		changes?: SourceEdit[],
	) {
		if (projection.sourceDraft === markdown) return;
		const before = this.sourceSync ? this.sourceText(projection) : undefined;
		projection.sourceDraft = markdown;
		if (this.sourceSync) {
			const after = this.sourceText(projection);
			this.recordSourceChanges(
				changes ?? (before && after ? before.editsTo(after) : null),
			);
		}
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
		if (draft !== undefined)
			this.commitWholeSource(
				typeof draft === "string" ? draft : draft.slice(0),
				"source",
			);
	}

	load(blocks: Block[]) {
		this.undoStack = [];
		this.redoStack = [];
		this.apply(blocks, { history: false, focus: null, origin: "load" }, {});
		this.set({
			canUndo: false,
			canRedo: false,
			selection: null,
		});
	}

	/**
	 * Apply blocks changed elsewhere (see `RemoteBlockChange`). This is not an
	 * undo step, and the undo and redo snapshots receive the same changes, so
	 * undo and redo only revert local edits. An unsaved source-mode draft is
	 * committed first so it is not lost.
	 */
	applyRemote(changes: readonly RemoteBlockChange[]) {
		if (changes.length === 0) return;
		this.flushSourceDraft();
		const current = this.state.blocks;
		const next = applyBlockChanges(current, changes);
		const rebase = (snap: Snapshot): Snapshot => ({
			...snap,
			blocks: applyBlockChanges(snap.blocks, changes, next),
		});
		this.undoStack = this.undoStack.map(rebase);
		this.redoStack = this.redoStack.map(rebase);
		this.apply(
			next,
			{ history: false, origin: "remote" },
			{ changed: [...new Set(changes.map((c) => c.id))] },
		);
	}

	/**
	 * Run several commits as one undo step (e.g. delete a selection, then
	 * split the block). Commits inside still notify listeners one by one.
	 */
	transact<T>(fn: () => T): T {
		const outer = this.transaction;
		this.transaction = outer ?? { depth: 0, saved: false };
		this.transaction.depth++;
		try {
			return fn();
		} finally {
			this.transaction.depth--;
			if (!outer) this.transaction = null;
		}
	}

	/* ------------------------------ history ------------------------------- */

	/** `quiet`: the caret goes nowhere, for the keyboard would come with it. */
	undo(quiet = false) {
		const snap = this.undoStack.pop();
		if (!snap) return;
		this.redoStack.push(this.snapshot(snap));
		this.restore(snap, "undo", quiet);
	}

	redo(quiet = false) {
		const snap = this.redoStack.pop();
		if (!snap) return;
		this.undoStack.push(this.snapshot(snap));
		this.restore(snap, "redo", quiet);
	}

	/** What is written next is a step of its own to undo. */
	endStep() {
		this.lastCoalesce = null;
	}

	/** `next` replaces what there is now: the way back leads to what changed. */
	private snapshot(next?: Snapshot): Snapshot {
		const { blocks, selection } = this.state;
		let focus = this.caret;
		if (next && focus) {
			const index = this.indexOf(focus.blockId);
			const span = changedSpan(blocks, next.blocks);
			// The caret has gone elsewhere since.
			if (index < span.start || index >= span.oldEnd) focus = next.focus;
		}
		return { blocks, focus, selection };
	}

	private restore(snap: Snapshot, origin: ChangeOrigin, quiet: boolean) {
		this.lastCoalesce = null;
		const span = changedSpan(this.state.blocks, snap.blocks);
		this.updateDocumentIndex(snap.blocks, span);
		this.replaceProjection(snap.blocks, span, null, origin);
		const focus =
			snap.focus && this.blockTree.has(snap.focus.blockId) ? snap.focus : null;
		// With whole blocks selected it stays so: there was no caret to go to.
		const isThere = (s: EditorSelection | null) =>
			s?.kind === "blocks" &&
			this.blockTree.has(s.anchor) &&
			this.blockTree.has(s.focus);
		const selection =
			this.state.selection?.kind === "blocks"
				? ([snap.selection, this.state.selection].find(isThere) ?? null)
				: null;
		this.pendingFocus = selection || quiet ? null : focus;
		const revision = this.state.revision + 1;
		this.set({
			blocks: snap.blocks,
			selection,
			slash: null,
			canUndo: this.undoStack.length > 0,
			canRedo: this.redoStack.length > 0,
			revision,
		});
		this.emit({ revision, origin });
		// What came back is seen all the same. Not by the caret: right after a tap
		// it may not have been noted yet, and it may have been elsewhere.
		const seen = snap.blocks[Math.min(span.start, snap.blocks.length - 1)];
		if (quiet && seen) this.scrollToBlock(seen.id);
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

	/** With `fallback`, a handler that is already there stays. */
	registerFocus(id: string, handler: FocusHandler, fallback = false) {
		if (fallback && this.focusHandlers.has(id)) return () => {};
		this.focusHandlers.set(id, handler);
		if (this.pendingFocus?.blockId === id) this.flushFocus();
		return () => {
			if (this.focusHandlers.get(id) === handler) this.focusHandlers.delete(id);
		};
	}

	/** Something covers the text: nothing in it takes the focus, nor a keyboard. */
	covered = false;

	/** Focus a block now if it is mounted, otherwise after the next render. */
	focus(blockId: string, position: FocusPosition) {
		if (this.covered) {
			this.pendingFocus = null;
			return;
		}
		this.reveal(blockId);
		const handler = this.focusHandlers.get(blockId);
		if (handler) {
			this.pendingFocus = null;
			if (this.state.selection) this.set({ selection: null });
			if (handler(position) === false) this.select([blockId]);
		} else {
			this.pendingFocus = { blockId, position };
			this.scrollToBlock(blockId);
		}
	}

	/** Something else has the focus: no block is to take it any more. */
	yieldFocus() {
		this.pendingFocus = null;
		this.clearSelection();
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

	/**
	 * Block-select `ids`. Block selections are ranges: this selects every
	 * block from the first to the last of `ids` in document order. An empty
	 * list clears the selection.
	 */
	select(ids: readonly string[]) {
		let lo = -1;
		let hi = -1;
		for (const id of ids) {
			const index = this.indexOf(id);
			if (index < 0) continue;
			if (lo < 0 || index < lo) lo = index;
			if (index > hi) hi = index;
		}
		if (lo < 0) {
			this.clearSelection();
			return;
		}
		const blocks = this.state.blocks;
		this.selectBlocks(blocks[lo].id, blocks[hi].id);
	}

	/** Block-select every block from `anchor` to `focus` (either order). */
	selectBlocks(anchor: string, focus: string = anchor) {
		if (!this.blockTree.has(anchor) || !this.blockTree.has(focus)) return;
		this.setSelection({ kind: "blocks", anchor, focus });
	}

	/** Block-select the whole document. */
	selectAllBlocks() {
		const blocks = this.state.blocks;
		this.selectBlocks(blocks[0].id, blocks[blocks.length - 1].id);
	}

	selectRange(fromId: string, toId: string) {
		this.selectBlocks(fromId, toId);
	}

	/**
	 * Select text from `anchor` to `focus` across blocks. Offsets are clamped
	 * to the block text. Returns false (and clears the editor-managed
	 * selection) when both ends are in one block: that range belongs to the
	 * browser's selection.
	 */
	selectText(anchor: TextPoint, focus: TextPoint): boolean {
		const next = this.validSelection(
			{ kind: "text", anchor, focus },
			this.state.blocks,
		);
		this.setSelection(next);
		return next !== null;
	}

	/** Set (or with null, clear) the editor-managed selection. */
	setSelection(selection: EditorSelection | null) {
		const next = selection
			? this.validSelection(selection, this.state.blocks)
			: null;
		if (sameSelection(next, this.state.selection)) return;
		this.set(next ? { selection: next, slash: null } : { selection: null });
	}

	/** Clear the editor-managed selection, or only a selection of `kind`. */
	clearSelection(kind?: EditorSelection["kind"]) {
		const current = this.state.selection;
		if (current && (!kind || current.kind === kind))
			this.set({ selection: null });
	}

	/** Index range of the block selection, in document order. */
	blockRange(): { start: number; end: number } | null {
		const selection = this.state.selection;
		if (selection?.kind !== "blocks") return null;
		const a = this.indexOf(selection.anchor);
		const b = this.indexOf(selection.focus);
		if (a < 0 || b < 0) return null;
		return a <= b ? { start: a, end: b } : { start: b, end: a };
	}

	/** The cross-block text selection in document order. */
	textRange(): OrderedTextRange | null {
		const selection = this.state.selection;
		if (selection?.kind !== "text") return null;
		const { anchor, focus } = selection;
		const a = this.indexOf(anchor.blockId);
		const f = this.indexOf(focus.blockId);
		if (a < 0 || f < 0) return null;
		const backward = f < a || (f === a && focus.offset < anchor.offset);
		return backward
			? { start: focus, end: anchor, startIndex: f, endIndex: a, backward }
			: { start: anchor, end: focus, startIndex: a, endIndex: f, backward };
	}

	/** Index range of the blocks either kind of selection touches. */
	selectionBounds(): { start: number; end: number } | null {
		const text = this.textRange();
		if (text) return { start: text.startIndex, end: text.endIndex };
		return this.blockRange();
	}

	/** Ids of the block-selected blocks, in document order (builds an array: O(range)). */
	selectedIds(): string[] {
		const range = this.blockRange();
		if (!range) return [];
		return this.state.blocks
			.slice(range.start, range.end + 1)
			.map((block) => block.id);
	}

	/** Number of block-selected blocks. */
	selectedCount(): number {
		const range = this.blockRange();
		return range ? range.end - range.start + 1 : 0;
	}

	/** Keep a selection valid for `blocks`; null when an end is gone. */
	private validSelection(
		selection: EditorSelection | null,
		blocks: Block[],
	): EditorSelection | null {
		if (!selection) return null;
		const tree = this.blockTree;
		if (selection.kind === "blocks")
			return tree.has(selection.anchor) && tree.has(selection.focus)
				? selection
				: null;
		const clamp = (point: TextPoint): TextPoint | null => {
			const block = blocks[tree.indexOf(point.blockId)];
			if (!block) return null;
			let length = 0;
			if (block.content)
				for (const run of block.content) length += run.text.length;
			const offset = Math.max(
				0,
				Math.min(Math.trunc(point.offset) || 0, length),
			);
			return offset === point.offset ? point : { ...point, offset };
		};
		const anchor = clamp(selection.anchor);
		const focus = clamp(selection.focus);
		if (!anchor || !focus || anchor.blockId === focus.blockId) return null;
		return anchor === selection.anchor && focus === selection.focus
			? selection
			: { kind: "text", anchor, focus };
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
