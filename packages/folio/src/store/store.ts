import { type LineRange, parseWithMap, serializeWithMap } from "../markdown";
import { createBlock } from "../model/schema";
import type {
	Block,
	FocusPosition,
	FocusTarget,
	ViewMode,
} from "../model/types";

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

export interface EditorState {
	blocks: Block[];
	markdown: string;
	/** Source line range of each block in `markdown`. */
	ranges: LineRange[];
	mode: ViewMode;
	settings: Settings;
	/** Block ids in block-selection mode, in document order. */
	selected: string[];
	/** Block whose editor currently holds focus. */
	activeId: string | null;
	slash: SlashState | null;
	canUndo: boolean;
	canRedo: boolean;
	/** Bumps on every document change; used by autosave. */
	revision: number;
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
}

type FocusHandler = (position: FocusPosition) => boolean | undefined;
type Listener = () => void;

const COALESCE_MS = 900;
const HISTORY_LIMIT = 300;

export class EditorStore {
	state: EditorState;
	private listeners = new Set<Listener>();
	private undoStack: Snapshot[] = [];
	private redoStack: Snapshot[] = [];
	private lastCoalesce: { key: string; at: number } | null = null;
	private focusHandlers = new Map<string, FocusHandler>();
	private pendingFocus: FocusTarget | null = null;
	/** Most recent caret position reported by an editable block. */
	caret: FocusTarget | null = null;

	constructor(blocks: Block[], settings: Settings = defaultSettings) {
		const doc = blocks.length ? blocks : [createBlock("paragraph")];
		const { markdown, ranges } = serializeWithMap(doc);
		this.state = {
			blocks: doc,
			markdown,
			ranges,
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

	subscribe = (listener: Listener) => {
		this.listeners.add(listener);
		return () => this.listeners.delete(listener);
	};

	getState = () => this.state;

	private set(patch: Partial<EditorState>) {
		this.state = { ...this.state, ...patch };
		for (const l of this.listeners) l();
	}

	/* ------------------------------ queries ------------------------------- */

	indexOf(id: string) {
		return this.state.blocks.findIndex((b) => b.id === id);
	}

	get(id: string): Block | undefined {
		return this.state.blocks.find((b) => b.id === id);
	}

	/* ------------------------------ changes ------------------------------- */

	commit(blocks: Block[], options: CommitOptions = {}) {
		if (blocks.length === 0) blocks = [createBlock("paragraph")];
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
		const { markdown, ranges } = options.source ?? serializeWithMap(blocks);
		const ids = new Set(blocks.map((b) => b.id));
		if (options.focus !== undefined) this.pendingFocus = options.focus;
		this.set({
			blocks,
			markdown,
			ranges,
			selected: this.state.selected.filter((id) => ids.has(id)),
			canUndo: this.undoStack.length > 0,
			canRedo: this.redoStack.length > 0,
			revision: this.state.revision + 1,
		});
	}

	update(id: string, fn: (block: Block) => Block, options?: CommitOptions) {
		const blocks = this.state.blocks.map((b) => (b.id === id ? fn(b) : b));
		this.commit(blocks, options);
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

	/** Replace `count` blocks starting at `index` with `inserted`. */
	splice(
		index: number,
		count: number,
		inserted: Block[],
		options?: CommitOptions,
	) {
		const blocks = [...this.state.blocks];
		blocks.splice(index, count, ...inserted);
		this.commit(blocks, options);
	}

	insertAfter(id: string | null, inserted: Block[], options?: CommitOptions) {
		const index = id ? this.indexOf(id) + 1 : this.state.blocks.length;
		this.splice(index, 0, inserted, options);
	}

	remove(ids: string[], options?: CommitOptions) {
		const set = new Set(ids);
		this.commit(
			this.state.blocks.filter((b) => !set.has(b.id)),
			options,
		);
	}

	/** Move the given blocks so they start at `toIndex` (index in the original list). */
	move(ids: string[], toIndex: number, options?: CommitOptions) {
		const set = new Set(ids);
		const moving = this.state.blocks.filter((b) => set.has(b.id));
		if (!moving.length) return;
		const before = this.state.blocks
			.slice(0, toIndex)
			.filter((b) => !set.has(b.id));
		const after = this.state.blocks
			.slice(toIndex)
			.filter((b) => !set.has(b.id));
		const next = [...before, ...moving, ...after];
		if (next.every((b, i) => b === this.state.blocks[i])) return;
		this.commit(next, options);
	}

	/** Apply Markdown typed in the source editor, keeping block ids stable where possible. */
	setFromSource(markdown: string) {
		const parsed = parseWithMap(markdown);
		const old = this.state.blocks;
		const idMap = new Map<string, string>();
		const blocks = parsed.blocks.map((block, i) => {
			const prev = old[i];
			if (prev && prev.type === block.type) {
				idMap.set(block.id, prev.id);
				return { ...block, id: prev.id };
			}
			return block;
		});
		const ranges = parsed.ranges.map((r) => ({
			...r,
			id: idMap.get(r.id) ?? r.id,
		}));
		this.commit(blocks, {
			coalesce: "source",
			source: { markdown, ranges },
		});
	}

	load(blocks: Block[]) {
		this.undoStack = [];
		this.redoStack = [];
		this.commit(blocks, { history: false, focus: null });
		this.set({ canUndo: false, canRedo: false, selected: [] });
	}

	/* ------------------------------ history ------------------------------- */

	undo() {
		const snap = this.undoStack.pop();
		if (!snap) return;
		this.redoStack.push({ blocks: this.state.blocks, focus: this.caret });
		this.restore(snap);
	}

	redo() {
		const snap = this.redoStack.pop();
		if (!snap) return;
		this.undoStack.push({ blocks: this.state.blocks, focus: this.caret });
		this.restore(snap);
	}

	private restore(snap: Snapshot) {
		this.lastCoalesce = null;
		const { markdown, ranges } = serializeWithMap(snap.blocks);
		const focus =
			snap.focus && snap.blocks.some((b) => b.id === snap.focus?.blockId)
				? snap.focus
				: null;
		this.pendingFocus = focus;
		this.set({
			blocks: snap.blocks,
			markdown,
			ranges,
			selected: [],
			slash: null,
			canUndo: this.undoStack.length > 0,
			canRedo: this.redoStack.length > 0,
			revision: this.state.revision + 1,
		});
	}

	/* ------------------------------- focus -------------------------------- */

	registerFocus(id: string, handler: FocusHandler) {
		this.focusHandlers.set(id, handler);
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
		this.set({ mode, slash: null });
	}

	setSettings(patch: Partial<Settings>) {
		this.set({ settings: { ...this.state.settings, ...patch } });
	}
}
