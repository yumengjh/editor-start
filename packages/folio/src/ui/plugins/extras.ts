import {
	type BlockLook,
	getLooks,
	type SlashItem,
} from "../../blocks/registry";
import { installWithViews } from "../../define";
import { blocksToRuns } from "../../dom/blockText";
import type { PastePayload } from "../../dom/paste";
import { looksLikeMarkdown } from "../../dom/pasteText";
import { parseMarkdown } from "../../markdown";
import {
	deleteRange,
	insertText,
	marksAt,
	parseStyleCss,
	textOf,
} from "../../model/inline";
import { pieceFrom } from "../../model/pieces";
import { createBlock } from "../../model/schema";
import type { Block, Run } from "../../model/types";
import type { FolioAPI } from "../../options";
import type {
	FolioPlugin,
	InputRule,
	KeyCommand,
	Pasted,
	PastedData,
	PasteTools,
	PluginButton,
	PluginPanel,
	PluginPiece,
	PluginTextStyle,
} from "../../plugin";
import { convertBlock } from "../../store/commands";
import type { EditorStore } from "../../store/store";
import { lookOf } from "../domView";
import { iconOf } from "../iconOf";
import { matchesKey } from "./keys";

interface Shortcut {
	keys: string;
	label?: string;
	/** The plugin, if it has a part of its own in the help. */
	in?: string;
	run: KeyCommand;
}

/** What the plugins of one editor add to it. */
export interface Extras {
	plugins: readonly FolioPlugin[];
	/** One of them shows the headings itself. */
	outline: boolean;
	textStyles: readonly PluginTextStyle[];
	/** Sizes with a name; undefined where no plugin has any. */
	sizes?(editor: FolioAPI): { size: number; label: string }[];
	looks(type: string): readonly BlockLook[];
	buttons: readonly PluginButton[];
	panels: ReadonlyMap<string, PluginPanel>;
	slash: readonly SlashItem[];
	rules: readonly InputRule[];
	/** What the text can have in it, by its mark. */
	pieces: ReadonlyMap<string, PluginPiece>;
	shortcuts: readonly Shortcut[];
	/** Parts of the help, by the plugin they are of. */
	keyHelp: readonly {
		plugin: string;
		title: string;
		items: readonly { keys: string | string[]; label: string }[];
	}[];
}

/** One plugin's looks and items: made once, so that nothing is mounted anew. */
interface Prepared {
	looks: ReadonlyMap<string, BlockLook>;
	slash: readonly SlashItem[];
}
const prepared = new WeakMap<FolioPlugin, Prepared>();

function prepare(plugin: FolioPlugin): Prepared {
	installWithViews(plugin);
	let made = prepared.get(plugin);
	if (!made) {
		made = {
			looks: new Map(
				Object.entries(plugin.extend ?? {}).map(([type, extension]) => [
					type,
					lookOf(extension),
				]),
			),
			slash: (plugin.slash ?? []).map((item) => ({
				id: item.id,
				label: item.label,
				icon: iconOf(item.icon),
				keywords: item.keywords ?? [item.id],
				group: item.group ?? "advanced",
				hint: item.hint,
				type: "",
				run: item.run,
			})),
		};
		prepared.set(plugin, made);
	}
	return made;
}

const NONE: readonly BlockLook[] = [];

export function gather(plugins: readonly FolioPlugin[]): Extras {
	const all = plugins.map(prepare);
	const own = new Map<string, readonly BlockLook[]>();
	const ofPlugins = (type: string) => {
		let looks = own.get(type);
		if (!looks) {
			looks = all.flatMap(
				({ looks }) =>
					[looks.get(type), looks.get("*")].filter(Boolean) as BlockLook[],
			);
			own.set(type, looks);
		}
		return looks;
	};
	return {
		plugins,
		outline: plugins.some(({ outline }) => outline),
		textStyles: plugins.flatMap((plugin) =>
			(plugin.textStyles ?? []).filter(
				(style): style is PluginTextStyle => "choices" in style,
			),
		),
		sizes: plugins.find((plugin) => plugin.sizes)?.sizes,
		looks(type) {
			const page = [...getLooks(type), ...getLooks("*")];
			const mine = ofPlugins(type);
			return page.length ? [...page, ...mine] : mine.length ? mine : NONE;
		},
		buttons: plugins.flatMap((plugin) => plugin.buttons ?? []),
		panels: new Map(
			plugins.flatMap((plugin) => Object.entries(plugin.panels ?? {})),
		),
		slash: all.flatMap(({ slash }) => slash),
		rules: plugins.flatMap((plugin) => plugin.inputRules ?? []),
		pieces: new Map(
			plugins.flatMap((plugin) =>
				(plugin.inline ?? []).map((piece) => [piece.key, piece] as const),
			),
		),
		shortcuts: plugins.flatMap((plugin) =>
			Object.entries(plugin.keys ?? {}).map(([keys, command]) =>
				typeof command === "function"
					? { keys, run: command }
					: { keys, in: plugin.keyHelp && plugin.name, ...command },
			),
		),
		keyHelp: plugins.flatMap(({ name, keyHelp }) =>
			keyHelp
				? { plugin: name, title: keyHelp.title, items: keyHelp.items ?? [] }
				: [],
		),
	};
}

/** Run the plugins' shortcut for this key, if there is one that takes it. */
export function runShortcut(
	extras: Extras,
	event: KeyboardEvent,
	editor: FolioAPI,
	mac: boolean,
) {
	if (event.isComposing || event.keyCode === 229) return false;
	for (const { keys, run } of extras.shortcuts)
		if (matchesKey(keys, event, mac) && run(editor, event) !== false)
			return true;
	return false;
}

const endings = new WeakMap<RegExp, RegExp>();

/** The expression, only where it ends with the text. */
function atEnd(match: RegExp) {
	let ending = endings.get(match);
	if (!ending) {
		ending = new RegExp(
			`(?:${match.source})$`,
			match.flags.replace(/[gmy]/g, ""),
		);
		endings.set(match, ending);
	}
	return ending;
}

/** Turn what was just typed into something else; whether a rule did. */
export function applyRules(
	rules: readonly InputRule[],
	store: EditorStore,
	block: Block,
	runs: Run[],
	caret: number,
	editor: FolioAPI,
) {
	const before = textOf(runs).slice(0, caret);
	for (const rule of rules) {
		if (rule.types && !rule.types.includes(block.type)) continue;
		const match = before.match(atEnd(rule.match));
		if (match?.index === undefined || !match[0]) continue;
		const result = rule.apply(match, block);
		if (!result) continue;
		const { text = "", type = block.type, props } = result;
		const from = match.index;
		const marks = marksAt(runs, from);
		const rest = deleteRange(runs, from, caret);
		const content = text ? insertText(rest, from, text, marks) : rest;
		const next =
			type === block.type
				? { ...block, content, props: { ...block.props, ...props } }
				: convertBlock({ ...block, content }, type, props);
		if (!next) continue;
		store.update(block.id, () => next, {
			focus: { blockId: block.id, position: from + text.length },
		});
		result.after?.(editor, block.id);
		return true;
	}
	return false;
}

/** What the first plugin that knows it makes of what is pasted. */
export function readPasted(
	extras: Extras,
	data: PastedData,
	editor: FolioAPI,
): Pasted | null {
	const tools: PasteTools = {
		editor,
		createBlock,
		parseMarkdown,
		isMarkdown: looksLikeMarkdown,
		toRuns: blocksToRuns,
		marksOf: parseStyleCss,
		pieceOf(element) {
			const found = pieceFrom(element);
			return found && { text: found.text, marks: { [found.piece.key]: true } };
		},
	};
	for (const plugin of extras.plugins) {
		const pasted = plugin.readPasted?.(data, tools);
		if (pasted) return pasted;
	}
	return null;
}

/** What is about to be pasted, as the plugins want it. */
export function transformPasted<T extends PastePayload | null>(
	extras: Extras,
	payload: T,
	editor: FolioAPI,
): T {
	if (payload?.kind !== "blocks") return payload;
	const transform = (given: Block[]) =>
		extras.plugins.reduce(
			(all, plugin) => plugin.transformPasted?.(all, editor) ?? all,
			given,
		);
	const blocks = transform(payload.blocks);
	const plain = payload.plain && transform(payload.plain);
	return blocks === payload.blocks && plain === payload.plain
		? payload
		: { ...payload, blocks, plain };
}
