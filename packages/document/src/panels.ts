import {
	type Caret,
	caretIn,
	type DocEditor,
	iconButton,
	make,
	makeIcon,
	type PanelContext,
} from "./editor";
import { fontChoices, fontStack } from "./fonts";
import { icons } from "./icons";
import type { Target } from "./resolve";
import type { DocumentState } from "./state";
import {
	ADJUST,
	type Adjustable,
	ALIGNS,
	adjusted,
	alignOf,
	blockOf,
	STYLE_IDS,
	type StyleId,
	sizeName,
	styleOf,
	styleValue,
} from "./styles";

/** The styles that only a cover has. */
const COVER: string[] = ["title", "subtitle", "info"];

/** What a block can also become, besides having a style. */
const TYPES = [
	"bulleted",
	"numbered",
	"todo",
	"quote",
	"callout",
	"code",
] as const;

/** Which of its two fonts is being chosen, while one is. */
export interface AdjustView {
	font?: "zh" | "latin";
}

/** The fonts, sizes and distances of one style. The whole document follows. */
export function adjustStyle(
	state: DocumentState,
	editor: DocEditor,
	id: StyleId,
	view: AdjustView,
	onBack: () => void,
	again: () => void,
): HTMLElement[] {
	const { t } = editor;
	const { styles } = state.settings();
	const change = (rule: Record<string, unknown> | undefined) => {
		const next = { ...styles };
		if (rule && Object.keys(rule).length) next[id] = rule;
		else delete next[id];
		state.change(
			{ styles: Object.keys(next).length ? next : undefined },
			`doc:${id}`,
		);
		again();
	};
	const fonts = fontChoices(editor.locale);
	const { font } = styles?.[id] ?? {};
	if (view.font) {
		const kind = view.font;
		const leave = () => {
			view.font = undefined;
			again();
		};
		const row = (label: string, name: string | undefined, note = "") => {
			const button = make("button", "yd-font", make("span", "", label));
			if (name)
				(button.firstChild as HTMLElement).style.fontFamily = fontStack(name);
			button.setAttribute("aria-pressed", String(font?.[kind] === name));
			if (note) button.append(make("small", "", note));
			button.onclick = () => {
				const next = { ...font, [kind]: name };
				if (!name) delete next[kind];
				const { font: _, ...rule } = styles?.[id] ?? {};
				view.font = undefined;
				change(Object.keys(next).length ? { ...rule, font: next } : rule);
			};
			return button;
		};
		return [
			make(
				"div",
				"yd-head",
				iconButton(icons.back, t("doc.back"), leave),
				make("strong", "", t(`doc.fonts.${kind}`)),
			),
			make(
				"div",
				"yd-fonts",
				row(t(`doc.fonts.${kind === "zh" ? "default" : "same"}`), undefined),
				...fonts
					.filter(({ cjk }) => cjk === (kind === "zh"))
					.map(({ name, label, here }) =>
						row(label, name, here ? "" : t("doc.fonts.missing")),
					),
			),
		];
	}
	const head = make(
		"div",
		"yd-head",
		iconButton(icons.back, t("doc.back"), onBack),
		make("strong", "", t(`doc.styles.${id}`)),
	);
	const choose = (kind: "zh" | "latin") => {
		const name = font?.[kind];
		const button = make(
			"button",
			"yd-choose",
			make("small", "", t(`doc.fonts.${kind}`)),
			make(
				"span",
				"",
				name
					? (fonts.find((each) => each.name === name)?.label ?? name)
					: t(`doc.fonts.${kind === "zh" ? "default" : "same"}`),
			),
		);
		button.onclick = () => {
			view.font = kind;
			again();
		};
		return button;
	};
	const say = (key: Adjustable, value: number) =>
		(key === "size" && sizeName(value, t("doc.chinese") === "1")) ||
		t(`doc.units.${key}`, { n: Math.round(value * 100) / 100 });
	if (styles?.[id])
		head.append(
			iconButton(icons.reset, t("doc.reset"), () => change(undefined)),
		);
	const align = make(
		"div",
		"yd-types",
		...ALIGNS.map((each) => {
			const button = iconButton(icons[each], t(`doc.aligns.${each}`), () =>
				change({ ...styles?.[id], align: each }),
			);
			button.setAttribute("aria-pressed", String(alignOf(styles, id) === each));
			return button;
		}),
	);
	return [
		head,
		make("div", "yd-pair", choose("zh"), choose("latin")),
		make("div", "yd-step", make("span", "", t("doc.align")), align),
		...(Object.keys(ADJUST) as Adjustable[]).map((key) => {
			const value = styleValue(styles, id, key);
			const step = (sign: string, by: 1 | -1) => {
				const next = adjusted(value, key, by);
				const button = make("button", "", sign);
				button.setAttribute(
					"aria-label",
					`${t(`doc.${key}`)} ${t(by < 0 ? "doc.less" : "doc.more")}`,
				);
				button.disabled = next === value;
				button.onclick = () => change({ ...styles?.[id], [key]: next });
				return button;
			};
			return make(
				"div",
				"yd-step",
				make("span", "", t(`doc.${key}`)),
				step("−", -1),
				make("output", "", say(key, value)),
				step("+", 1),
			);
		}),
	];
}

/** Redraws everything on each change: there is little, and no field in it. */
function panel(draw: (ctx: PanelContext, again: () => void) => HTMLElement[]) {
	return (host: HTMLElement, first: PanelContext) => {
		let ctx = first;
		const root = make("div", "yd-panel");
		// A redraw must not leave the keyboard's user without a focus.
		const again = () => {
			const at = [...root.querySelectorAll("button")].indexOf(
				(root.getRootNode() as Document).activeElement as HTMLButtonElement,
			);
			root.replaceChildren(...draw(ctx, again));
			if (at >= 0) root.querySelectorAll("button")[at]?.focus();
		};
		again();
		host.append(root);
		return {
			update(next: PanelContext) {
				ctx = next;
				again();
			},
		};
	};
}

export function stylePanel(stateOf: (editor: DocEditor) => DocumentState) {
	return (host: HTMLElement, first: PanelContext) => {
		let adjusting: StyleId | null = null;
		const view: AdjustView = {};
		return panel(({ editor, blocks, close }, again) => {
			const { t } = editor;
			const state = stateOf(editor);
			if (adjusting)
				return adjustStyle(
					state,
					editor,
					adjusting,
					view,
					() => {
						adjusting = null;
						again();
					},
					again,
				);
			const now = new Set(blocks.map((block) => styleOf(block) ?? block.type));
			// Those of a cover only where there is one: else they are in the way.
			const covered = editor
				.getBlocks()
				.some(({ props }) => COVER.includes(props.style));
			const cells = STYLE_IDS.filter(
				(id) => covered || !COVER.includes(id),
			).map((id) => {
				const cell = make("button", "yd-style", t(`doc.styles.${id}`));
				cell.dataset.style = id;
				cell.setAttribute("aria-pressed", String(now.has(id)));
				cell.onclick = () => {
					const ids = blocks.filter((b) => b.content).map((b) => b.id);
					editor.updateBlocks(ids, blockOf(id));
					close();
				};
				return cell;
			});
			const current = blocks.map(styleOf).find(Boolean) ?? "body";
			const adjust = make(
				"button",
				"yd-style yd-adjust",
				makeIcon(icons.adjust),
				t("doc.adjust"),
			);
			adjust.setAttribute(
				"aria-label",
				`${t("doc.adjust")} ${t(`doc.styles.${current}`)}`,
			);
			adjust.onclick = () => {
				adjusting = current;
				again();
			};
			const types = TYPES.map((type) => {
				const button = iconButton(icons[type], t(`blocks.${type}`), () => {
					editor.setBlockType(type);
					close();
				});
				button.setAttribute("aria-pressed", String(now.has(type)));
				return button;
			});
			return [
				make("div", "yd-styles", ...cells, adjust),
				make("div", "yd-types", ...types),
			];
		})(host, first);
	};
}

const GROUPS = [
	["heading", "headings"],
	["figure", "figure"],
	["table", "table"],
	["code", "code"],
] as const;

export function referencePanel(
	stateOf: (editor: DocEditor) => DocumentState,
	refer: (editor: DocEditor, target: Target, caret: Caret | null) => void,
) {
	return (host: HTMLElement, first: PanelContext) => {
		// While the panel is open the caret may be gone, as in a floating one.
		const caret = caretIn(first.editor);
		return panel(({ editor, close }) => {
			const { targets } = stateOf(editor).resolved;
			if (!targets.length)
				return [make("p", "yd-note", editor.t("doc.nothing"))];
			return GROUPS.flatMap(([kind, name]) => {
				const some = targets.filter((target) => target.kind === kind);
				if (!some.length) return [];
				return [
					make("div", "yd-label", editor.t(`doc.${name}`)),
					...some.map((target) => {
						const row = make("button", "yd-row");
						if (target.text !== target.title)
							row.append(make("span", "yd-number", target.text));
						row.append(make("span", "yd-title", target.title));
						row.onclick = () => {
							close();
							refer(editor, target, caret);
						};
						return row;
					}),
				];
			});
		})(host, first);
	};
}
