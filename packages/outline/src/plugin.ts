import type { Editor } from "./editor";
import type { Prefs } from "./fit";
import { ICONS } from "./icons";
import { messages } from "./locale";
import type { OutlinePage } from "./pages";
import { onDevice, type PrefsSource, readPrefs } from "./prefs";
import { type ButtonState, ITEMS, isNarrow, NAME, View } from "./view";

export interface OutlineOptions {
	/**
	 * Pages of the host, such as its other documents. In the drawer they are
	 * behind tabs beside the outline; in a wide window they stay in a panel at the
	 * left of the text, if one wants that, and the outline is at its right.
	 */
	pages?: readonly OutlinePage[];
	/**
	 * For a host with settings of its own: what is chosen there. The editor's
	 * settings have no rows for it then. Default: kept on this device.
	 */
	prefs?: PrefsSource;
	/** False: the host has a button of its own, which calls `toggle`. */
	button?: boolean;
	/**
	 * The drawer opened, with what closes it: for the back button of a phone.
	 * Null: it goes, however that came about.
	 */
	onDrawer?(close: (() => void) | null, editor: Editor): void;
	/**
	 * The ids of the headings that are folded, for a host that makes the plugin
	 * anew for each document: with a set that it keeps they are still folded when
	 * it comes back to one.
	 */
	folded?: Set<string>;
	/** For a button of the host: what it does, and whether that is open. Now, and when it changes. */
	onButton?(button: ButtonState, editor: Editor): void;
}

export type OutlinePlugin = ReturnType<typeof outlinePlugin>;

/**
 * ```ts
 * createEditor("#editor", { plugins: [outlinePlugin()] });
 * ```
 */
export function outlinePlugin({
	pages = [],
	prefs: source,
	button = true,
	onDrawer,
	onButton,
	folded = new Set(),
}: OutlineOptions = {}) {
	const views = new WeakMap<object, View>();
	const sourceOf = (editor: Editor) =>
		source ?? onDevice(editor.storage.device);
	const prefsOf = (editor: Editor) => readPrefs(sourceOf(editor));
	const viewOf = ({ store }: Editor) => views.get(store);

	/** At the left where it opens something at the left, else with the drawer. */
	const sideOf = (editor: Editor) =>
		viewOf(editor)?.button.kind === "panel" ? "left" : prefsOf(editor).drawer;
	const state = (editor: Editor) => {
		const kind = viewOf(editor)?.button.kind ?? "drawer";
		if (kind === "panel")
			return {
				icon: ICONS.sidebar,
				title: pages.length > 1 ? "toc.all" : pages[0].title,
			};
		return {
			icon: ICONS.outline,
			title: pages.length && kind === "drawer" ? "toc.all" : "toc.title",
		};
	};
	const item = (key: string, side: Prefs["drawer"]) => ({
		key,
		title: "toc.title",
		icon: ICONS.outline,
		in:
			side === "left"
				? { header: { instead: "outline" }, corner: "start" as const }
				: { corner: true },
		visible: (editor: Editor) => sideOf(editor) === side,
		active: (editor: Editor) => viewOf(editor)?.button.open ?? false,
		state,
		onClick: (editor: Editor) => viewOf(editor)?.toggle(),
	});
	const choose =
		(name: "outline" | "drawer") => (editor: Editor, value: string) => {
			sourceOf(editor).set({ [name]: value });
			viewOf(editor)?.update();
		};

	return {
		name: NAME,
		messages,
		/** The editor's own list of the headings is not there. */
		outline: true,
		buttons: button ? [item(ITEMS[0], "left"), item(ITEMS[1], "right")] : [],
		settings: source
			? []
			: [
					{
						label: "toc.view",
						visible: () => !isNarrow(),
						choices: [
							{ value: "list", label: "toc.viewList" },
							{ value: "dashes", label: "toc.viewDashes" },
							{ value: "off", label: "toc.viewOff" },
						],
						value: (editor: Editor): string => prefsOf(editor).outline,
						choose: choose("outline"),
					},
					{
						label: "toc.drawer",
						choices: [
							{ value: "left", label: "toc.left" },
							{ value: "right", label: "toc.right" },
						],
						value: (editor: Editor): string => prefsOf(editor).drawer,
						choose: choose("drawer"),
					},
				],
		setup(editor: Editor) {
			const { root } = editor;
			if (!root) return;
			const view = new View(editor, root, {
				pages,
				prefs: sourceOf(editor),
				folded,
				onDrawer: (close) => onDrawer?.(close, editor),
				onButton: (state) => onButton?.(state, editor),
			});
			views.set(editor.store, view);
			view.start();
			return () => {
				views.delete(editor.store);
				view.stop();
			};
		},

		/** What its button does; `from`: the host's own one, which the panel comes out of. */
		toggle: (editor: Editor, from?: HTMLElement | null) =>
			viewOf(editor)?.toggle(from),
		/**
		 * Open a page by its key, or "outline", wherever there is room for it. Only
		 * for now: with the button, the one that was chosen last comes back.
		 */
		show: (editor: Editor, page: string, from?: HTMLElement | null) =>
			viewOf(editor)?.show(page, from),
		/** Close the drawer, if it is open; resolves once it is gone. */
		close: (editor: Editor): Promise<void> =>
			viewOf(editor)?.close() ?? Promise.resolve(),
	};
}
