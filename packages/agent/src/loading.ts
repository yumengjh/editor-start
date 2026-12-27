/**
 * What is seen while the conversation is fetched: light along the edges of the
 * panel, and a star. Then the light draws together to the field where one
 * writes, what it passes appears, and the star falls into the button. Fetched
 * by itself, next to the conversation: it is much smaller.
 */

const VERTEX = `#version 300 es
in vec2 a; out vec2 uv; void main(){ uv = a * .5 + .5; gl_Position = vec4(a, 0., 1.); }`;

const FRAGMENT = `#version 300 es
precision highp float;
in vec2 uv; out vec4 o;
uniform vec2 size, at, middle, halfs;
uniform float radius, edge, time, big, turn, seen, dark, wave, dust;

vec3 ramp(float x){
	x = fract(x) * 6.;
	vec3 a = vec3(.05,.60,1.), b = vec3(.0,.40,1.), c = vec3(.36,.30,.98), d = vec3(.72,.33,.98), e = vec3(1.,.42,.72), f = vec3(.25,.80,1.);
	float k = smoothstep(0., 1., fract(x));
	return x<1. ? mix(a,b,k) : x<2. ? mix(b,c,k) : x<3. ? mix(c,d,k) : x<4. ? mix(d,e,k) : x<5. ? mix(e,f,k) : mix(f,a,k);
}
float box(vec2 p, vec2 b, float r){ vec2 q = abs(p) - b + r; return length(max(q, 0.)) + min(max(q.x, q.y), 0.) - r; }
float star(vec2 p, float r){
	p = abs(p); float k = r * .028; r -= k;
	if (p.x > r || p.y > r) return min(length(p - vec2(r, 0.)), length(p - vec2(0., r))) - k;
	return r - length(p - vec2(r)) - k;
}
vec4 over(vec4 a, vec4 b){ return a + b * (1. - a.a); }
vec2 spin(vec2 p, float a){ float c = cos(a), s = sin(a); return mat2(c, -s, s, c) * p; }
/* Flat: one colour runs softly into the next, with nothing shining on it. */
vec4 flatStar(vec2 p, float r, float hue){ return vec4(ramp(hue + p.x / r * .12 - p.y / r * .14), 1.) * (1. - smoothstep(-.7, .7, star(p, r))); }

void main(){
	vec2 px = vec2(uv.x, 1. - uv.y) * size, p = px - at;
	vec4 r = vec4(0.);
	if (seen > 0.) {
		float g = exp(-length(p) / big * 1.25) * mix(.40, .62, dark) * (1. + .18 * sin(time * 2.4));
		r = vec4(ramp(.12 + time * .10 + .13 * sin(atan(p.y, p.x) + time * .6)) * g, g) * seen;
		for (int i = 0; i < 16; i++) {
			float f = float(i), k = fract(sin(f * 91.7) * 437.5), m = fract(sin(f * 37.1) * 913.3);
			float a = f * 2.399 + time * (.35 + k * .5), q = big * (1.25 + k * 1.15 + .12 * sin(time * 1.7 + f)) * dust;
			vec2 c = p - vec2(cos(a), sin(a) * (.55 + .4 * m)) * q;
			float z = .8 + 1.5 * m, s = exp(-dot(c, c) / (z * z)) * (.35 + .65 * pow(.5 + .5 * sin(time * 2. + f * 1.7), 2.));
			r = over(vec4(mix(ramp(k + time * .1), vec3(1.), mix(.05, .45, dark)) * s, s) * seen, r);
		}
		vec2 beside = spin(vec2(big * 1.02, -big * .98), sin(time * .7) * .14);
		r = over(flatStar(spin(p - beside, -time * .9), big * (.27 + .07 * sin(time * 2.7)), .55 + time * .10) * seen, r);
		r = over(flatStar(spin(p, turn), big * (1. + .035 * sin(time * 2.4)), .05 + time * .10) * seen, r);
	}
	/* A wave of light, when the star has come down. */
	if (wave > 0. && wave < 1.) {
		float w = exp(-pow((length(p) - wave * length(size) * .75) / (26. + wave * 70.), 2.)) * (1. - wave) * .34;
		r = over(r, vec4(ramp(length(p) * .002 + .2) * w, w));
	}
	if (edge > 0.) {
		vec2 q = px - middle;
		float d = -box(q, halfs, radius), way = atan(q.y / halfs.y, q.x / halfs.x) / 6.2832;
		float live = .5 + .5 * sin(way * 12.566 + time * 1.9) * sin(way * 18.85 - time * 1.3);
		float soft = min(26., min(halfs.x, halfs.y) * .55) * (.65 + .7 * live);
		float line = smoothstep(-1., .4, d) * (1. - smoothstep(1.4, 3.4, d));
		float inside = step(-.5, d) * exp(-max(d, 0.) / soft) * mix(.46, .62, dark) * (.45 + .55 * live);
		float outside = (1. - step(-.5, d)) * exp(d / 9.) * .32;
		float a = clamp(line * .95 + inside + outside, 0., 1.) * edge;
		r = over(vec4(mix(ramp(way + time * .13 + d * .002), vec3(1.), line * .25) * a, a), r);
	}
	o = r;
}`;

const NAMES = [
	"size",
	"at",
	"middle",
	"halfs",
	"radius",
	"edge",
	"time",
	"big",
	"turn",
	"seen",
	"dark",
	"wave",
	"dust",
] as const;
type Values = Record<(typeof NAMES)[number], number | [number, number]>;

/** Throws where the browser cannot do it. */
function drawingOn(canvas: HTMLCanvasElement) {
	const gl = canvas.getContext("webgl2", { antialias: false });
	const program = gl?.createProgram();
	if (!gl || !program) throw new Error("There is no WebGL 2");
	for (const [type, text] of [
		[gl.VERTEX_SHADER, VERTEX],
		[gl.FRAGMENT_SHADER, FRAGMENT],
	] as const) {
		const shader = gl.createShader(type);
		if (!shader) throw new Error("WebGL is lost");
		gl.shaderSource(shader, text);
		gl.compileShader(shader);
		if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS))
			throw new Error(gl.getShaderInfoLog(shader) ?? "WebGL");
		gl.attachShader(program, shader);
	}
	gl.bindAttribLocation(program, 0, "a");
	gl.linkProgram(program);
	gl.useProgram(program);
	gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
	const corners = new Float32Array([-1, -1, 3, -1, -1, 3]);
	gl.bufferData(gl.ARRAY_BUFFER, corners, gl.STATIC_DRAW);
	gl.enableVertexAttribArray(0);
	gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
	const places = NAMES.map((name) => gl.getUniformLocation(program, name));
	return {
		draw(values: Values, dense: number) {
			const [w, h] = values.size as [number, number];
			const [width, height] = [Math.round(w * dense), Math.round(h * dense)];
			if (canvas.width !== width) canvas.width = width;
			if (canvas.height !== height) canvas.height = height;
			gl.viewport(0, 0, width, height);
			for (const [i, name] of NAMES.entries()) {
				const value = values[name];
				if (typeof value === "number") gl.uniform1f(places[i], value);
				else gl.uniform2fv(places[i], value);
			}
			gl.drawArrays(gl.TRIANGLES, 0, 3);
		},
		end: () => gl.getExtension("WEBGL_lose_context")?.loseContext(),
	};
}

const clamp = (value: number) => Math.min(1, Math.max(0, value));
const mix = (a: number, b: number, share: number) => a + (b - a) * share;
const inOut = (value: number) => {
	const x = clamp(value);
	return x * x * x * (x * (x * 6 - 15) + 10);
};
const out = (value: number) => 1 - (1 - clamp(value)) ** 3;
/** A quarter every 2.6 s: it rests, then turns, with a little too much. */
function turnAt(time: number) {
	const quarters = Math.floor(time / 2.6);
	const share = clamp((time / 2.6 - quarters) * 2.2 - 0.5);
	const part = share && 1 + 2.3 * (share - 1) ** 3 + 1.3 * (share - 1) ** 2;
	return ((quarters + part) * Math.PI) / 2;
}

const BIG = 48;
/** Of the button. */
const SMALL = 9;
/** Once it is seen it comes in whole, also when the rest is there at once, s. */
const COMES = 0.6;
/** All of the end, s. */
const END = 1.7;
const FADE = 0.25;
/** It begins when the page runs again, but does not wait for ever, s. */
const SETTLE = 0.4;
/** What appears one after the other, once it is there. */
const ROWS =
	".ya-top, .ya-empty > :not(.ya-examples), .ya-examples > *, .ya-run, .ya-page:not(.ya-page-talk) > *";

interface Row {
	element: HTMLElement;
	y: number;
	seen: number;
}
interface Over {
	at: number;
	rows: Row[];
	ask: HTMLElement | null;
	/** What is in the button. */
	sign: HTMLElement | null;
	/** On the canvas. */
	field: DOMRect | null;
	button: { x: number; y: number };
}

export interface Loading {
	/** The conversation is in the panel. */
	ready(): void;
	end(): void;
}

/** `place` lies over all of the panel (`box`). Null: this browser cannot. */
export function drawLoading(
	place: HTMLElement,
	box: HTMLElement,
): Loading | null {
	const canvas = document.createElement("canvas");
	let drawing: ReturnType<typeof drawingOn>;
	try {
		drawing = drawingOn(canvas);
	} catch {
		return null;
	}
	place.prepend(canvas);
	const calm = matchMedia("(prefers-reduced-motion: reduce)").matches;
	const [r, g, b] = getComputedStyle(box).color.match(/[\d.]+/g) ?? [];
	const dark = Number(r) + Number(g) + Number(b) > 380 ? 1 : 0;
	let dense = Math.min(2, window.devicePixelRatio || 1);
	let frame = 0;
	let clock = 0;
	let last = performance.now();
	let slow = 0;
	let settling: { since: number; quick: number } | null = null;
	let over: Over | null = null;
	const main = box.querySelector<HTMLElement>(".fo-side-body") ?? box;
	const head = box.querySelector<HTMLElement>(".fo-side-header");
	const both = [main, head];
	/** What was set on an element here is taken off again. */
	const touched = new Set<HTMLElement>();
	const set = (
		element: HTMLElement | null,
		style: Partial<Record<"opacity" | "transform" | "transition", string>>,
	) => {
		if (!element) return;
		touched.add(element);
		Object.assign(element.style, style);
	};
	const clean = () => {
		for (const { style } of touched)
			style.opacity = style.transform = style.transition = "";
		touched.clear();
	};
	const end = () => {
		cancelAnimationFrame(frame);
		clean();
		drawing.end();
		place.remove();
	};

	/** Of an element, on the canvas; the panel may just slide in. */
	const on = (element: Element) => {
		const { left, top } = box.getBoundingClientRect();
		const { x, y, width, height } = element.getBoundingClientRect();
		return new DOMRect(x - left, y - top, width, height);
	};
	const begin = (): Over => {
		clean();
		const ask = main.querySelector<HTMLElement>(".ya-ask-box");
		const button = ask?.querySelector<HTMLElement>(".ya-send") ?? null;
		const { height } = box.getBoundingClientRect();
		const rows = calm
			? []
			: [...box.querySelectorAll<HTMLElement>(ROWS)]
					.map((element) => ({ element, y: on(element).y, seen: 0 }))
					.filter(({ y }) => y > -200 && y < height);
		for (const { element } of rows)
			set(element, { opacity: "0", transition: "none" });
		const sign = calm ? null : (button?.firstElementChild as HTMLElement);
		const field = ask && on(ask);
		const at = button && on(button);
		const middle = on(main);
		return {
			at: clock,
			rows,
			ask,
			sign,
			field,
			button: at
				? { x: at.x + at.width / 2, y: at.y + at.height / 2 }
				: {
						x: middle.x + middle.width / 2,
						y: middle.y + middle.height / 2,
					},
		};
	};

	const step = (now: number) => {
		const gap = Math.max(0, now - last) / 1000;
		last = now;
		clock += Math.min(0.05, gap);
		// Coarser where it is too much for the device.
		slow = gap > 0.034 ? slow + 1 : 0;
		if (slow > 12) dense = Math.min(1, dense);
		if (settling && !over) {
			settling.since += gap;
			settling.quick = gap < 0.04 ? settling.quick + 1 : 0;
			const isCalm = settling.quick > 2 || settling.since > SETTLE;
			if (isCalm && (calm || clock >= COMES)) over = begin();
		}
		if (!paint()) return end();
		frame = requestAnimationFrame(step);
	};

	/** Whether there is more to come. */
	const paint = (): boolean => {
		const { width: w, height: h } = canvas.getBoundingClientRect();
		// The panel is not shown just now.
		if (!w || !h) return !over;
		const middle = on(main);
		const [x, y] = [middle.x + middle.width / 2, middle.y + middle.height / 2];
		const corner = Number.parseFloat(getComputedStyle(box).borderTopLeftRadius);
		const came = calm ? 1 : out(clock / 0.45);
		const values: Values = {
			size: [w, h],
			at: [x, y],
			middle: [w / 2, h / 2],
			halfs: [w / 2, h / 2],
			radius: corner || 0,
			time: calm ? 0 : clock,
			big: BIG * mix(0.3, 1, came),
			turn: calm ? 0 : turnAt(clock) - (1 - came) * 1.2,
			seen: calm ? 1 : clamp(clock / 0.3),
			edge: calm ? 1 : clamp(clock / 0.5),
			dark,
			wave: 0,
			dust: 1,
		};
		if (!over) {
			drawing.draw(values, dense);
			return true;
		}
		const go = clock - over.at;
		if (calm) {
			drawing.draw(values, dense);
			place.style.opacity = String(clamp(1 - go / FADE));
			return go < FADE;
		}
		const { rows, ask, sign, field, button } = over;
		const k = inOut((go - 0.1) / 0.62);
		const down = clamp(go / 0.62);
		const top = field ? mix(0, field.top, k) : mix(0, h, k);
		if (field) {
			const [left, right] = [mix(0, field.left, k), mix(w, field.right, k)];
			const low = mix(h, field.bottom, k);
			values.middle = [(left + right) / 2, (top + low) / 2];
			values.halfs = [(right - left) / 2, (low - top) / 2];
			values.radius = mix(corner || 0, Math.min(20, field.height / 2), k);
		}
		// It pulls back a little, then falls; the light coming down takes it along.
		const fall = down * down * (2.6 * down - 1.6);
		const lowest = field ? Math.min(button.y, top + 34) : y;
		values.at = [
			mix(x, button.x, inOut(down * 1.12)),
			Math.max(mix(y, button.y, fall), lowest),
		];
		values.big = mix(BIG, field ? SMALL : BIG * 0.4, inOut(down * 1.05));
		values.turn = turnAt(over.at) + inOut(down) * Math.PI * 1.5;
		values.dust = mix(1, 0.35, down);
		values.seen = 1 - inOut((go - (field ? 0.56 : 0.3)) / 0.14);
		values.edge = go < 0.72 ? 1 : 1 - inOut((go - 0.85) / 0.75);
		values.wave = field ? clamp((go - 0.56) / 0.5) : 0;
		drawing.draw(values, dense);

		for (const row of rows) {
			row.seen = Math.max(row.seen, k >= 1 ? 1 : out((top - row.y) / 90));
			set(row.element, {
				opacity: String(row.seen),
				transform: row.seen < 1 ? `translateY(${(row.seen - 1) * 10}px)` : "",
			});
		}
		set(ask, { opacity: String(clamp((go - 0.46) / 0.24)) });
		const pop = clamp((go - 0.58) / 0.42);
		const scale = pop && 1 + 2.4 * (pop - 1) ** 3 + 1.4 * (pop - 1) ** 2;
		set(sign, {
			opacity: String(clamp((go - 0.58) / 0.12)),
			transform: `scale(${Math.max(0.3, scale)}) rotate(${(scale - 1) * 90}deg)`,
		});
		return go < END;
	};

	step(last);
	return {
		ready() {
			if (settling) return;
			if (document.hidden) return end();
			settling = { since: 0, quick: 0 };
			for (const element of both) set(element, { opacity: "0" });
		},
		end,
	};
}
