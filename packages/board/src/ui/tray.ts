import type { BoardColor, InkTool } from "../core/model";
import type { Messages } from "../locale";
import type { PointerTool } from "../options";
import { colorPanel, INK_COLORS } from "./colors";
import { button, h } from "./dom";
import { icons, penArt } from "./icons";
import type { Popovers } from "./popover";

const DRAW_TOOLS = ["pen", "marker", "pencil", "eraser", "lasso"] as const;
export const PEN_SIZES: Record<InkTool, readonly number[]> = {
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
export const isPen = (tool: PointerTool): tool is InkTool =>
	tool === "pen" || tool === "marker" || tool === "pencil";

export type Pens = Record<InkTool, { color: BoardColor; size: number }>;
export const newPens = (): Pens => ({
	pen: { color: "auto", size: 4 },
	marker: { color: "#ffcc00", size: 24 },
	pencil: { color: "auto", size: 4 },
});

/** Whose pens they are: a board, or the page of a document. */
export interface TrayHost {
	readonly messages: Messages;
	readonly pens: Pens;
	getTool(): PointerTool;
	setTool(tool: PointerTool): void;
	setPen(tool: InkTool, style: { color?: BoardColor; size?: number }): void;
}

/** The pens, the eraser, the lasso and the colors. */
export class Tray {
	readonly el: HTMLElement;
	private key = "";

	constructor(
		readonly host: TrayHost,
		private readonly popovers: Popovers,
		private readonly finish: () => void,
		/** Where there is no other place for what is not drawn: a button beside it. */
		private readonly add?: (anchor: HTMLElement) => void,
	) {
		this.el = h("div", {
			class: "yb-glass yb-tray",
			attrs: { role: "toolbar", "aria-label": host.messages.tools.draw },
		});
	}

	refresh() {
		const { host } = this;
		const tool = host.getTool();
		const key = JSON.stringify([tool, host.pens]);
		if (tool === "select" || key === this.key) return;
		if (!this.key) this.fill();
		this.key = key;
		for (const item of this.el.querySelectorAll<HTMLElement>(".yb-pen")) {
			const name = item.dataset.tool as PointerTool;
			item.setAttribute("aria-pressed", String(name === tool));
			if (isPen(name)) paintTip(item, host.pens[name].color);
		}
		this.colors(isPen(tool) ? tool : null);
	}

	private fill() {
		const { host } = this;
		const m = host.messages;
		const pens = DRAW_TOOLS.map((name) => {
			const item = button(
				m.tools[name],
				penArt[name],
				() => {
					if (host.getTool() !== name) {
						this.popovers.close();
						host.setTool(name);
					} else if (isPen(name)) this.sizes(item, name);
				},
				"yb-pen",
			);
			item.dataset.tool = name;
			return item;
		});
		const { add } = this;
		const more = button(
			m.tools.add,
			icons.plus,
			() => add?.(more),
			"yb-btn yb-add",
		);
		const finish = button(
			m.tools.finish,
			icons.check,
			() => {
				this.popovers.close();
				this.finish();
			},
			"yb-btn yb-finish",
		);
		this.el.replaceChildren(
			h("div", { class: "yb-pens" }, ...pens),
			h("div", { class: "yb-tray-colors" }),
			add ? h("div", { class: "yb-tray-ends" }, more, finish) : finish,
		);
	}

	private colors(pen: InkTool | null) {
		const { host } = this;
		const m = host.messages;
		const colors = this.el.querySelector<HTMLElement>(".yb-tray-colors");
		if (!colors) return;
		colors.inert = !pen;
		const current = pen && host.pens[pen].color;
		const pick = (color: BoardColor) => pen && host.setPen(pen, { color });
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
					this.popovers.open(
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

	private sizes(anchor: HTMLElement, tool: InkTool) {
		const { host } = this;
		const m = host.messages;
		const row = h("div", { class: "yb-sizes" });
		for (const size of PEN_SIZES[tool]) {
			const item = button(
				`${m.style.width} ${size}`,
				"",
				() => {
					host.setPen(tool, { size });
					this.popovers.close();
				},
				"yb-size",
			);
			const shown = tool === "marker" ? size * 0.5 : Math.max(2, size);
			item.append(h("span", { style: { "--yb-size": `${shown}px` } }));
			item.setAttribute("aria-pressed", String(host.pens[tool].size === size));
			row.append(item);
		}
		this.popovers.open(anchor, row, m.style.width);
	}
}

function paintTip(item: HTMLElement, color: BoardColor) {
	if (color === "auto") item.style.removeProperty("--yb-tip");
	else item.style.setProperty("--yb-tip", color);
}
