import { createTranslator, type Translate } from "../i18n";
import type { ViewMode } from "../model/types";
import { ALL_MODES, type FolioOptions } from "../options";
import { type Extras, gather } from "./plugins/extras";
import { keyLabel } from "./plugins/keys";

/** Shortcuts that belong together, as the help lists them. */
export interface ShortcutGroup {
	id:
		| "format"
		| "blocks"
		| "select"
		| "code"
		| "table"
		| "general"
		| "markdown"
		/** Of a plugin, by its name. */
		| `plugin:${string}`;
	title: string;
	/** `keys` is ready to be shown: "⌘ ⇧ X", or what is typed ("## "). */
	items: Array<{ keys: string; label: string }>;
}

export const isMac = () =>
	typeof navigator !== "undefined" &&
	/Mac|iPhone|iPad/.test(navigator.platform);

type Row = [keys: string, label: string];

/** Every shortcut of an editor, in its language and for its system. */
export function shortcutGroups({
	t,
	mac,
	extras,
	modes,
	saves,
	versions,
	keys,
	slash,
	typing,
}: {
	t: Translate;
	mac: boolean;
	extras: Extras;
	modes: readonly ViewMode[];
	/** Whether ⌘S does something. */
	saves: boolean;
	versions: boolean;
	/** Those of the editor as a whole: ⌘S, ⌘F and so on. */
	keys: boolean;
	slash: boolean;
	/** Whether Markdown that is typed becomes what it says. */
	typing: boolean;
}): ShortcutGroup[] {
	const mod = mac ? "⌘" : "Ctrl";
	const alt = mac ? "⌥" : "Alt";
	const only = (shown: boolean, ...row: Row): Row[] => (shown ? [row] : []);
	const ofPlugin = (name: string | undefined) =>
		extras.shortcuts.flatMap(({ keys, label, in: own }) =>
			only(Boolean(label) && own === name, keyLabel(keys, mac), label ?? ""),
		);
	const titles = new Map(
		extras.keyHelp.map(({ plugin, title }) => [`plugin:${plugin}`, title]),
	);
	const groups: Array<[ShortcutGroup["id"], Row[]]> = [
		[
			"format",
			[
				[`${mod} B`, "format.bold"],
				[`${mod} I`, "format.italic"],
				[`${mod} U`, "format.underline"],
				[`${mod} ⇧ X / S`, "format.strike"],
				[`${mod} E`, "format.code"],
				[`${mod} K`, "format.link"],
			],
		],
		[
			"blocks",
			[
				...only(slash, "/", "help.slash"),
				[`${mod} ${alt} 1–6`, "help.heading"],
				[`${mod} ${alt} 0`, "blocks.paragraph"],
				[`${mod} ⇧ 7`, "blocks.numbered"],
				[`${mod} ⇧ 8`, "blocks.bulleted"],
				[`${mod} ⇧ 9`, "blocks.todo"],
				[`${mod} ↵`, "help.toggleTodo"],
				["Tab / ⇧ Tab", "help.indent"],
				["⇧ ↵", "help.lineBreak"],
				["⌫", "help.unformat"],
			],
		],
		[
			"select",
			[
				["Esc", "help.selectBlock"],
				["↑ / ↓", "help.selectNext"],
				["⇧ ↑ / ↓", "help.extend"],
				[`⇧ ${t("help.click")}`, "help.extendTo"],
				[`${mod} A`, "help.selectAll"],
				[`${alt} ⇧ ↑ / ↓`, "help.move"],
				[`${mod} D`, "menu.duplicate"],
				["⌫", "menu.delete"],
				["↵", "help.writeOn"],
			],
		],
		[
			"code",
			[
				["Tab / ⇧ Tab", "help.indent"],
				[`${mod} ↵`, "help.leave"],
				["Esc", "help.selectBlock"],
			],
		],
		[
			"table",
			[
				["Tab / ⇧ Tab", "help.cells"],
				["⇧ ← ↑ ↓ →", "help.cellRange"],
				[`${mod} A`, "help.allCells"],
				["⌫", "help.clearCells"],
				[`${mod} ↵`, "help.leave"],
			],
		],
		[
			"general",
			[
				[`${mod} Z`, "help.undo"],
				[`${mod} ⇧ Z / ${mod} Y`, "help.redo"],
				...only(keys, `${mod} F`, "help.find"),
				...only(keys, "↵ / ⇧ ↵", "help.matches"),
				...only(keys && modes.length > 1, `${mod} ⇧ 1–4`, "help.modes"),
				...only(keys && saves, `${mod} S`, "help.save"),
				...only(versions, `${mod} ${alt} ⇧ H`, "versions.title"),
				...only(versions, `${alt} ↑ / ↓`, "help.changes"),
				...only(versions, `${mod} ↵ / ⌫`, "help.decide"),
				...only(keys, `${mod} /`, "help.title"),
				...ofPlugin(undefined),
			],
		],
		...extras.keyHelp.map(({ plugin, items }): [ShortcutGroup["id"], Row[]] => [
			`plugin:${plugin}`,
			[
				...ofPlugin(plugin),
				...items.map(
					({ keys, label }): Row => [
						[keys]
							.flat()
							.map((each) => keyLabel(each, mac))
							.join(" / "),
						label,
					],
				),
			],
		]),
		[
			"markdown",
			typing
				? [
						["# – ###### ", "help.heading"],
						["- / * / + ", "blocks.bulleted"],
						["1. ", "blocks.numbered"],
						["[] / [x] ", "blocks.todo"],
						["> ", "blocks.quote"],
						["!> ", "blocks.callout"],
						["``` ↵", "blocks.code"],
						["---", "blocks.divider"],
						["**text**", "format.bold"],
						["*text*", "format.italic"],
						["`code`", "format.code"],
						["~~text~~", "format.strike"],
					]
				: [],
		],
	];
	return groups
		.filter(([, rows]) => rows.length)
		.map(([id, rows]) => ({
			id,
			title: t(titles.get(id) ?? `help.groups.${id}`),
			items: rows.map(([keys, label]) => ({ keys, label: t(label) })),
		}));
}

/**
 * What the help of an editor with these options lists: for a list of your own
 * where no editor is open. An open one tells by `getShortcuts()`.
 */
export function listShortcuts(options: FolioOptions = {}): ShortcutGroup[] {
	const { plugins = [], modes, onSave, storageKey, versions } = options;
	const { shortcuts, slashMenu, markdownShortcuts } = options;
	return shortcutGroups({
		t: createTranslator({ ...options, plugins }),
		mac: isMac(),
		extras: gather(plugins),
		modes: modes?.length ? modes : ALL_MODES,
		saves: Boolean(onSave || storageKey),
		versions: versions !== false,
		keys: shortcuts !== false,
		slash: slashMenu !== false,
		typing: markdownShortcuts !== false,
	});
}
