/*
 * Liquid glass for menus: it bends the page behind it at its round edge, as a
 * thick piece of glass does. A page cannot read its own pixels, so whoever
 * shows it, an app around a web view, gives a picture of it. That one is
 * enough: a menu lies still over a page that does not move meanwhile.
 *
 *   const glass = liquidGlass(() => app.pictureOfThePage());
 *   <UiProvider glass={glass}>
 *
 * Where there is no picture in time, or no WebGL 2, the menu stays as it is:
 * frosted glass, drawn by the browser.
 */

/** Where a menu lies, in CSS pixels of the window. */
export interface GlassPlace {
	x: number;
	y: number;
	width: number;
	height: number;
	radius: number;
	dark: boolean;
	/** The button it takes the place of, which must not be seen through it. */
	island?: { left: number; top: number; width: number; height: number } | null;
}

export interface LiquidGlass {
	/** It will be needed: the first drawing takes a moment longer. */
	warm(): void;
	/** A menu may open next: take a picture of the page as it is now. */
	prepare(): void;
	/** It did not: the picture is not true any more. */
	forget(): void;
	/** The menu opens: from now on that picture is its own, whatever is pressed. */
	take(): GlassPicture;
}

export interface GlassPicture {
	/** Draw what lies behind a menu, again if it grew; false where that cannot be. */
	draw(canvas: HTMLCanvasElement, place: GlassPlace): Promise<boolean>;
	/** The menu is gone. */
	end(): void;
}

const VERTEX = `#version 300 es
in vec2 a; uniform vec4 uRect; out vec2 p;
void main() { p = uRect.xy + a * uRect.zw; gl_Position = vec4(a.x, -a.y, 0., 1.); }`;

/* The values are those of prototypes/liquid-menu, which were agreed on. */
const FRAGMENT = `#version 300 es
precision highp float;
in vec2 p; out vec4 o;
uniform sampler2D uPage; uniform vec4 uRect; uniform vec2 uPageSize; uniform vec3 uTint;
uniform float uRound, uTexel, uPx, uDark, uMilk;
const float FROST = 10., BEZEL = 24., THICK = 15.;
const int TAPS = 40;
float shape(vec2 q) { q = abs(q - uRect.xy) - uRect.zw + uRound; return min(max(q.x, q.y), 0.) + length(max(q, 0.)) - uRound; }
vec3 behind(vec2 q, vec2 bend, float edge) {
	/* Taps on a spiral; the colors lie apart along the bend, as through a prism. */
	vec3 sum = vec3(0.), all = vec3(0.);
	float level = log2(max(1., FROST * uTexel * .52));
	for (int i = 0; i < TAPS; i++) {
		float k = (float(i) + .5) / float(TAPS), turn = float(i) * 2.399963;
		float hue = fract(float(i) * .381966);
		vec3 w = mix(vec3(1.), max(vec3(0.), vec3(1.) - abs(hue - vec3(.12, .5, .88)) * 2.6) * 2.1, edge * .6);
		vec2 s = q + bend * (1. + (hue - .5) * .13 * edge) + vec2(cos(turn), sin(turn)) * sqrt(k) * FROST;
		w *= 1. - k * .55;
		sum += textureLod(uPage, s / uPageSize, level).rgb * w; all += w;
	}
	return sum / all;
}
void main() {
	float d = shape(p);
	float inside = clamp(.5 - d / uPx, 0., 1.);
	if (inside <= 0.) { o = vec4(0.); return; }
	vec2 e = vec2(.6, 0.);
	vec2 n = vec2(shape(p + e.xy) - shape(p - e.xy), shape(p + e.yx) - shape(p - e.yx));
	n /= max(length(n), 1e-4);
	/* A round bevel: how steep it is says how far the light goes astray (Snell). */
	float t = clamp(-d / BEZEL, 0., 1.), x = 1. - t, x4 = x * x * x * x;
	float high = pow(max(1. - x4, 1e-4), .25);
	float steep = min(x * x * x / pow(max(1. - x4, 1e-4), .75), 7.);
	vec3 ray = refract(vec3(0., 0., -1.), normalize(vec3(n * steep, 1.)), 1. / 1.5);
	vec2 bend = ray.xy / max(-ray.z, .2) * (high * BEZEL * .55 + THICK);
	float edge = smoothstep(.75, 0., t);
	vec3 c = behind(p, bend, edge);
	c = mix(vec3(dot(c, vec3(.3, .59, .11))), c, 1.55);
	c = mix(c, uTint, uMilk * mix(1., .62, edge));
	/* Light from the upper left, and what of it leaves on the other side. */
	float lit = dot(n, normalize(vec2(-.62, -.78)));
	float side = pow(abs(lit), 2.4) * (lit > 0. ? 1. : .72);
	float rim = smoothstep(1.7, .3, -d) * (.24 + .9 * side);
	float inner = smoothstep(BEZEL * .85, 0., -d);
	c *= 1. - inner * inner * (uDark > .5 ? 0. : .085) * (1. - .5 * side);
	c += inner * inner * side * (uDark > .5 ? 0. : .05);
	c = mix(c, vec3(1.), rim * (uDark > .5 ? .12 : .95));
	o = vec4(clamp(c, 0., 1.), 1.) * inside;
}`;

const UNIFORMS = [
	"uRect",
	"uPageSize",
	"uTint",
	"uRound",
	"uTexel",
	"uPx",
	"uDark",
	"uMilk",
] as const;

/** What is left of the milk in it: .7 was agreed on, a page may want it clearer (tokens.css). */
function milk() {
	const level = getComputedStyle(document.documentElement).getPropertyValue(
		"--ui-clear-level",
	);
	return 0.9 - 0.2 * (Number.parseFloat(level) || 1);
}

function createPainter() {
	const canvas = document.createElement("canvas");
	const gl = canvas.getContext("webgl2", {
		alpha: true,
		premultipliedAlpha: true,
		antialias: false,
	});
	const program = gl?.createProgram();
	if (!gl || !program) return null;
	for (const [type, source] of [
		[gl.VERTEX_SHADER, VERTEX],
		[gl.FRAGMENT_SHADER, FRAGMENT],
	] as const) {
		const shader = gl.createShader(type);
		if (!shader) return null;
		gl.shaderSource(shader, source);
		gl.compileShader(shader);
		gl.attachShader(program, shader);
	}
	gl.linkProgram(program);
	if (!gl.getProgramParameter(program, gl.LINK_STATUS)) return null;
	// biome-ignore lint/correctness/useHookAtTopLevel: WebGL, not React
	gl.useProgram(program);
	gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
	gl.bufferData(
		gl.ARRAY_BUFFER,
		new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]),
		gl.STATIC_DRAW,
	);
	const corner = gl.getAttribLocation(program, "a");
	gl.enableVertexAttribArray(corner);
	gl.vertexAttribPointer(corner, 2, gl.FLOAT, false, 0, 0);
	gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
	for (const [name, value] of [
		[gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR],
		[gl.TEXTURE_MAG_FILTER, gl.LINEAR],
		[gl.TEXTURE_WRAP_S, gl.MIRRORED_REPEAT],
		[gl.TEXTURE_WRAP_T, gl.MIRRORED_REPEAT],
	])
		gl.texParameteri(gl.TEXTURE_2D, name, value);
	const at = Object.fromEntries(
		UNIFORMS.map((name) => [name, gl.getUniformLocation(program, name)]),
	) as Record<(typeof UNIFORMS)[number], WebGLUniformLocation | null>;

	return {
		canvas,
		lost: () => gl.isContextLost(),
		paint(page: HTMLCanvasElement, place: GlassPlace, dpr: number) {
			const { x, y, width: w, height: h } = place;
			canvas.width = Math.round(w * dpr);
			canvas.height = Math.round(h * dpr);
			gl.viewport(0, 0, canvas.width, canvas.height);
			gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, page);
			gl.generateMipmap(gl.TEXTURE_2D);
			gl.uniform4f(at.uRect, x + w / 2, y + h / 2, w / 2, h / 2);
			// As high as the picture says: a keyboard may have made the window lower.
			gl.uniform2f(
				at.uPageSize,
				window.innerWidth,
				(page.height / page.width) * window.innerWidth,
			);
			gl.uniform3fv(at.uTint, place.dark ? [0.12, 0.12, 0.135] : [1, 1, 1]);
			gl.uniform1f(at.uRound, place.radius);
			gl.uniform1f(at.uTexel, page.width / window.innerWidth);
			gl.uniform1f(at.uPx, 1 / dpr);
			gl.uniform1f(at.uDark, place.dark ? 1 : 0);
			gl.uniform1f(at.uMilk, milk());
			gl.clearColor(0, 0, 0, 0);
			gl.clear(gl.COLOR_BUFFER_BIT);
			gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
		},
	};
}

/**
 * The page without the island the menu comes from: what lies next to it,
 * mirrored. The glass is frosted, so that nobody can tell.
 */
function withoutIsland(page: ImageBitmap, island: GlassPlace["island"]) {
	const canvas = document.createElement("canvas");
	canvas.width = page.width;
	canvas.height = page.height;
	const pen = canvas.getContext("2d");
	if (!pen) return null;
	pen.drawImage(page, 0, 0);
	if (!island) return canvas;
	const scale = page.width / window.innerWidth;
	// With what is left of its shadow.
	const x = (island.left - 6) * scale;
	const y = (island.top - 3) * scale;
	const w = (island.width + 12) * scale;
	const h = (island.height + 12) * scale;
	const next = y + h / 2 < page.height / 2 ? y + h : y - h;
	pen.translate(0, 2 * y + h);
	pen.scale(1, -1);
	pen.drawImage(page, x, next, w, h, x, y, w, h);
	return canvas;
}

/**
 * `picture` gives the whole window as it looks now, in any size: half of the
 * screen's pixels are plenty, as the glass is frosted. Null where it cannot.
 */
export function liquidGlass(picture: () => Promise<Blob | null>): LiquidGlass {
	let painter: ReturnType<typeof createPainter> | undefined;
	const ready = () => {
		if (painter === undefined || painter?.lost()) painter = createPainter();
		return painter;
	};
	/** Closed once nobody has it any more. */
	interface Shot {
		image: Promise<ImageBitmap | null>;
		holders: number;
	}
	let latest: Shot | null = null;
	const letGo = (shot: Shot | null) => {
		if (shot && --shot.holders === 0)
			void shot.image.then((image) => image?.close());
	};
	const forget = () => {
		letGo(latest);
		latest = null;
	};
	return {
		warm() {
			if (painter) return;
			const page = document.createElement("canvas");
			page.width = page.height = 2;
			const place = { x: 0, y: 0, width: 2, height: 2, radius: 1, dark: false };
			ready()?.paint(page, place, 1);
		},
		prepare() {
			forget();
			const image = picture()
				.then((blob) => blob && createImageBitmap(blob))
				.catch(() => null);
			latest = { image, holders: 1 };
		},
		forget,
		take() {
			let shot = latest;
			if (shot) shot.holders++;
			return {
				async draw(canvas, place) {
					const image = await shot?.image;
					if (!image || !shot) return false;
					const brush = ready();
					const behind = brush && withoutIsland(image, place.island);
					if (!brush || !behind) return false;
					const dpr = Math.min(window.devicePixelRatio || 1, 3);
					brush.paint(behind, place, dpr);
					canvas.width = brush.canvas.width;
					canvas.height = brush.canvas.height;
					canvas.getContext("2d")?.drawImage(brush.canvas, 0, 0);
					return true;
				},
				end() {
					letGo(shot);
					shot = null;
				},
			};
		},
	};
}
