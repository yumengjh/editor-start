import type {
	BoardData,
	BoardElement,
	InkElement,
	Side,
} from "../../packages/board/src/core/model";
import { packPoints } from "../../packages/board/src/core/points";
import type { Locale } from "../i18n/routing";

/** A stroke along a function, as if drawn by hand. */
function stroke(
	id: string,
	tool: InkElement["tool"],
	color: string,
	size: number,
	box: { x: number; y: number; w: number; h: number },
	path: (t: number) => [number, number],
	steps = 60,
): InkElement {
	const unit = 8;
	const points = Array.from({ length: steps + 1 }, (_, i) => {
		const t = i / steps;
		const [x, y] = path(t);
		return {
			x: x * box.w * unit,
			y: y * box.h * unit,
			p: 0.5 + 0.2 * Math.sin(t * Math.PI),
		};
	});
	return {
		id,
		type: "ink",
		tool,
		color,
		...box,
		size: size * unit,
		nw: box.w * unit,
		nh: box.h * unit,
		points: packPoints(points),
	};
}

const TEXT = {
	zh: {
		title: "周末去哪儿？",
		hint: "双击空白处写字，双指或滚轮移动，捏合缩放",
		pick: "选目的地",
		sunny: "天气好？",
		park: "爬山",
		museum: "看展",
		yes: "晴",
		no: "雨",
		notes: ["带水和防晒", "提前订票\n周一闭馆", "晚上一起吃火锅！"],
	},
	en: {
		title: "Weekend plans",
		hint: "Double-click to write, scroll to move, pinch to zoom",
		pick: "Pick a place",
		sunny: "Sunny?",
		park: "Hiking",
		museum: "Museum",
		yes: "Sun",
		no: "Rain",
		notes: [
			"Water and sunscreen",
			"Book ahead\nClosed on Mondays",
			"Hot pot after!",
		],
	},
};

export function boardSample(locale: Locale): BoardData {
	const t = TEXT[locale];
	const shape = (
		id: string,
		kind: "rounded" | "diamond" | "ellipse",
		box: [number, number, number, number],
		text: string,
		fill: string,
		color: string,
	): BoardElement => ({
		id,
		type: "shape",
		kind,
		x: box[0],
		y: box[1],
		w: box[2],
		h: box[3],
		text,
		fontSize: 18,
		bold: true,
		fill,
		stroke: color,
		strokeWidth: 2,
	});
	const link = (
		id: string,
		from: [string, Side],
		to: [string, Side],
		color: string,
	): BoardElement => ({
		id,
		type: "line",
		a: { x: 0, y: 0, to: from[0], side: from[1] },
		b: { x: 0, y: 0, to: to[0], side: to[1] },
		route: "curved",
		color,
		strokeWidth: 2.5,
		arrowEnd: true,
	});
	const label = (
		id: string,
		x: number,
		y: number,
		text: string,
		fontSize: number,
		extra: { bold?: boolean; textColor?: string } = {},
	): BoardElement => ({
		id,
		type: "text",
		x,
		y,
		w: 420,
		h: fontSize * 1.3,
		text,
		fontSize,
		...extra,
	});
	const note = (
		id: string,
		x: number,
		y: number,
		text: string,
		fill: string,
		rotation: number,
	): BoardElement => ({
		id,
		type: "sticky",
		x,
		y,
		w: 160,
		h: 160,
		text,
		fontSize: 20,
		fill,
		rotation,
	});
	return {
		version: 1,
		background: "dots",
		elements: [
			stroke(
				"s-mark",
				"marker",
				"#ffcc00",
				22,
				{ x: -6, y: 24, w: 240, h: 12 },
				(u) => [u, 0.5 + 0.3 * Math.sin(u * 5)],
			),
			label("s-title", 0, 0, t.title, 36, { bold: true }),
			label("s-hint", 2, 58, t.hint, 15, { textColor: "#8e8e93" }),
			shape(
				"s-pick",
				"rounded",
				[0, 170, 150, 76],
				t.pick,
				"#d9ebff",
				"#007aff",
			),
			shape(
				"s-sun",
				"diamond",
				[230, 138, 170, 140],
				t.sunny,
				"#fff3c2",
				"#ff9500",
			),
			shape(
				"s-park",
				"ellipse",
				[500, 96, 140, 84],
				t.park,
				"#d8f5df",
				"#34c759",
			),
			shape(
				"s-museum",
				"ellipse",
				[500, 250, 140, 84],
				t.museum,
				"#f2e1fa",
				"#af52de",
			),
			link("s-l1", ["s-pick", 1], ["s-sun", 3], "auto"),
			link("s-l2", ["s-sun", 0], ["s-park", 3], "#34c759"),
			link("s-l3", ["s-sun", 2], ["s-museum", 3], "#af52de"),
			label("s-yes", 392, 76, t.yes, 16, { textColor: "#34c759" }),
			label("s-no", 392, 312, t.no, 16, { textColor: "#af52de" }),
			note("s-n1", 706, 26, t.notes[0], "#ffe27a", -3),
			note("s-n2", 720, 220, t.notes[1], "#dccbff", 2),
			note("s-n3", 40, 320, t.notes[2], "#ffc4d6", -2),
			stroke(
				"s-circle",
				"pencil",
				"#ff3b30",
				4,
				{ x: 470, y: 72, w: 200, h: 130 },
				(u) => {
					const angle = -2 + u * 6.9;
					const r = 0.47 + 0.03 * Math.sin(u * 4);
					return [0.5 + Math.cos(angle) * r, 0.5 + Math.sin(angle) * r];
				},
			),
			stroke(
				"s-face",
				"pen",
				"#007aff",
				5,
				{ x: 260, y: 370, w: 90, h: 90 },
				(u) => {
					const angle = -1.6 + u * 6.5;
					return [0.5 + Math.cos(angle) * 0.46, 0.5 + Math.sin(angle) * 0.46];
				},
			),
			stroke(
				"s-eye1",
				"pen",
				"#007aff",
				6,
				{ x: 288, y: 396, w: 4, h: 12 },
				(u) => [0.5, u],
				6,
			),
			stroke(
				"s-eye2",
				"pen",
				"#007aff",
				6,
				{ x: 318, y: 396, w: 4, h: 12 },
				(u) => [0.5, u],
				6,
			),
			stroke(
				"s-smile",
				"pen",
				"#007aff",
				5,
				{ x: 284, y: 424, w: 44, h: 16 },
				(u) => [u, Math.sin(u * Math.PI)],
				24,
			),
		],
	};
}
