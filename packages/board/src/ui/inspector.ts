import { inked } from "../core/edit";
import type {
	BoardColor,
	BoardElement,
	InkElement,
	LineElement,
	ShapeElement,
	StickyElement,
	TextAlign,
	TextualElement,
} from "../core/model";
import { isTextual, SHAPE_KINDS, type ShapeKind } from "../core/model";
import { textColorOf } from "../core/paint";
import type { Messages } from "../locale";
import type { Scene } from "../view/scene";
import { colorPanel, FILL_COLORS, INK_COLORS, STICKY_COLORS } from "./colors";
import { button, h } from "./dom";
import { icons, lineIcons, shapeIcon } from "./icons";
import { type MenuItem, openMenu, segments } from "./menu";
import type { Popovers } from "./popover";

/** What can be set of what is selected: the buttons over it, and their panels. */
export class Inspector {
	constructor(
		private readonly scene: Scene,
		private readonly popovers: Popovers,
	) {}

	/** Another one: the buttons are others, or show something else. */
	static key(selected: readonly BoardElement[]) {
		return JSON.stringify([
			selected.length > 1,
			[...new Set(selected.map((el) => el.type))],
			selected
				.slice(0, 1)
				.map((el) => ({ ...el, x: 0, y: 0, points: "", src: "", text: "" })),
		]);
	}

	items(selected: readonly BoardElement[]): HTMLElement[] {
		const { scene } = this;
		const m = scene.messages;
		const items: HTMLElement[] = [];
		const all = <T extends BoardElement>(type: T["type"]) =>
			selected.every((el) => el.type === type) ? (selected[0] as T) : null;

		const well = (label: string, color: BoardColor, ring = false) => {
			const item = button(label, "", () => {}, "yb-btn yb-well");
			const dot = h("span", {
				class: `yb-dot${ring ? " yb-ring" : ""}${color === "none" ? " yb-none" : ""}`,
			});
			if (color.startsWith("#")) dot.style.setProperty("--yb-color", color);
			item.append(dot);
			return item;
		};
		const colorItem = (
			label: string,
			value: BoardColor,
			colors: readonly BoardColor[],
			apply: (el: BoardElement, color: BoardColor) => BoardElement,
			options: { none?: boolean; ring?: boolean } = {},
		) => {
			const item = well(label, value, options.ring);
			item.addEventListener("click", () =>
				this.popovers.open(
					item,
					colorPanel(m, {
						value,
						colors,
						none: options.none,
						onPick: (color) => scene.restyle((el) => apply(el, color)),
					}),
					label,
				),
			);
			items.push(item);
		};
		const panelItem = (
			label: string,
			icon: string,
			panel: () => HTMLElement,
		) => {
			const item = button(label, icon, () =>
				this.popovers.open(item, panel(), label),
			);
			items.push(item);
		};

		const sticky = all<StickyElement>("sticky");
		const shape = all<ShapeElement>("shape");
		const line = all<LineElement>("line");
		const ink = all<InkElement>("ink");
		if (sticky)
			colorItem(m.style.color, sticky.fill, STICKY_COLORS, (el, fill) =>
				el.type === "sticky" ? { ...el, fill } : el,
			);
		if (shape) {
			colorItem(
				m.style.fill,
				shape.fill,
				FILL_COLORS,
				(el, fill) => (el.type === "shape" ? { ...el, fill } : el),
				{ none: true },
			);
			const item = well(m.style.stroke, shape.stroke, true);
			item.addEventListener("click", () =>
				this.popovers.open(item, this.strokePanel(shape), m.style.stroke),
			);
			items.push(item);
		}
		if (line || ink) {
			const { color } = (line ?? ink) as LineElement | InkElement;
			colorItem(m.style.color, color, INK_COLORS, (el, next) =>
				el.type === "ink"
					? inked(el, next)
					: el.type === "line"
						? { ...el, color: next }
						: el,
			);
		}
		if (line) panelItem(m.style.line, icons.stroke, () => this.linePanel(line));
		if (ink) panelItem(m.style.width, icons.stroke, () => this.inkPanel(ink));
		if (selected.every(isTextual))
			panelItem(m.style.text, icons.type, () =>
				this.textPanel(selected[0] as TextualElement),
			);
		if (items.length) items.push(h("span", { class: "yb-sep" }));
		items.push(
			button(m.actions.duplicate, icons.duplicate, () =>
				scene.duplicateSelected(),
			),
			button(m.actions.remove, icons.trash, () => scene.removeSelected()),
		);
		const more = button(m.more, icons.dots, () =>
			openMenu(this.popovers, more, m.more, this.menu()),
		);
		items.push(more);
		return items;
	}

	/* ------------------------------- panels ------------------------------- */

	private toggle(
		label: string,
		icon: string,
		on: boolean,
		run: (on: boolean) => void,
	) {
		const item = button(
			label,
			icon,
			() => {
				const next = item.getAttribute("aria-pressed") !== "true";
				item.setAttribute("aria-pressed", String(next));
				run(next);
			},
			"yb-toggle",
		);
		item.setAttribute("aria-pressed", String(on));
		return item;
	}

	private slider(
		label: string,
		value: number,
		[min, max]: readonly [number, number],
		run: (value: number) => void,
	) {
		const share = (v: number) => `${((v - min) / (max - min)) * 100}%`;
		const input = h("input", {
			class: "yb-slider",
			label,
			attrs: { type: "range", min: String(min), max: String(max), step: "0.5" },
			on: {
				input: () => input.style.setProperty("--yb-share", share(+input.value)),
				change: () => run(+input.value),
			},
		});
		input.value = String(value);
		input.style.setProperty("--yb-share", share(+input.value));
		return h("label", { class: "yb-row" }, h("span", {}, label), input);
	}

	private strokePanel(shape: ShapeElement) {
		const { scene } = this;
		const m = scene.messages;
		const change = (patch: Partial<ShapeElement>) =>
			scene.restyle((el) => (el.type === "shape" ? { ...el, ...patch } : el));
		return h(
			"div",
			{ class: "yb-panel" },
			colorPanel(m, {
				value: shape.stroke,
				colors: INK_COLORS,
				none: true,
				onPick: (stroke) => change({ stroke }),
			}),
			this.slider(m.style.width, shape.strokeWidth, [0.5, 16], (strokeWidth) =>
				change({ strokeWidth }),
			),
			this.dashes(shape.dash, (dash) => change({ dash })),
		);
	}
	private dashes(dash: boolean | undefined, run: (dash: boolean) => void) {
		const m = this.scene.messages;
		return segments(
			m.style.line,
			dash ? "dashed" : "solid",
			[
				{ value: "solid", label: m.style.solid, icon: icons.solid },
				{ value: "dashed", label: m.style.dashed, icon: icons.dashed },
			],
			(value) => run(value === "dashed"),
		);
	}

	private linePanel(line: LineElement) {
		const { scene } = this;
		const m = scene.messages;
		const change = (patch: Partial<LineElement>) =>
			scene.restyle((el) => (el.type === "line" ? { ...el, ...patch } : el));
		return h(
			"div",
			{ class: "yb-panel" },
			this.slider(m.style.width, line.strokeWidth, [0.5, 16], (strokeWidth) =>
				change({ strokeWidth }),
			),
			this.dashes(line.dash, (dash) => change({ dash })),
			segments(
				m.style.line,
				line.route,
				[
					{ value: "straight", label: m.style.straight, icon: icons.straight },
					{ value: "curved", label: m.style.curved, icon: icons.curved },
				],
				(route) => change({ route }),
			),
			h(
				"div",
				{ class: "yb-pair" },
				this.toggle(
					m.style.arrowStart,
					icons.arrowStart,
					Boolean(line.arrowStart),
					(arrowStart) => change({ arrowStart }),
				),
				this.toggle(
					m.style.arrowEnd,
					icons.arrowEnd,
					Boolean(line.arrowEnd),
					(arrowEnd) => change({ arrowEnd }),
				),
			),
		);
	}

	private inkPanel(ink: InkElement) {
		const { scene } = this;
		const max = ink.tool === "marker" ? 60 : 30;
		return h(
			"div",
			{ class: "yb-panel" },
			this.slider(
				scene.messages.style.width,
				Math.round((ink.size * ink.w * 2) / ink.nw) / 2,
				[1, max],
				(width) =>
					scene.restyle((el) =>
						el.type === "ink" ? { ...el, size: (width * el.nw) / el.w } : el,
					),
			),
		);
	}

	private textPanel(first: TextualElement) {
		const { scene } = this;
		const m = scene.messages;
		const change = (patch: (el: TextualElement) => Partial<TextualElement>) =>
			scene.restyle((el) =>
				isTextual(el) ? ({ ...el, ...patch(el) } as BoardElement) : el,
			);
		const size = h("output", {}, String(Math.round(first.fontSize)));
		const grow = (by: number) => {
			change((el) => ({
				fontSize: Math.min(400, Math.max(6, Math.round(el.fontSize * by))),
			}));
			const now = scene.store.selected.find(isTextual);
			if (now) size.textContent = String(Math.round(now.fontSize));
		};
		const align = first.align ?? (first.type === "shape" ? "center" : "left");
		return h(
			"div",
			{ class: "yb-panel" },
			h(
				"div",
				{ class: "yb-pair" },
				h(
					"div",
					{
						class: "yb-stepper",
						attrs: { role: "group", "aria-label": m.style.size },
					},
					button(m.style.smaller, icons.minus, () => grow(1 / 1.18)),
					size,
					button(m.style.larger, icons.plus, () => grow(1.18)),
				),
				this.toggle(m.style.bold, icons.bold, Boolean(first.bold), (bold) =>
					change(() => ({ bold })),
				),
			),
			segments<TextAlign>(
				m.style.text,
				align,
				[
					{ value: "left", label: m.style.alignLeft, icon: icons.alignLeft },
					{
						value: "center",
						label: m.style.alignCenter,
						icon: icons.alignCenter,
					},
					{ value: "right", label: m.style.alignRight, icon: icons.alignRight },
				],
				(value) => change(() => ({ align: value })),
			),
			colorPanel(m, {
				value: textColorOf(first),
				colors: INK_COLORS,
				onPick: (textColor) => change(() => ({ textColor })),
			}),
		);
	}

	/** What the button with the dots has, and a press with the other button. */
	menu(): MenuItem[][] {
		const { scene } = this;
		const { actions } = scene.messages;
		const { selected } = scene.store;
		const first = selected[0];
		return [
			selected.length === 1 && isTextual(first)
				? [
						{
							label: actions.edit,
							icon: icons.edit,
							run: () => scene.edit(first.id),
						},
					]
				: [],
			[
				{
					label: actions.copy,
					icon: icons.copy,
					run: () => scene.copySelected(),
				},
				{ label: actions.cut, icon: icons.cut, run: () => scene.cutSelected() },
				{
					label: actions.duplicate,
					icon: icons.copy,
					run: () => scene.duplicateSelected(),
				},
			],
			[
				{
					label: actions.front,
					icon: icons.front,
					run: () => scene.order("front"),
				},
				{
					label: actions.forward,
					icon: icons.forward,
					run: () => scene.order("forward"),
				},
				{
					label: actions.backward,
					icon: icons.backward,
					run: () => scene.order("backward"),
				},
				{
					label: actions.back,
					icon: icons.back,
					run: () => scene.order("back"),
				},
			],
			[
				{
					label: actions.remove,
					icon: icons.trashSmall,
					danger: true,
					run: () => scene.removeSelected(),
				},
			],
		];
	}
}

/** Notes to choose from, by their color. */
export const noteChoices = (m: Messages, pick: (color: BoardColor) => void) =>
	h(
		"div",
		{ class: "yb-notes" },
		...STICKY_COLORS.map((color) =>
			h("button", {
				class: "yb-note",
				label: `${m.tools.sticky} ${color.toUpperCase()}`,
				style: { "--yb-color": color },
				attrs: { type: "button" },
				on: { click: () => pick(color) },
			}),
		),
	);

/** Shapes and lines to choose from. */
export function shapeChoices(
	m: Messages,
	pick: {
		shape(kind: ShapeKind): void;
		line(route: LineElement["route"], arrowEnd: boolean): void;
	},
) {
	const item = (label: string, icon: string, run: () => void) =>
		button(label, icon, run, "yb-shape");
	return h(
		"div",
		{ class: "yb-shapes" },
		...SHAPE_KINDS.map((kind) =>
			item(m.shapes[kind], shapeIcon(kind), () => pick.shape(kind)),
		),
		item(m.shapes.line, lineIcons.line, () => pick.line("straight", false)),
		item(m.shapes.lineArrow, lineIcons.lineArrow, () =>
			pick.line("straight", true),
		),
		item(m.shapes.connector, lineIcons.connector, () =>
			pick.line("curved", true),
		),
	);
}
