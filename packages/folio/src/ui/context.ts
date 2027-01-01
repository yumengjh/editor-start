import {
	createContext,
	useCallback,
	useContext,
	useRef,
	useState,
	useSyncExternalStore,
} from "react";
import type { SlashItem } from "../blocks/registry";
import type { BodyFont, BuiltInFont } from "../bodyFont";
import type { CodeBlockOptions } from "../code/info";
import type { Translate } from "../i18n";
import { pageClassOf } from "../model/schema";
import type { FolioAPI, ImageOptions, StickerOptions } from "../options";
import { idleThrottle } from "../store/schedule";
import type { EditorState, EditorStore } from "../store/store";
import { createWatcher, type StateWatcher } from "../store/watch";
import type { ResolvedVirtual } from "../virtualConfig";
import type { AnnotationHost } from "./annotations/host";
import type { CoverHost } from "./cover/host";
import type { Anchor } from "./floating";
import type { Extras } from "./plugins/extras";
import type { MenuController } from "./plugins/menus";
import type { PanelController } from "./plugins/panels";
import type { ReviewHost } from "./review/host";
import type { RoomHost } from "./room/host";
import type { SideHost } from "./side/host";
import type { Suggestions } from "./suggestions";
import type { Uploads } from "./uploads";

/** Imperative bridge so the focused text block can drive the open slash menu. */
export interface SlashHandle {
	move(delta: number): void;
	choose(): void;
}

/** Instance-level options the views need (already resolved with defaults). */
export interface ViewOptions {
	readOnly: boolean;
	virtualize: ResolvedVirtual;
	virtualSource: ResolvedVirtual;
	virtualPreview: ResolvedVirtual;
	slashMenu: boolean;
	/** Slash / "turn into" item ids to offer; null means every registered item. */
	slashItems: string[] | null;
	inlineToolbar: boolean;
	blockHandles: boolean;
	/** Of the text, to choose from; undefined: the built-in ones. */
	fonts?: readonly (BuiltInFont | BodyFont)[];
	markdownShortcuts: boolean;
	placeholder?: string | false;
	attachments: boolean;
	emojis: boolean;
	/** "/" items of plugins, after the registered ones. */
	pluginItems: readonly SlashItem[];
	/** The toolbar above the phone keyboard is on. */
	keyboardToolbar: boolean;
	/** Dropped Markdown files replace the document instead of being attached. */
	dropImport: boolean;
	/** What is said about proposed changes: about all, or the current one. */
	reviewCards: "all" | "current";
	/** How code blocks are shown that do not say it themselves. */
	codeBlock: Required<CodeBlockOptions>;
}

/** Where a picked emoji goes. */
export interface EmojiTarget {
	blockId: string;
	offset: number;
}
/** A press on `trigger`, the button it opens from, closes it again. */
export type OpenEmoji = (
	anchor: Anchor,
	target?: EmojiTarget,
	trigger?: HTMLElement,
) => void;

/**
 * Everything one editor instance shares with its views. Nothing here is
 * global, so several editors can live on the same page.
 */
export interface Runtime {
	/** Unique per instance; prefix for element ids. */
	id: string;
	store: EditorStore;
	/** The public handle, for custom buttons. */
	api: FolioAPI;
	t: Translate;
	options: ViewOptions;
	/** What this editor's plugins add. */
	extras: Extras;
	/** Which of the plugins' panels is open. */
	panels: PanelController;
	/** The menu that somebody asked for. */
	menus: MenuController;
	/** Proposed changes, shown in the text. */
	review: ReviewHost;
	/** What plugins show at places in the text. */
	annotations: AnnotationHost;
	/** A plugin's panel beside the document. */
	side: SideHost;
	/** A plugin that has taken over the page, such as to draw on it. */
	cover: CoverHost;
	/** What plugins have beside the text. */
	room: RoomHost;
	suggestions: Suggestions;
	/** The editor's root element. */
	root: { current: HTMLElement | null };
	/** Container for menus and popovers (carries the theme variables). */
	layer: HTMLElement;
	slash: { current: SlashHandle | null };
	uploads: Uploads;
	/** What the host does for images, as it is now. */
	images(): ImageOptions;
	/** Asks the user, the way the host wants it. */
	confirm(message: string): Promise<boolean>;
	/** Opens the emoji panel next to `anchor`. */
	emoji: { current: OpenEmoji | null };
	/**
	 * `hidden`: a panel stands in for the phone keyboard, so fields ask for none.
	 * `held`: a file picker or screen has the focus for a moment; the toolbar and
	 * its panel stay for when it is back.
	 */
	keyboard: { hidden: boolean; held?: boolean };
	/** Ask the inline toolbar to open its link field for the current selection. */
	linkListeners: Set<() => void>;
	/** The screen that makes stickers, in this editor's language and theme. */
	prepareStickers(
		files: File[],
		source: StickerOptions,
	): Promise<File[] | null>;
	requestLink(): void;
	mac: boolean;
}

export const RuntimeContext = createContext<Runtime | null>(null);

export function useRuntime(): Runtime {
	const runtime = useContext(RuntimeContext);
	if (!runtime)
		throw new Error("Folio: editor views must render inside <FolioEditor>");
	return runtime;
}

export const useStore = (): EditorStore => useRuntime().store;
export const useT = (): Translate => useRuntime().t;
export const useLayer = (): HTMLElement => useRuntime().layer;
export const useViewOptions = (): ViewOptions => useRuntime().options;

/**
 * Subscribe to a slice of editor state. The selector must return stable
 * values and read the state through its argument: the component re-renders
 * only when a top-level key the selector read (`blocks`, `mode`,
 * `settings`…) changes.
 */
export function useEditor<T>(selector: (state: EditorState) => T): T {
	const store = useStore();
	const ref = useRef<StateWatcher | null>(null);
	ref.current ??= createWatcher();
	const watcher = ref.current;
	const subscribe = useCallback(
		(notify: () => void) => {
			watcher.notify = notify;
			return store.watchers.add(watcher);
		},
		[store, watcher],
	);
	const read = () => store.watchers.read(store.state, selector, watcher);
	return useSyncExternalStore(subscribe, read, read);
}

/** Whether block `id` is block-selected. Re-renders only when that changes. */
export function useIsSelected(id: string): boolean {
	const store = useStore();
	const subscribe = useCallback(
		(notify: () => void) => store.subscribeBlock(id, notify),
		[store, id],
	);
	const read = () => store.isSelected(id);
	return useSyncExternalStore(subscribe, read, read);
}

/** Whether block `id` holds the focus. Re-renders only when that changes. */
export function useIsActive(id: string): boolean {
	const store = useStore();
	const subscribe = useCallback(
		(notify: () => void) => store.subscribeBlock(id, notify),
		[store, id],
	);
	const read = () => store.isActive(id);
	return useSyncExternalStore(subscribe, read, read);
}

/** Subscribe to a value derived from the document (re-read after every document change). */
function useDocValue<T>(read: (store: EditorStore) => T): T {
	const store = useStore();
	const subscribe = useCallback(
		(notify: () => void) =>
			store.subscribe((changed) => {
				if (changed.has("revision") || changed.has("blocks")) notify();
			}),
		[store],
	);
	const get = () => read(store);
	return useSyncExternalStore(subscribe, get, get);
}

const readMarkdown = (store: EditorStore) => store.getMarkdown();

/** The document's Markdown. Only for views that show it: it is generated on demand. */
export const useMarkdown = (): string => useDocValue(readMarkdown);

/**
 * A value derived from the document that may lag behind it, for views that
 * are not worth updating on every keystroke (status bar, outline). Computed
 * on mount, then again in idle time, at most every `interval` ms, after the
 * blocks change. `compute` must depend on the store only; return the same
 * value to skip re-rendering.
 */
export function useIdleValue<T>(
	compute: (store: EditorStore) => T,
	interval = 500,
): T {
	const store = useStore();
	const computeRef = useRef(compute);
	computeRef.current = compute;
	const [cell] = useState(() => ({
		value: compute(store),
		blocks: store.state.blocks,
	}));
	const subscribe = useCallback(
		(notify: () => void) => {
			const task = idleThrottle(() => {
				cell.blocks = store.state.blocks;
				const value = computeRef.current(store);
				if (Object.is(value, cell.value)) return;
				cell.value = value;
				notify();
			}, interval);
			const off = store.subscribe((changed) => {
				if (changed.has("blocks")) task.schedule();
			});
			// Changed between the first render and this subscription.
			if (store.state.blocks !== cell.blocks) task.schedule();
			return () => {
				off();
				task.cancel();
			};
		},
		[store, cell, interval],
	);
	const read = () => cell.value;
	return useSyncExternalStore(subscribe, read, read);
}

/** Whether `node` belongs to this editor instance (its root or its layer). */
export function owns(runtime: Runtime, node: Node | null | undefined): boolean {
	if (!node) return false;
	return Boolean(
		runtime.root.current?.contains(node) || runtime.layer.contains(node),
	);
}

/** The element that scrolls, with what the document asks for its page. */
export function useScrollerClass(): string {
	const page = useEditor((s) => pageClassOf(s.blocks));
	return `fo-scroller fo-editor-scroller${page && ` ${page}`}`;
}
