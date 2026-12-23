import type { Rect } from "./geometry";
import type { ShapeKind } from "./model";

const f = (n: number) => Math.round(n * 100) / 100;

const polygon = (points: readonly (readonly [number, number])[]) =>
	`M${points.map(([x, y]) => `${f(x)} ${f(y)}`).join("L")}Z`;

export function roundedRect(
	x: number,
	y: number,
	w: number,
	h: number,
	radius: number,
): string {
	const r = Math.min(radius, w / 2, h / 2);
	return `M${f(x + r)} ${f(y)}H${f(x + w - r)}A${f(r)} ${f(r)} 0 0 1 ${f(x + w)} ${f(y + r)}V${f(y + h - r)}A${f(r)} ${f(r)} 0 0 1 ${f(x + w - r)} ${f(y + h)}H${f(x + r)}A${f(r)} ${f(r)} 0 0 1 ${f(x)} ${f(y + h - r)}V${f(y + r)}A${f(r)} ${f(r)} 0 0 1 ${f(x + r)} ${f(y)}Z`;
}

/** Turn a path drawn in a unit square into one that fills `w` × `h`. */
function scaled(
	w: number,
	h: number,
	commands: readonly (readonly [string, ...number[]])[],
) {
	return commands
		.map(
			([name, ...values]) =>
				name + values.map((v, i) => f(v * (i % 2 ? h : w))).join(" "),
		)
		.join("");
}

/** Outline of a shape that fills a box of `w` × `h` at the origin. */
export function shapePath(kind: ShapeKind, w: number, h: number): string {
	switch (kind) {
		case "rect":
			return `M0 0H${f(w)}V${f(h)}H0Z`;
		case "rounded":
			return roundedRect(0, 0, w, h, Math.min(w, h) * 0.18);
		case "ellipse":
			return `M0 ${f(h / 2)}A${f(w / 2)} ${f(h / 2)} 0 0 1 ${f(w)} ${f(h / 2)}A${f(w / 2)} ${f(h / 2)} 0 0 1 0 ${f(h / 2)}Z`;
		case "triangle":
			return polygon([
				[w / 2, 0],
				[w, h],
				[0, h],
			]);
		case "diamond":
			return polygon([
				[w / 2, 0],
				[w, h / 2],
				[w / 2, h],
				[0, h / 2],
			]);
		case "parallelogram": {
			const skew = Math.min(w * 0.22, h * 0.5);
			return polygon([
				[skew, 0],
				[w, 0],
				[w - skew, h],
				[0, h],
			]);
		}
		case "hexagon": {
			const cut = Math.min(w * 0.25, h * 0.5);
			return polygon([
				[cut, 0],
				[w - cut, 0],
				[w, h / 2],
				[w - cut, h],
				[cut, h],
				[0, h / 2],
			]);
		}
		case "star": {
			const points: [number, number][] = [];
			for (let i = 0; i < 10; i++) {
				const angle = -Math.PI / 2 + (i * Math.PI) / 5;
				const r = i % 2 ? 0.42 : 1;
				points.push([Math.cos(angle) * r, Math.sin(angle) * r]);
			}
			const xs = points.map((p) => p[0]);
			const ys = points.map((p) => p[1]);
			const left = Math.min(...xs);
			const top = Math.min(...ys);
			const width = Math.max(...xs) - left;
			const height = Math.max(...ys) - top;
			return polygon(
				points.map(([x, y]) => [
					((x - left) / width) * w,
					((y - top) / height) * h,
				]),
			);
		}
		case "bubble": {
			const tail = h * 0.18;
			const body = h - tail;
			const r = Math.min(w, body) * 0.22;
			const x = Math.min(w * 0.22, r + w * 0.08);
			return `M${f(r)} 0H${f(w - r)}A${f(r)} ${f(r)} 0 0 1 ${f(w)} ${f(r)}V${f(body - r)}A${f(r)} ${f(r)} 0 0 1 ${f(w - r)} ${f(body)}H${f(x + tail * 1.3)}L${f(x)} ${f(h)}V${f(body)}H${f(r)}A${f(r)} ${f(r)} 0 0 1 0 ${f(body - r)}V${f(r)}A${f(r)} ${f(r)} 0 0 1 ${f(r)} 0Z`;
		}
		case "heart":
			return scaled(w, h, [
				["M", 0.5, 1],
				["C", 0.36, 0.86, 0, 0.62, 0, 0.3],
				["C", 0, 0.11, 0.13, 0, 0.27, 0],
				["C", 0.37, 0, 0.46, 0.06, 0.5, 0.17],
				["C", 0.54, 0.06, 0.63, 0, 0.73, 0],
				["C", 0.87, 0, 1, 0.11, 1, 0.3],
				["C", 1, 0.62, 0.64, 0.86, 0.5, 1],
				["Z"],
			]);
		case "cloud":
			return scaled(w, h, [
				["M", 0.24, 1],
				["C", 0.1, 1, 0, 0.88, 0, 0.72],
				["C", 0, 0.57, 0.08, 0.46, 0.2, 0.44],
				["C", 0.2, 0.18, 0.33, 0, 0.51, 0],
				["C", 0.65, 0, 0.76, 0.11, 0.8, 0.29],
				["C", 0.92, 0.31, 1, 0.46, 1, 0.64],
				["C", 1, 0.85, 0.91, 1, 0.78, 1],
				["Z"],
			]);
		case "arrow": {
			const head = Math.min(w * 0.5, h * 0.7);
			return polygon([
				[0, h * 0.25],
				[w - head, h * 0.25],
				[w - head, 0],
				[w, h / 2],
				[w - head, h],
				[w - head, h * 0.75],
				[0, h * 0.75],
			]);
		}
	}
}

/** The part of a shape that text can use, as shares of its size. */
const TEXT_AREA: Partial<
	Record<ShapeKind, readonly [number, number, number, number]>
> = {
	ellipse: [0.13, 0.13, 0.74, 0.74],
	triangle: [0.24, 0.44, 0.52, 0.52],
	diamond: [0.2, 0.2, 0.6, 0.6],
	parallelogram: [0.16, 0, 0.68, 1],
	hexagon: [0.12, 0, 0.76, 1],
	star: [0.27, 0.33, 0.46, 0.4],
	bubble: [0, 0, 1, 0.82],
	heart: [0.15, 0.14, 0.7, 0.5],
	cloud: [0.12, 0.26, 0.76, 0.62],
	arrow: [0.02, 0.25, 0.78, 0.5],
};

export function shapeTextArea(kind: ShapeKind, w: number, h: number): Rect {
	const [x, y, width, height] = TEXT_AREA[kind] ?? [0, 0, 1, 1];
	const pad = Math.min(10, w * 0.06, h * 0.06);
	return {
		x: x * w + pad,
		y: y * h + pad,
		w: Math.max(1, width * w - pad * 2),
		h: Math.max(1, height * h - pad * 2),
	};
}
