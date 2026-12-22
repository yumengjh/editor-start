/*
 * The moving parts of the liquid glass toolbar: light that follows the finger
 * or the mouse, a lens that slides to the button under it, and an exit
 * animation. It reads the editor's DOM from outside, never touches the
 * document being edited, and sets only custom properties and data-lg-*
 * attributes, which liquid-glass.css draws. See README.md.
 */

const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)");
/** Farther than this a touch scrolls the buttons rather than pressing one. */
const SCROLL_SLOP = 8;
const LEAVE_MS = 260;

/** The toolbar being touched or hovered. */
let lit = null;
let start = null;
let frame = 0;
let point = null;

const dockOf = (target) =>
	target instanceof Element ? target.closest(".fo-dock:not([data-lg-leaving])") : null;

/** Move the light to `point`, once per frame. */
function draw() {
	frame = 0;
	if (!lit?.isConnected || !point) return;
	const box = lit.getBoundingClientRect();
	const gap = Number.parseFloat(getComputedStyle(lit).paddingLeft) || 0;
	lit.style.setProperty("--lg-x", `${point.x - box.left - gap}px`);
	lit.style.setProperty("--lg-y", `${point.y - box.top}px`);
}

function light(dock, x, y) {
	if (lit && lit !== dock) fade();
	lit = dock;
	point = { x, y };
	dock.style.setProperty("--lg-on", "1");
	frame ||= requestAnimationFrame(draw);
}

/** Put the lens on the bar's button at `target`, or take it away. */
function lens(dock, target) {
	const button = target instanceof Element ? target.closest(".fo-dock-bar .fo-icon-btn") : null;
	if (!button || button.disabled) {
		dock.removeAttribute("data-lg-lens");
		return;
	}
	const box = button.getBoundingClientRect();
	dock.style.setProperty("--lg-lens-x", `${box.left - dock.getBoundingClientRect().left}px`);
	dock.style.setProperty("--lg-lens-w", `${button.offsetWidth}px`);
	dock.setAttribute("data-lg-lens", "");
}

function fade() {
	if (!lit) return;
	lit.style.setProperty("--lg-on", "0");
	lit.removeAttribute("data-lg-press");
	lit.removeAttribute("data-lg-lens");
	lit = null;
	start = null;
}

/* Touch events rather than pointer events: they go on while the strip of
   buttons scrolls, so the light stays under the finger. */
const passive = { passive: true, capture: true };
document.addEventListener(
	"touchstart",
	(e) => {
		const dock = dockOf(e.target);
		if (!dock) return;
		const { clientX: x, clientY: y } = e.touches[0];
		start = { x, y };
		light(dock, x, y);
		dock.setAttribute("data-lg-press", "");
		lens(dock, e.target);
	},
	passive,
);
document.addEventListener(
	"touchmove",
	(e) => {
		if (!lit || !start) return;
		const { clientX: x, clientY: y } = e.touches[0];
		light(lit, x, y);
		if (Math.hypot(x - start.x, y - start.y) > SCROLL_SLOP) lit.removeAttribute("data-lg-lens");
	},
	passive,
);
document.addEventListener("touchend", fade, passive);
document.addEventListener("touchcancel", fade, passive);

document.addEventListener(
	"pointermove",
	(e) => {
		if (e.pointerType !== "mouse") return;
		const dock = dockOf(e.target);
		if (!dock) return fade();
		light(dock, e.clientX, e.clientY);
		lens(dock, e.target);
	},
	passive,
);
document.documentElement.addEventListener("mouseleave", fade);

/* ------------------------------- leaving ------------------------------- */

/** The editor removes the toolbar at once; a copy plays the way out. */
function leave(dock, layer) {
	if (reducedMotion.matches || document.hidden) return;
	const copy = dock.cloneNode(true);
	copy.setAttribute("data-lg-leaving", "");
	copy.setAttribute("aria-hidden", "true");
	copy.inert = true;
	layer.append(copy);
	setTimeout(() => copy.remove(), LEAVE_MS);
}

const isDock = (node) =>
	node instanceof Element && node.matches(".fo-dock:not([data-lg-leaving])");

/* The toolbar is a direct child of the editor's layer, and the layer of the
   body: watching those two is enough, typing never wakes the observers. */
const layers = new WeakSet();
function watch(layer) {
	if (layers.has(layer)) return;
	layers.add(layer);
	new MutationObserver((records) => {
		for (const { addedNodes, removedNodes } of records) {
			for (const node of removedNodes) if (isDock(node)) leave(node, layer);
			if ([...addedNodes].some(isDock))
				for (const old of layer.querySelectorAll("[data-lg-leaving]")) old.remove();
		}
	}).observe(layer, { childList: true });
}
const scan = () => {
	for (const layer of document.querySelectorAll("body > .folio-layer")) watch(layer);
};
function begin() {
	new MutationObserver(scan).observe(document.body, { childList: true });
	scan();
}
// An async script in the head can run before there is a body.
if (document.body) begin();
else document.addEventListener("DOMContentLoaded", begin, { once: true });
