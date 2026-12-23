import type { BoardColor } from "../core/model";
import type { Messages } from "../locale";
import { h } from "./dom";

/** The system colors, plus the one that follows light and dark. */
export const INK_COLORS: readonly BoardColor[] = [
	"auto",
	"#8e8e93",
	"#ff3b30",
	"#ff9500",
	"#ffcc00",
	"#34c759",
	"#00c7be",
	"#007aff",
	"#5856d6",
	"#af52de",
	"#ff2d55",
	"#a2845e",
];
export const FILL_COLORS: readonly BoardColor[] = [
	"#ffffff",
	"#e5e5ea",
	"#ffd9d6",
	"#ffe6c7",
	"#fff3c2",
	"#d8f5df",
	"#d9ebff",
	"#e3e2fb",
	"#f2e1fa",
	"#007aff",
	"#34c759",
	"#1c1c1e",
];
export const STICKY_COLORS: readonly BoardColor[] = [
	"#ffe27a",
	"#ffd0a3",
	"#ffc4d6",
	"#dccbff",
	"#b9e0ff",
	"#c5eeb0",
	"#e7e7ea",
];

function hsl(hue: number, saturation: number, lightness: number): string {
	const a = saturation * Math.min(lightness, 1 - lightness);
	const channel = (n: number) => {
		const k = (n + hue / 30) % 12;
		const value = lightness - a * Math.max(-1, Math.min(k - 3, 9 - k, 1));
		return Math.round(value * 255)
			.toString(16)
			.padStart(2, "0");
	};
	return `#${channel(0)}${channel(8)}${channel(4)}`;
}

/** Twelve columns of hues from dark to light, under a row of grays. */
const GRID: readonly string[] = [
	...Array.from({ length: 12 }, (_, i) => hsl(0, 0, 1 - i / 11)),
	...[0.15, 0.22, 0.3, 0.38, 0.47, 0.58, 0.69, 0.8, 0.9].flatMap((light) =>
		[196, 218, 254, 286, 338, 6, 20, 38, 48, 57, 70, 105].map((hue) =>
			hsl(hue, light > 0.5 ? 1 : 0.92, light),
		),
	),
];

export interface ColorChoice {
	value: BoardColor | undefined;
	colors: readonly BoardColor[];
	/** Offer "no color". */
	none?: boolean;
	onPick(color: BoardColor): void;
}

/** Rows of colors, the full grid, and the browser's own color picker. */
export function colorPanel(m: Messages, choice: ColorChoice): HTMLElement {
	const root = h("div", { class: "yb-colors" });
	let { value } = choice;
	let open = false;
	const pick = (color: BoardColor) => {
		value = color;
		choice.onPick(color);
		render();
	};
	const swatch = (color: BoardColor, className = "yb-swatch") =>
		h("button", {
			class: `${className}${color === "auto" ? " yb-auto" : color === "none" ? " yb-none" : ""}`,
			label:
				color === "auto"
					? m.style.auto
					: color === "none"
						? m.style.none
						: color.toUpperCase(),
			style: color.startsWith("#") ? { "--yb-color": color } : {},
			attrs: { type: "button", "aria-pressed": String(color === value) },
			on: { click: () => pick(color) },
		});
	const render = () => {
		const custom = h("input", {
			label: m.style.custom,
			attrs: {
				type: "color",
				value: value?.startsWith("#") ? value.slice(0, 7) : "#007aff",
			},
			// `input` fires all the way through the picker, `change` once at the end.
			on: { change: (e) => pick((e.target as HTMLInputElement).value) },
		});
		root.replaceChildren(
			h(
				"div",
				{ class: "yb-swatches" },
				...(choice.none ? [swatch("none")] : []),
				...choice.colors.map((color) => swatch(color)),
				h("button", {
					class: "yb-swatch yb-wheel",
					label: m.style.allColors,
					attrs: { type: "button", "aria-expanded": String(open) },
					on: {
						click: () => {
							open = !open;
							render();
							root.dispatchEvent(new Event("yb-resize", { bubbles: true }));
						},
					},
				}),
			),
			...(open
				? [
						h(
							"div",
							{ class: "yb-grid" },
							...GRID.map((color) => swatch(color, "yb-cell")),
						),
						h("label", { class: "yb-custom" }, m.style.custom, custom),
					]
				: []),
		);
	};
	render();
	return root;
}
