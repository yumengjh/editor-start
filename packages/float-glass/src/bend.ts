/*
 * Glass that bends the page as it is, also while it scrolls: where the browser
 * lets an SVG filter work on what lies behind an element. Those are Chrome,
 * Edge and what is built on them; Safari takes the filter and draws nothing.
 * There glass.ts bends a picture instead.
 *
 *   const stop = bendGlass(".ui-glass, .fo-format-toolbar");
 *
 * It only knows elements that have a backdrop-filter, not what they are.
 */

/** Whether this browser can: it cannot be asked, as others accept the filter. */
export const canBend = () =>
	typeof navigator !== "undefined" &&
	/Chrom(e|ium)\//.test(navigator.userAgent) &&
	CSS.supports("backdrop-filter", "url(#a)");

/* The glass is that of glass.ts: a round bevel, and how far it leads astray. */
const BEZEL = 24;
const THICK = 15;
/** The farthest a map can say, in px. */
const REACH = 40;
/** Red, green and blue lie apart, as through a prism. */
const PRISM = [1.09, 1, 0.91];

/** For each pixel, from where the light comes: red is across, green is down. */
function mapOf(width: number, height: number, round: number) {
	const canvas = document.createElement("canvas");
	canvas.width = width;
	canvas.height = height;
	const pen = canvas.getContext("2d");
	if (!pen) return null;
	const map = pen.createImageData(width, height);
	const { data } = map;
	const [cx, cy] = [width / 2, height / 2];
	const r = Math.min(round, cx, cy);
	const bezel = Math.min(BEZEL, cx, cy);
	const depth = (x: number, y: number) => {
		const [qx, qy] = [Math.abs(x - cx) - cx + r, Math.abs(y - cy) - cy + r];
		return (
			Math.min(Math.max(qx, qy), 0) +
			Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) -
			r
		);
	};
	for (let j = 0, at = 0; j < height; j++)
		for (let i = 0; i < width; i++, at += 4) {
			const [x, y] = [i + 0.5, j + 0.5];
			const d = depth(x, y);
			let [bx, by] = [0, 0];
			if (d > -bezel) {
				const nx = depth(x + 0.6, y) - depth(x - 0.6, y);
				const ny = depth(x, y + 0.6) - depth(x, y - 0.6);
				const n = Math.hypot(nx, ny) || 1;
				const far = 1 - Math.min(1, Math.max(0, -d / bezel));
				const rest = Math.max(1 - far ** 4, 1e-4);
				const steep = Math.min(far ** 3 / rest ** 0.75, 7);
				// Snell, for a ray that comes straight down onto that slope.
				const cos = 1 / Math.hypot(steep, 1);
				const k = Math.sqrt(1 - (1 - cos * cos) / 2.25) - cos / 1.5;
				const down = 1 / 1.5 + k * cos;
				const bend =
					((k * steep * cos) / Math.max(down, 0.2)) *
					(rest ** 0.25 * bezel * 0.55 + THICK);
				bx = (-nx / n) * bend;
				by = (-ny / n) * bend;
			}
			data[at] = 127.5 + (bx / REACH) * 127.5;
			data[at + 1] = 127.5 + (by / REACH) * 127.5;
			data[at + 2] = 128;
			data[at + 3] = 255;
		}
	pen.putImageData(map, 0, 0);
	return canvas.toDataURL();
}

const only = (channel: number) =>
	[0, 1, 2]
		.map((row) =>
			[0, 1, 2, 3, 4]
				.map((column) => (row === channel && column === channel ? 1 : 0))
				.join(" "),
		)
		.concat("0 0 0 1 0")
		.join(" ");

function filterOf(id: string, url: string, width: number, height: number) {
	const box = `x="0" y="0" width="${width}" height="${height}"`;
	const colors = PRISM.map(
		(by, i) =>
			`<feDisplacementMap in="SourceGraphic" in2="map" scale="${2 * REACH * by}" xChannelSelector="R" yChannelSelector="G"/><feColorMatrix values="${only(i)}" result="c${i}"/>`,
	).join("");
	return `<filter id="${id}" ${box} filterUnits="userSpaceOnUse" primitiveUnits="userSpaceOnUse" color-interpolation-filters="sRGB"><feImage href="${url}" ${box} preserveAspectRatio="none" result="map"/>${colors}<feBlend in="c0" in2="c1" mode="screen" result="c"/><feBlend in="c" in2="c2" mode="screen"/></filter>`;
}

interface Filter {
	id: string;
	users: number;
	/** The browser has read the map; before that nothing would be bent. */
	ready: Promise<unknown>;
	node: Element;
}
let next = 0;

/**
 * Everything that matches, now and later, bends what lies behind it. Returns
 * what ends it; null where the browser cannot.
 */
export function bendGlass(selector: string, root: HTMLElement = document.body) {
	if (!canBend()) return null;
	const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
	svg.setAttribute("width", "0");
	svg.setAttribute("height", "0");
	svg.setAttribute("aria-hidden", "true");
	svg.style.position = "absolute";
	root.append(svg);
	/** One for each size: a menu that opens again has it at once. */
	const filters = new Map<string, Filter>();
	const uses = new Map<HTMLElement, string>();

	const take = (width: number, height: number, round: number) => {
		const size = `${width} ${height} ${round}`;
		let filter = filters.get(size);
		if (!filter) {
			const url = mapOf(width, height, round);
			if (!url) return null;
			const id = `fg-bend-${next++}`;
			svg.insertAdjacentHTML("beforeend", filterOf(id, url, width, height));
			const image = new Image();
			image.src = url;
			filter = {
				id,
				users: 0,
				ready: image.decode().catch(() => {}),
				node: svg.lastElementChild as Element,
			};
			filters.set(size, filter);
		}
		return { size, filter };
	};
	/** A few that nobody uses are kept, for menus that open again. */
	const tidy = () => {
		const idle = [...filters].filter(([, { users }]) => !users);
		for (const [size, { node }] of idle.slice(0, -12)) {
			node.remove();
			filters.delete(size);
		}
	};
	const letGo = (el: HTMLElement) => {
		const filter = filters.get(uses.get(el) ?? "");
		if (filter) filter.users--;
		uses.delete(el);
		el.style.backdropFilter = "";
	};

	const bend = (el: HTMLElement) => {
		const { offsetWidth: width, offsetHeight: height } = el;
		if (!width || !height) return;
		const before = uses.get(el);
		const inline = el.style.backdropFilter;
		el.style.backdropFilter = "";
		const { backdropFilter: own, borderTopLeftRadius } = getComputedStyle(el);
		el.style.backdropFilter = inline;
		// Not of glass now, or a larger piece around it is.
		if (own === "none") return before && letGo(el);
		const taken = take(width, height, Number.parseFloat(borderTopLeftRadius));
		if (!taken || taken.size === before) return;
		letGo(el);
		const { size, filter } = taken;
		filter.users++;
		uses.set(el, size);
		tidy();
		void filter.ready.then(() => {
			// Frosted less than without it: one is to see what is bent.
			if (uses.get(el) === size)
				el.style.backdropFilter = `blur(${height < 64 ? 3 : 5}px) url(#${filter.id}) saturate(1.8)`;
		});
	};

	const sizes = new ResizeObserver((all) => {
		for (const { target } of all) bend(target as HTMLElement);
	});
	const seen = new Set<HTMLElement>();
	const add = (el: Element) => {
		if (!(el instanceof HTMLElement) || seen.has(el)) return;
		seen.add(el);
		sizes.observe(el);
	};
	const search = (node: Node) => {
		if (!(node instanceof Element)) return;
		if (node.matches(selector)) add(node);
		for (const el of node.querySelectorAll(selector)) add(el);
	};
	const drop = (el: HTMLElement) => {
		sizes.unobserve(el);
		seen.delete(el);
		if (uses.has(el)) letGo(el);
	};
	const changes = new MutationObserver((all) => {
		let gone = false;
		for (const { addedNodes, removedNodes } of all) {
			for (const node of addedNodes) search(node);
			gone ||= removedNodes.length > 0;
		}
		if (gone) for (const el of seen) if (!el.isConnected) drop(el);
	});
	search(root);
	changes.observe(root, { childList: true, subtree: true });

	return () => {
		changes.disconnect();
		sizes.disconnect();
		for (const el of [...seen]) drop(el);
		svg.remove();
	};
}
