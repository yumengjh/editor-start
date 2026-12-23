/*
 * The moving parts of the liquid glass toolbar: light that follows the finger
 * or the mouse, and a lens that slides to the button under it. It reads the editor's DOM from outside, never touches the
 * document being edited, and sets only custom properties and data-lg-*
 * attributes, which liquid-glass.css draws. See README.md.
 */

/** Farther than this a touch scrolls the buttons rather than pressing one. */
const SCROLL_SLOP = 8;

/** The toolbar being touched or hovered. */
let lit = null;
let start = null;
let frame = 0;
let point = null;

/* Not in an editor that has a skin of its own: a page may change looks while
   it is open, and a script cannot be unloaded. */
const dockOf = (target) =>
	target instanceof Element
		? target.closest(".folio-layer:not([data-skin]) .fo-dock[data-open]")
		: null;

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
