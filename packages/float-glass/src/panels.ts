import type { LiquidGlass } from "./glass";
import { slide } from "./slide";

/*
 * For the option `onKeyboardPanel` of @yumg/yueditor: the panels above the
 * phone's toolbar move like the menus of an app. The finger that holds "+" goes
 * on to a tile, with a light under it. This is all that knows the classes of
 * those panels; neither the menus nor the glass do.
 *
 *   createEditor(el, { skin: floatGlass, onKeyboardPanel: slidingPanels() });
 */

/** What only an app around the page can give; make them once for all editors. */
export interface PanelExtras {
	glass?: LiquidGlass;
	onStep?(): void;
}
export interface Finger {
	id: number;
	x: number;
	y: number;
}

const TILES = ".fo-dock-grid button";
const ROWS = ":is(.fo-dock-tabs button, .fo-menu-back)";
/** The page behind it lies still. The others change the text, or scroll it. */
const STILL = "insert";

function light(shape: "row" | "tile") {
	const el = document.createElement("i");
	el.className = `fg-light fg-light-${shape}`;
	el.ariaHidden = "true";
	el.append(document.createElement("i"));
	return el;
}

export function slidingPanels({ glass, onStep }: PanelExtras = {}) {
	return {
		press(name: string) {
			if (name === STILL) glass?.prepare();
			else glass?.forget();
		},
		open(panel: HTMLElement, finger?: Finger) {
			const ends: (() => void)[] = [];
			if (glass && panel.dataset.panel === STILL) ends.push(bend(panel, glass));
			if (panel.querySelector(TILES)) {
				const lights: [HTMLElement, HTMLElement] = [
					light("row"),
					light("tile"),
				];
				panel.append(...lights);
				const end = slide(
					{
						root: panel,
						scroller: panel,
						menu: panel,
						lights,
						items: `${TILES}, ${ROWS}`,
						rows: ROWS,
						tiles: TILES,
						around: 5,
						stands: true,
						finger: finger ?? null,
					},
					onStep,
				);
				ends.push(() => {
					end();
					for (const each of lights) each.remove();
				});
			}
			return () => {
				for (const end of ends) end();
			};
		},
	};
}

/** The glass behind the panel, drawn again when another tab makes it higher. */
function bend(panel: HTMLElement, glass: LiquidGlass) {
	for (const old of panel.querySelectorAll(":scope > .fg-lens")) old.remove();
	delete panel.dataset.lens;
	const canvas = document.createElement("canvas");
	canvas.className = "fg-lens";
	panel.append(canvas);
	const picture = glass.take();
	// Only for this one: the next has its own, or none.
	glass.forget();
	const since = performance.now();
	let there = true;
	let drawn = "";
	const draw = () => {
		const { offsetWidth: width, offsetHeight: height } = panel;
		const size = `${width} ${height}`;
		if (size === drawn) return;
		drawn = size;
		// What scrolls would take the picture with it.
		const scrolls = panel.scrollHeight > panel.clientHeight + 1;
		const dock = panel.offsetParent?.getBoundingClientRect();
		if (scrolls || !dock) {
			delete panel.dataset.lens;
			return;
		}
		const style = getComputedStyle(panel);
		void picture
			.draw(canvas, {
				x: dock.left + panel.offsetLeft,
				y: dock.top + panel.offsetTop,
				width,
				height,
				radius: Number.parseFloat(style.borderTopLeftRadius),
				dark: style.colorScheme.includes("dark"),
			})
			.then((done) => {
				if (!there || size !== drawn) return;
				if (!done) delete panel.dataset.lens;
				else if (!panel.dataset.lens)
					panel.dataset.lens = performance.now() - since < 40 ? "on" : "late";
			});
	};
	const observer = new ResizeObserver(draw);
	observer.observe(panel);
	draw();
	// The canvas stays: the panel is still seen on its way out.
	return () => {
		there = false;
		observer.disconnect();
		picture.end();
	};
}
