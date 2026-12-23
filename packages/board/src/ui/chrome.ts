import type { Point, Rect } from "../core/geometry";
import type {
	BoardColor,
	BoardElement,
	InkElement,
	InkTool,
	LineElement,
	ShapeElement,
	StickyElement,
	TextAlign,
	TextualElement,
} from "../core/model";
import { BACKGROUNDS, isTextual, SHAPE_KINDS } from "../core/model";
import { textColorOf } from "../core/paint";
import type { PointerTool } from "../options";
import { BOARD_TOOLS } from "../options";
import { pickImages, saveFile } from "../view/files";
import type { BoardView } from "../view/view";
import { colorPanel, FILL_COLORS, INK_COLORS, STICKY_COLORS } from "./colors";
import { button, h } from "./dom";
import { icons, lineIcons, penArt, shapeIcon } from "./icons";

const DRAW_TOOLS = ["pen", "marker", "pencil", "eraser", "lasso"] as const;
const PEN_SIZES: Record<InkTool, readonly number[]> = {
	pen: [2, 4, 7, 12, 20],
	marker: [12, 18, 24, 34, 48],
	pencil: [2, 4, 7, 12, 20],
};
/** Colors next to the pens; the wheel beside them has the rest. */
const TRAY_COLORS: readonly BoardColor[] = [
	"auto",
	"#007aff",
	"#34c759",
	"#ffcc00",
	"#ff3b30",
];
const isPen = (tool: PointerTool): tool is InkTool =>
	tool === "pen" || tool === "marker" || tool === "pencil";

interface MenuItem {
	label: string;
	icon: string;
	run(): void;
	danger?: boolean;
	disabled?: boolean;
}

/** Everything that floats over the board: bars, menus and panels. */
export class Chrome {
	private readonly layer = h("div", { class: "yb-layer" });
	private readonly status = h("div", {
		class: "yb-toast",
		attrs: { role: "status" },
	});
	private undo!: HTMLButtonElement;
	private redo!: HTMLButtonElement;
	private zoom!: HTMLButtonElement;
	private dock!: HTMLElement;
	private tray!: HTMLElement;
	private bar!: HTMLElement;
	private barKey = "";
	private barSize = { w: 0, h: 0 };
	private trayKey = "";
	private popover: {
		el: HTMLElement;
		anchor: HTMLElement | Point;
		/** Where the anchor was: the bar may replace its buttons meanwhile. */
		target: Rect | null;
		inBar: boolean;
		close(): void;
	} | null = null;
	private toastTimer: ReturnType<typeof setTimeout> | undefined;
	private readonly outside = (e: Event) => {
		const { popover } = this;
		if (!popover) return;
		const target = e.target as Node;
		if (popover.el.contains(target)) return;
		// Its own button closes it with the click that follows.
		if (
			popover.anchor instanceof HTMLElement &&
			popover.anchor.contains(target)
		)
			return;
		this.closePopover();
	};

	constructor(private readonly view: BoardView) {
		view.root.append(this.layer);
		document.addEventListener("pointerdown", this.outside, true);
		// Buttons do not take the focus from the board: its keys keep working.
		this.layer.addEventListener("mousedown", (e) => {
			if ((e.target as HTMLElement).closest("input")) return;
			e.preventDefault();
			if (!view.root.contains(document.activeElement)) view.focus();
		});
		this.build();
	}

	destroy() {
		clearTimeout(this.toastTimer);
		document.removeEventListener("pointerdown", this.outside, true);
	}

	build() {
		const { view } = this;
		const m = view.messages;
		this.closePopover();
		this.barKey = this.trayKey = "";
		this.undo = button(m.undo, icons.undo, () => view.undo());
		this.redo = button(m.redo, icons.redo, () => view.redo());
		const more = button(m.more, icons.more, () => this.boardMenu(more));
		const done = view.settings.onDone
			? h(
					"button",
					{
						class: "yb-done",
						attrs: { type: "button" },
						on: {
							click: () => {
								view.endEdit();
								view.settings.onDone?.(view);
							},
						},
					},
					m.done,
				)
			: null;
		this.zoom = h("button", {
			class: "yb-zoom-value",
			label: m.zoomReset,
			attrs: { type: "button" },
			on: { click: () => view.setZoom(1) },
		});
		this.dock = h("div", {
			class: "yb-glass yb-dock",
			attrs: { role: "toolbar", "aria-label": m.tools.label },
		});
		this.tray = h("div", {
			class: "yb-glass yb-tray",
			attrs: { role: "toolbar", "aria-label": m.tools.draw },
		});
		this.bar = h("div", {
			class: "yb-glass yb-bar",
			attrs: { role: "toolbar" },
		});
		if (!view.readOnly) this.buildDock();
		this.layer.replaceChildren(
			...(view.readOnly
				? []
				: [h("div", { class: "yb-glass yb-top-left" }, this.undo, this.redo)]),
			h(
				"div",
				{ class: "yb-top-right" },
				h("div", { class: "yb-glass" }, more),
				done,
			),
			h(
				"div",
				{ class: "yb-glass yb-zoom" },
				button(m.zoomOut, icons.minus, () =>
					view.setZoom(view.getZoom() / 1.25),
				),
				this.zoom,
				button(m.zoomIn, icons.plus, () => view.setZoom(view.getZoom() * 1.25)),
			),
			...(view.readOnly ? [] : [this.dock, this.tray, this.bar]),
			this.status,
		);
		this.refresh();
	}

	private buildDock() {
		const { view } = this;
		const m = view.messages;
		const actions = {
			draw: () => view.setTool("pen"),
			sticky: (anchor: HTMLElement) => this.stickyPanel(anchor),
			shape: (anchor: HTMLElement) => this.shapePanel(anchor),
			text: () => {
				this.closePopover();
				view.addText();
			},
			image: async () => {
				this.closePopover();
				await view.addImages(await pickImages());
			},
		};
		for (const tool of view.settings.tools ?? BOARD_TOOLS) {
			if (!(tool in actions)) continue;
			const item = button(m.tools[tool], icons[tool], () =>
				actions[tool](item),
			);
			item.dataset.tool = tool;
			this.dock.append(item);
		}
		this.dock.hidden = !this.dock.childElementCount;
	}

	/* ------------------------------- updates ------------------------------ */

	/** Called with every frame that is drawn. */
	refresh() {
		const { view } = this;
		const { store } = view;
		this.undo.disabled = !store.canUndo;
		this.redo.disabled = !store.canRedo;
		const zoom = `${Math.round(view.camera.z * 100)}%`;
		if (this.zoom.textContent !== zoom) this.zoom.textContent = zoom;
		if (view.readOnly) return;
		const drawing = view.getTool() !== "select";
		view.root.dataset.mode = drawing ? "draw" : "select";
		this.dock.inert = drawing;
		this.tray.inert = !drawing;
		this.refreshTray();
		this.refreshBar();
	}

	private refreshTray() {
		const { view } = this;
		const tool = view.getTool();
		const key = JSON.stringify([tool, view.pens]);
		if (tool === "select" || key === this.trayKey) return;
		const m = view.messages;
		if (!this.trayKey) {
			const pens = DRAW_TOOLS.map((name) => {
				const item = button(
					m.tools[name],
					penArt[name],
					() => {
						if (view.getTool() !== name) {
							this.closePopover();
							view.setTool(name);
						} else if (isPen(name)) this.sizePanel(item, name);
					},
					"yb-pen",
				);
				item.dataset.tool = name;
				return item;
			});
			this.tray.replaceChildren(
				h("div", { class: "yb-pens" }, ...pens),
				h("div", { class: "yb-tray-colors" }),
				button(
					m.tools.finish,
					icons.check,
					() => {
						this.closePopover();
						view.setTool("select");
					},
					"yb-btn yb-finish",
				),
			);
		}
		this.trayKey = key;
		for (const item of this.tray.querySelectorAll<HTMLElement>(".yb-pen")) {
			const name = item.dataset.tool as PointerTool;
			item.setAttribute("aria-pressed", String(name === tool));
			if (isPen(name)) paintTip(item, view.pens[name].color);
		}
		const colors = this.tray.querySelector<HTMLElement>(".yb-tray-colors");
		if (!colors) return;
		const pen = isPen(tool) ? tool : null;
		colors.inert = !pen;
		const current = pen && view.pens[pen].color;
		const pick = (color: BoardColor) => pen && view.setPen(pen, { color });
		const wheel = h("button", {
			class: "yb-swatch yb-wheel",
			label: m.style.allColors,
			attrs: {
				type: "button",
				"aria-pressed": String(
					Boolean(current && !TRAY_COLORS.includes(current)),
				),
			},
			on: {
				click: () =>
					this.open(
						colors,
						colorPanel(m, {
							value: current ?? undefined,
							colors: INK_COLORS,
							onPick: pick,
						}),
						m.style.color,
					),
			},
		});
		colors.replaceChildren(
			...TRAY_COLORS.map((color) =>
				h("button", {
					class: `yb-swatch${color === "auto" ? " yb-auto" : ""}`,
					label: color === "auto" ? m.style.auto : color.toUpperCase(),
					style: color === "auto" ? {} : { "--yb-color": color },
					attrs: { type: "button", "aria-pressed": String(color === current) },
					on: { click: () => pick(color) },
				}),
			),
			wheel,
		);
	}

	private refreshBar() {
		const { view } = this;
		const selected = view.editing ? [] : view.store.selected;
		const hidden = !selected.length || view.busy;
		this.bar.dataset.open = String(!hidden);
		this.bar.inert = hidden;
		if (hidden) {
			if (this.popover?.inBar && !selected.length) this.closePopover();
			return;
		}
		const key = JSON.stringify([
			selected.length > 1,
			[...new Set(selected.map((el) => el.type))],
			selected
				.slice(0, 1)
				.map((el) => ({ ...el, x: 0, y: 0, points: "", src: "", text: "" })),
		]);
		if (key !== this.barKey) {
			this.barKey = key;
			this.bar.replaceChildren(...this.barItems(selected));
			this.barSize = { w: this.bar.offsetWidth, h: this.bar.offsetHeight };
		}
		const anchor = view.anchorRect();
		if (!anchor) return;
		const { w, h: height } = this.barSize;
		// Clear of the connection points and the handle that rotates.
		const above = anchor.y - height - 34;
		const below = anchor.y + anchor.h + 40;
		const y =
			above >= 60 ? above : below + height < view.height - 84 ? below : 60;
		const x = anchor.x + anchor.w / 2 - w / 2;
		const left = Math.min(Math.max(8, x), Math.max(8, view.width - w - 8));
		const place = `${Math.round(left)}px ${Math.round(y)}px`;
		// Chrome has it since 104; phones may carry an older WebView.
		if ("translate" in this.bar.style) this.bar.style.translate = place;
		else
			(this.bar as HTMLElement).style.transform =
				`translate(${place.replace(" ", ", ")})`;
	}

	/* --------------------------- selection bar ---------------------------- */

	private barItems(selected: readonly BoardElement[]): HTMLElement[] {
		const { view } = this;
		const m = view.messages;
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
				this.open(
					item,
					colorPanel(m, {
						value,
						colors,
						none: options.none,
						onPick: (color) => view.restyle((el) => apply(el, color)),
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
			const item = button(label, icon, () => this.open(item, panel(), label));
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
				this.open(item, this.strokePanel(shape), m.style.stroke),
			);
			items.push(item);
		}
		if (line || ink) {
			const { color } = (line ?? ink) as LineElement | InkElement;
			colorItem(m.style.color, color, INK_COLORS, (el, next) =>
				el.type === "line" || el.type === "ink" ? { ...el, color: next } : el,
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
				view.duplicateSelected(),
			),
			button(m.actions.remove, icons.trash, () => view.removeSelected()),
		);
		const more = button(m.more, icons.dots, () =>
			this.openMenu(more, this.selectionMenu()),
		);
		items.push(more);
		return items;
	}

	/* ------------------------------- panels ------------------------------- */

	private segments<T extends string>(
		label: string,
		value: T | undefined,
		options: readonly { value: T; label: string; icon?: string }[],
		onPick: (value: T) => void,
	) {
		const group = h("div", {
			class: "yb-segments",
			attrs: { role: "group", "aria-label": label },
		});
		for (const option of options) {
			const item = button(
				option.label,
				option.icon ?? "",
				() => {
					for (const other of group.children)
						other.setAttribute("aria-pressed", String(other === item));
					onPick(option.value);
				},
				"yb-segment",
			);
			if (!option.icon) item.textContent = option.label;
			item.setAttribute("aria-pressed", String(option.value === value));
			group.append(item);
		}
		return group;
	}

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
		const { view } = this;
		const m = view.messages;
		const change = (patch: Partial<ShapeElement>) =>
			view.restyle((el) => (el.type === "shape" ? { ...el, ...patch } : el));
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
		const m = this.view.messages;
		return this.segments(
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
		const { view } = this;
		const m = view.messages;
		const change = (patch: Partial<LineElement>) =>
			view.restyle((el) => (el.type === "line" ? { ...el, ...patch } : el));
		return h(
			"div",
			{ class: "yb-panel" },
			this.slider(m.style.width, line.strokeWidth, [0.5, 16], (strokeWidth) =>
				change({ strokeWidth }),
			),
			this.dashes(line.dash, (dash) => change({ dash })),
			this.segments(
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
		const { view } = this;
		const max = ink.tool === "marker" ? 60 : 30;
		return h(
			"div",
			{ class: "yb-panel" },
			this.slider(
				view.messages.style.width,
				Math.round((ink.size * ink.w * 2) / ink.nw) / 2,
				[1, max],
				(width) =>
					view.restyle((el) =>
						el.type === "ink" ? { ...el, size: (width * el.nw) / el.w } : el,
					),
			),
		);
	}

	private textPanel(first: TextualElement) {
		const { view } = this;
		const m = view.messages;
		const change = (patch: (el: TextualElement) => Partial<TextualElement>) =>
			view.restyle((el) =>
				isTextual(el) ? ({ ...el, ...patch(el) } as BoardElement) : el,
			);
		const size = h("output", {}, String(Math.round(first.fontSize)));
		const grow = (by: number) => {
			change((el) => ({
				fontSize: Math.min(400, Math.max(6, Math.round(el.fontSize * by))),
			}));
			const now = view.store.selected.find(isTextual);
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
			this.segments<TextAlign>(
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

	private sizePanel(anchor: HTMLElement, tool: InkTool) {
		const { view } = this;
		const m = view.messages;
		const row = h("div", { class: "yb-sizes" });
		for (const size of PEN_SIZES[tool]) {
			const item = button(
				`${m.style.width} ${size}`,
				"",
				() => {
					view.setPen(tool, { size });
					this.closePopover();
				},
				"yb-size",
			);
			const shown = tool === "marker" ? size * 0.5 : Math.max(2, size);
			item.append(h("span", { style: { "--yb-size": `${shown}px` } }));
			item.setAttribute("aria-pressed", String(view.pens[tool].size === size));
			row.append(item);
		}
		this.open(anchor, row, m.style.width);
	}

	private stickyPanel(anchor: HTMLElement) {
		const { view } = this;
		const m = view.messages;
		this.open(
			anchor,
			h(
				"div",
				{ class: "yb-notes" },
				...STICKY_COLORS.map((color) =>
					h("button", {
						class: "yb-note",
						label: `${m.tools.sticky} ${color.toUpperCase()}`,
						style: { "--yb-color": color },
						attrs: { type: "button" },
						on: {
							click: () => {
								this.closePopover();
								view.addSticky(color);
							},
						},
					}),
				),
			),
			m.tools.sticky,
		);
	}

	private shapePanel(anchor: HTMLElement) {
		const { view } = this;
		const m = view.messages;
		const item = (label: string, icon: string, run: () => void) =>
			button(
				label,
				icon,
				() => {
					this.closePopover();
					run();
				},
				"yb-shape",
			);
		this.open(
			anchor,
			h(
				"div",
				{ class: "yb-shapes" },
				...SHAPE_KINDS.map((kind) =>
					item(m.shapes[kind], shapeIcon(kind), () => view.addShape(kind)),
				),
				item(m.shapes.line, lineIcons.line, () =>
					view.addLine("straight", false),
				),
				item(m.shapes.lineArrow, lineIcons.lineArrow, () =>
					view.addLine("straight", true),
				),
				item(m.shapes.connector, lineIcons.connector, () =>
					view.addLine("curved", true),
				),
			),
			m.tools.shape,
		);
	}

	/* -------------------------------- menus ------------------------------- */

	private selectionMenu(): MenuItem[][] {
		const { view } = this;
		const { actions } = view.messages;
		const { selected } = view.store;
		const first = selected[0];
		return [
			selected.length === 1 && isTextual(first)
				? [
						{
							label: actions.edit,
							icon: icons.edit,
							run: () => view.edit(first.id),
						},
					]
				: [],
			[
				{
					label: actions.copy,
					icon: icons.copy,
					run: () => view.copySelected(),
				},
				{ label: actions.cut, icon: icons.cut, run: () => view.cutSelected() },
				{
					label: actions.duplicate,
					icon: icons.copy,
					run: () => view.duplicateSelected(),
				},
			],
			[
				{
					label: actions.front,
					icon: icons.front,
					run: () => view.order("front"),
				},
				{
					label: actions.forward,
					icon: icons.forward,
					run: () => view.order("forward"),
				},
				{
					label: actions.backward,
					icon: icons.backward,
					run: () => view.order("backward"),
				},
				{
					label: actions.back,
					icon: icons.back,
					run: () => view.order("back"),
				},
			],
			[
				{
					label: actions.remove,
					icon: icons.trashSmall,
					danger: true,
					run: () => view.removeSelected(),
				},
			],
		];
	}

	contextMenu(at: Point) {
		const { view } = this;
		const { actions, zoomFit } = view.messages;
		this.openMenu(
			at,
			view.store.selection.size
				? this.selectionMenu()
				: [
						[
							{
								label: actions.paste,
								icon: icons.paste,
								disabled: !view.canPaste,
								run: () => view.pasteCopied(undefined, view.toBoard(at)),
							},
							{
								label: actions.selectAll,
								icon: icons.selectAll,
								disabled: view.isEmpty(),
								run: () => view.selectAll(),
							},
							{ label: zoomFit, icon: icons.fit, run: () => view.zoomToFit() },
						],
					],
		);
	}

	private boardMenu(anchor: HTMLElement) {
		const { view } = this;
		const m = view.messages;
		const empty = view.isEmpty();
		const file = (type: string, make: () => Promise<Blob>) => async () => {
			try {
				const blob = await make();
				const name = `${m.board}.${type}`;
				const own = view.settings.saveFile;
				if (own) await own(new File([blob], name, { type: blob.type }));
				else saveFile(blob, name);
			} catch (error) {
				view.fail(m.exportFailed, error);
			}
		};
		const groups: MenuItem[][] = [
			[
				{ label: m.zoomFit, icon: icons.fit, run: () => view.zoomToFit() },
				...(view.readOnly
					? []
					: [
							{
								label: m.actions.selectAll,
								icon: icons.selectAll,
								disabled: empty,
								run: () => view.selectAll(),
							},
						]),
			],
			[
				{
					label: m.actions.exportPng,
					icon: icons.export,
					disabled: empty,
					run: file("png", () => view.toPng()),
				},
				{
					label: m.actions.exportSvg,
					icon: icons.export,
					disabled: empty,
					run: file(
						"svg",
						async () => new Blob([view.toSvg()], { type: "image/svg+xml" }),
					),
				},
			],
		];
		if (view.readOnly) return this.openMenu(anchor, groups);
		groups.push([
			{
				label: m.actions.clear,
				icon: icons.trashSmall,
				danger: true,
				disabled: empty,
				// Undo brings it back, so there is no question first.
				run: () => {
					view.endEdit();
					view.store.commit([]);
				},
			},
		]);
		const background = this.segments(
			m.background.label,
			view.store.background,
			BACKGROUNDS.map((value) => ({ value, label: m.background[value] })),
			(value) => {
				view.endEdit();
				view.store.setBackground(value);
			},
		);
		this.openMenu(
			anchor,
			groups,
			h("div", { class: "yb-menu-extra" }, background),
		);
	}

	private openMenu(
		anchor: HTMLElement | Point,
		groups: readonly (readonly MenuItem[])[],
		extra?: HTMLElement,
	) {
		const menu = h("div", { class: "yb-menu", attrs: { role: "menu" } });
		if (extra) menu.append(extra);
		for (const group of groups) {
			if (!group.length) continue;
			if (menu.childElementCount) menu.append(h("hr"));
			for (const item of group)
				menu.append(
					h(
						"button",
						{
							class: `yb-item${item.danger ? " yb-danger" : ""}`,
							attrs: {
								type: "button",
								role: "menuitem",
								disabled: item.disabled,
							},
							on: {
								click: () => {
									this.closePopover();
									item.run();
								},
							},
						},
						h("span", {}, item.label),
						h("span", { class: "yb-item-icon", html: item.icon }),
					),
				);
		}
		menu.addEventListener("keydown", (event) => {
			const step = { ArrowDown: 1, ArrowUp: -1 }[event.key];
			if (!step) return;
			event.preventDefault();
			event.stopPropagation();
			const items = [
				...menu.querySelectorAll<HTMLElement>("[role=menuitem]:not(:disabled)"),
			];
			const now = items.indexOf(document.activeElement as HTMLElement);
			items[(now + step + items.length) % items.length]?.focus();
		});
		this.open(anchor, menu, this.view.messages.more);
	}

	/* ------------------------------- popover ------------------------------ */

	private open(
		anchor: HTMLElement | Point,
		content: HTMLElement,
		label: string,
	) {
		const again = this.popover?.anchor === anchor;
		this.closePopover();
		if (again) return;
		const el = h(
			"div",
			{
				class: "yb-glass yb-popover",
				attrs: { role: "group", "aria-label": label },
			},
			content,
		);
		this.layer.append(el);
		const expanded = anchor instanceof HTMLElement ? anchor : null;
		expanded?.setAttribute("aria-expanded", "true");
		this.popover = {
			el,
			anchor,
			target: null,
			inBar: expanded !== null && this.bar.contains(expanded),
			close: () => {
				expanded?.removeAttribute("aria-expanded");
				const inside = el.contains(document.activeElement);
				el.inert = true;
				el.dataset.closing = "";
				if (inside) this.view.focus();
				const remove = () => el.remove();
				el.addEventListener("transitionend", remove, { once: true });
				setTimeout(remove, 260);
			},
		};
		el.addEventListener("yb-resize", () => this.placePopover());
		this.placePopover();
	}

	private placePopover() {
		const { popover, view } = this;
		if (!popover) return;
		const { el, anchor } = popover;
		const root = view.root.getBoundingClientRect();
		if (!(anchor instanceof HTMLElement))
			popover.target = { ...anchor, w: 0, h: 0 };
		else if (anchor.isConnected || !popover.target) {
			const r = anchor.getBoundingClientRect();
			popover.target = {
				x: r.left - root.left,
				y: r.top - root.top,
				w: r.width,
				h: r.height,
			};
		}
		const { target } = popover;
		const w = el.offsetWidth;
		const height = el.offsetHeight;
		const gap = target.h ? 12 : 4;
		const up = target.y - gap;
		const down = view.height - target.y - target.h - gap;
		// At a point it opens downwards like a menu, from the bars to the free side.
		const below = target.h ? down >= up : down >= height + 8 || down >= up;
		const y = below ? target.y + target.h + gap : up - height;
		const x = target.h ? target.x + target.w / 2 - w / 2 : target.x;
		const left = Math.max(8, Math.min(x, view.width - w - 8));
		const top = Math.max(8, Math.min(y, view.height - height - 8));
		el.style.left = `${left}px`;
		el.style.top = `${top}px`;
		el.style.transformOrigin = `${target.x + target.w / 2 - left}px ${below ? 0 : height}px`;
	}

	closePopover(): boolean {
		const { popover } = this;
		if (!popover) return false;
		this.popover = null;
		popover.close();
		return true;
	}

	toast(message: string) {
		this.status.textContent = message;
		this.status.dataset.open = "true";
		clearTimeout(this.toastTimer);
		this.toastTimer = setTimeout(() => {
			this.status.dataset.open = "false";
		}, 3500);
	}
}

function paintTip(item: HTMLElement, color: BoardColor) {
	if (color === "auto") item.style.removeProperty("--yb-tip");
	else item.style.setProperty("--yb-tip", color);
}
