/*
 * The light on bars and islands of buttons, as on the glass of iOS 26: it goes
 * along with the mouse or the finger, over several tools. The tool under it has a
 * color of its own that glides on to the next. All else stays as it is. Pressed,
 * the bar swells a little. Under a finger the light is there at once and dies away
 * slowly when that is lifted: a tap is over before anything would be seen. And the
 * glass is like gel there: it rises, gives way to where the finger goes,
 * and bounces when it is let go.
 *
 *   const stop = lightGlass(".ui-layer .ui-glass, .fo-format-toolbar");
 *
 * While a bar is touched, a layer lies in it, behind its tools and over its
 * glass: so the light never lies on an icon, and goes wherever the bar goes. It
 * need not know whose bar it is. It has to have a backdrop-filter or another
 * stacking context. Menus have their own light (slide.ts).
 */

const TOOL = "button:not(:disabled)";
const GLIDE = "0.28s cubic-bezier(0.22, 1.12, 0.36, 1)";
const SWELL = "cubic-bezier(0.32, 1.5, 0.5, 1)";
const FADE = 160;
/** After a finger: at least so long it is all there, and so long it dies away. */
const SEEN = 170;
const AFTER = 520;
/** How far the light reaches, in px. */
const REACH = 170;
const LAYER = `position:absolute;z-index:-1;inset:0;margin:0;overflow:hidden;border-radius:inherit;pointer-events:none;opacity:0;transition:opacity ${FADE}ms`;
const LIGHT = `position:absolute;top:${-REACH}px;left:${-REACH}px;width:${2 * REACH}px;height:${2 * REACH}px;background:radial-gradient(closest-side,var(--ui-light-core),var(--ui-light-core) 8%,var(--ui-light-halo) 36%,transparent)`;
const PILL =
	"position:absolute;top:0;left:0;opacity:0;background:var(--ui-light-tone)";

/** Buttons that open a menu are left alone: the menu grows out of their island. */
const swells = (tool: Element | null) =>
	tool?.getAttribute("aria-haspopup") !== "menu";

const add = (parent: HTMLElement, css: string) => {
	const el = document.createElement("i");
	el.style.cssText = css;
	parent.append(el);
	return el;
};

/**
 * Something that is pressed as if it were soft. Each move starts from what is
 * seen, so that it can come in the middle of another; the system plays them.
 */
function softly(el: Element) {
	let now: Animation | null = null;
	const seen = () => {
		const { scale, translate } = getComputedStyle(el);
		return {
			scale: !scale || scale === "none" ? "1" : scale,
			translate: !translate || translate === "none" ? "0px" : translate,
		};
	};
	const play = (frames: Keyframe[], options: KeyframeAnimationOptions) => {
		const from = seen();
		now?.cancel();
		now = el.animate([{ ...from, easing: options.easing }, ...frames], {
			duration: options.duration,
			fill: "forwards",
		});
		return now;
	};
	return {
		to(wide: number, high: number, x = 0, y = 0, fast = false) {
			play([{ scale: `${wide} ${high}`, translate: `${x}px ${y}px` }], {
				duration: fast ? 110 : 240,
				easing: fast ? "ease-out" : SWELL,
			});
		},
		/** Back past its own size, and a little over it again. */
		back() {
			const [wide, high = wide] = seen().scale.split(" ").map(Number);
			const at = (by: number, offset: number) => ({
				scale: `${1 + (wide - 1) * by} ${1 + (high - 1) * by}`,
				translate: "0px",
				easing: "ease-in-out",
				offset,
			});
			const move = play([at(-0.4, 0.38), at(0.16, 0.7), at(0, 1)], {
				duration: 520,
				easing: "cubic-bezier(0.3, 0, 0.4, 1)",
			});
			move.onfinish = () => move.cancel();
		},
	};
}
/** So far it gives way, and never further than `most`. */
const give = (by: number, most: number) =>
	Math.sign(by) * most * (1 - Math.exp(-Math.abs(by) / 40));

/** Whose light a bar has now: one before may still be dying away. */
const owners = new WeakMap<HTMLElement, HTMLElement>();

/** What lies in one bar while it is touched; `fast` is under a finger. */
function lightIn(bar: HTMLElement, fast: boolean) {
	const layer = document.createElement("i");
	layer.setAttribute("aria-hidden", "true");
	layer.style.cssText = LAYER;
	const light = add(layer, LIGHT);
	const pill = add(layer, PILL);
	// Neither the first nor the last: those often have a style of their own.
	if (bar.firstElementChild) bar.firstElementChild.after(layer);
	else bar.append(layer);
	// Its own grey under a tool would be a second one.
	bar.dataset.light = "";
	owners.set(bar, layer);
	void layer.offsetWidth;
	if (fast) layer.style.transitionDuration = "70ms";
	layer.style.opacity = "1";

	let tool: Element | null = null;
	/** Where the color of the tool lies in the bar: x, y, width and height. */
	let spot = [0, 0, 0, 0];
	/** In a bar that scrolls it stays where the bar is seen. */
	const stay = () => {
		layer.style.translate = `${bar.scrollLeft}px ${bar.scrollTop}px`;
	};
	stay();
	/** Where something is in the bar, as if that were not swollen. */
	const placeOf = (left: number, top: number, width = 0, height = 0) => {
		const box = layer.getBoundingClientRect();
		const wide = box.width / layer.offsetWidth || 1;
		const high = box.height / layer.offsetHeight || 1;
		return [
			(left - box.left) / wide,
			(top - box.top) / high,
			width / wide,
			height / high,
		];
	};
	/** The color lies exactly under the tool: else a ring shows around it. */
	const lay = (el: Element, how: string) => {
		const { left, top, width, height } = el.getBoundingClientRect();
		const now = placeOf(left, top, width, height);
		if (now.every((value, i) => Math.abs(value - spot[i]) < 0.2)) return;
		spot = now;
		pill.style.transition = how;
		pill.style.transform = `translate(${now[0]}px, ${now[1]}px)`;
		pill.style.width = `${now[2]}px`;
		pill.style.height = `${now[3]}px`;
	};
	const drop = () => {
		pill.style.opacity = "0";
		tool = null;
	};
	/** The tools may slide on, or others come: the color goes with its own. */
	const keep = () => {
		if (!layer.isConnected) return;
		requestAnimationFrame(keep);
		if (!tool) return;
		if (!tool.isConnected) return drop();
		lay(tool, "opacity .12s");
	};
	requestAnimationFrame(keep);
	return {
		bar,
		get tool() {
			return tool;
		},
		/** The tools went on under it. */
		lose() {
			stay();
			drop();
		},
		move(x: number, y: number, next: Element | null) {
			const [left, top] = placeOf(x, y);
			light.style.transform = `translate(${left}px, ${top}px)`;
			if (next === tool) return;
			const first = !tool;
			tool = next;
			pill.style.opacity = next ? "1" : "0";
			if (!next) return;
			pill.style.borderRadius = getComputedStyle(next).borderRadius;
			// It comes where it is needed, and glides from there on.
			lay(
				next,
				first
					? "opacity .12s"
					: `transform ${GLIDE}, width ${GLIDE}, height ${GLIDE}, opacity .12s`,
			);
		},
		/** At once, or after a rest and slowly. It does not spread: that is a ripple. */
		end(rest?: number) {
			const slowly = rest !== undefined;
			const free = () => {
				if (owners.get(bar) === layer) delete bar.dataset.light;
			};
			const fade = slowly ? AFTER : FADE;
			if (!slowly) free();
			window.setTimeout(() => {
				layer.style.transitionDuration = `${fade}ms`;
				layer.style.opacity = "0";
			}, rest ?? 0);
			window.setTimeout(
				() => {
					layer.remove();
					free();
				},
				(rest ?? 0) + fade + 40,
			);
		},
	};
}

export function lightGlass(
	selector: string,
	{
		together,
	}: {
		/** What is one tool although it has several buttons. */
		together?: string;
	} = {},
) {
	let lit: ReturnType<typeof lightIn> | null = null;
	let swollen: Animation | null = null;
	/**
	 * The bar a finger presses, and where. Not the button too: larger than its
	 * color it shows a ring around that.
	 */
	let soft: { bar: ReturnType<typeof softly>; x: number; y: number } | null =
		null;
	/** A finger is down: it may go on to another bar. */
	let held = false;
	let since = 0;
	/** It is on the screen, and it scrolls: then only touches tell where it is. */
	let touching = false;
	let scrolls = false;
	const still = matchMedia("(prefers-reduced-motion: reduce)");

	const settle = (rest = 0) => {
		if (soft) {
			const { bar } = soft;
			soft = null;
			window.setTimeout(() => bar.back(), rest);
		}
		const move = swollen;
		swollen = null;
		if (!move) return;
		window.setTimeout(() => {
			// The same way back, a little slower than it came.
			move.updatePlaybackRate(-0.7);
			move.play();
		}, rest);
	};
	const leave = () => {
		settle();
		lit?.end();
		lit = null;
	};
	const lift = () => {
		const rest = Math.max(0, SEEN - (performance.now() - since));
		settle(rest);
		lit?.end(rest);
		lit = null;
	};
	const swell = () => {
		if (!lit || still.matches || !swells(lit.tool)) return;
		const by = 1 + Math.min(0.1, 10 / lit.bar.offsetWidth);
		const move = lit.bar.animate(
			{ scale: ["1", String(by)] },
			{ duration: 220, easing: SWELL, fill: "forwards" },
		);
		// Backwards it ends at the start, and lets go of the bar.
		move.onfinish = () => move.playbackRate < 0 && move.cancel();
		swollen = move;
	};
	/** Under a finger: higher than wider, as a long bar has no room beside it. */
	const press = ({ clientX, clientY }: PointerEvent) => {
		if (!lit || still.matches) return;
		const { bar, tool } = lit;
		if (!soft) {
			if (!swells(tool)) return;
			soft = { bar: softly(bar), x: clientX, y: clientY };
		}
		const [dx, dy] = [clientX - soft.x, clientY - soft.y];
		const [x, y] = [give(dx, 5), give(dy, 7)];
		const [ax, ay] = [Math.abs(x), Math.abs(y)];
		const { offsetWidth: w, offsetHeight: h } = bar;
		soft.bar.to(
			1 + Math.min(0.14, 12 / w) + (ax - ay * 0.5) / w,
			1 + Math.min(0.1, 4 / h) + (ay * 0.6 - ax * 0.3) / h,
			x,
			y,
			dx !== 0 || dy !== 0,
		);
	};
	const follow = (e: PointerEvent) => {
		// A finger's events stay with what it went down on.
		const target =
			e.pointerType === "mouse"
				? e.target instanceof Element
					? e.target
					: null
				: document.elementFromPoint(e.clientX, e.clientY);
		const bar = target?.closest<HTMLElement>(selector) ?? null;
		if (bar !== lit?.bar) leave();
		if (!bar || !target) return;
		lit ??= lightIn(bar, held);
		const tool = (together && target.closest(together)) || target.closest(TOOL);
		lit.move(e.clientX, e.clientY, tool && bar.contains(tool) ? tool : null);
	};

	const ends = new AbortController();
	const { signal } = ends;
	const quiet = { capture: true, passive: true, signal };
	document.addEventListener(
		"pointerdown",
		(e) => {
			held = e.pointerType !== "mouse";
			if (held) leave();
			scrolls = false;
			since = performance.now();
			follow(e);
			settle();
			if (held) press(e);
			else swell();
		},
		quiet,
	);
	document.addEventListener(
		"pointermove",
		(e) => {
			if (e.pointerType !== "mouse" && !held) return;
			follow(e);
			if (held) press(e);
		},
		quiet,
	);
	document.addEventListener(
		"pointerup",
		(e) => {
			held = false;
			if (e.pointerType === "mouse") settle();
			else lift();
		},
		quiet,
	);
	document.addEventListener(
		"pointercancel",
		() => {
			held = false;
			// The bar begins to scroll under the finger: the light stays with that.
			scrolls = touching;
			if (!scrolls) lift();
		},
		quiet,
	);
	document.addEventListener("touchstart", () => (touching = true), quiet);
	document.addEventListener(
		"touchmove",
		({ touches: [finger] }) => {
			if (scrolls) lit?.move(finger.clientX, finger.clientY, null);
		},
		quiet,
	);
	for (const end of ["touchend", "touchcancel"] as const)
		document.addEventListener(
			end,
			(e) => {
				touching = e.touches.length > 0;
				if (touching || !scrolls) return;
				scrolls = false;
				lift();
			},
			quiet,
		);
	document.addEventListener(
		"scroll",
		(e) => {
			if (e.target instanceof Node && lit?.bar.contains(e.target)) lit.lose();
		},
		quiet,
	);
	document.documentElement.addEventListener(
		"pointerleave",
		// Also said of a finger that begins to scroll.
		(e) => e.pointerType === "mouse" && leave(),
		{ signal },
	);
	return () => {
		ends.abort();
		leave();
	};
}
