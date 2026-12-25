import type { Cover } from "./index";
import {
	elastic,
	fitted,
	mostZoom,
	type Point,
	reach,
	type Size,
	settled,
	tapZoom,
	type View,
	WHOLE,
	zoomAt,
} from "./view";

export interface ViewerImage {
	id: string;
	src: string;
	alt: string;
	caption: string;
	/** Stored: it can be edited. */
	ready: boolean;
}

/** What it says; in the renderer there are no other texts. */
export type ViewerText =
	| `image.${"view" | "previous" | "next" | "download" | "edit" | "failed"}`
	| "help.close";

interface Options {
	layer: HTMLElement;
	t(key: ViewerText): string;
	images: ViewerImage[];
	index: number;
	cover: Cover;
	/** The picture in the page: where it grows from, and goes back to. */
	thumbnail(id: string): HTMLImageElement | null;
	onSave(image: ViewerImage): void;
	/** Left out, there is no button. Resolves with the new picture, or null. */
	onEdit?(image: ViewerImage): Promise<File | null>;
	/** It is about to close, with this image in view. */
	onLeave(id: string): void;
}

/** Between two pictures. */
const GAP = 24;
const TOUCH_SLOP = 8;
const MOUSE_SLOP = 3;
const DOUBLE_TAP_MS = 280;
const DOUBLE_TAP_PX = 40;
/** A flick, in pixels a millisecond. */
const FLICK = 0.35;
/** Dragged this far down, it closes. */
const AWAY = 110;
const EASE = "cubic-bezier(0.2, 0.9, 0.25, 1)";

/** Drawn as in icons.tsx; here there is no React. */
const ICONS = {
	close: "M6 6l12 12M18 6L6 18",
	back: "M14.5 6l-6 6 6 6",
	next: "M9.5 6l6 6-6 6",
	save: "M12 4v11M7 10.5l5 5 5-5M4.5 19.5h15",
	edit: "M7 3v11a3 3 0 0 0 3 3h11M3 7h11a3 3 0 0 1 3 3v11",
};

interface Slide {
	root: HTMLElement;
	img: HTMLImageElement;
	/** Its own size, once it is known. */
	picture: Size;
	/** On the screen, without zoom. */
	shown: Size;
}

type Gesture =
	/**
	 * Not known yet what it will be; a tap, if it stays that way. `held`: what
	 * is left of two fingers, which is no tap.
	 */
	| { kind: "press"; held: boolean }
	/** To the next picture. */
	| { kind: "page"; from: number }
	/** Around in a zoomed one. */
	| { kind: "pan"; from: View }
	/** Down, and out of here. */
	| { kind: "away" }
	| { kind: "pinch"; from: View; a: Point; b: Point };

/**
 * Pictures over the page, one at a time. Two fingers, a double tap or the wheel
 * zoom; sideways is the next one; down closes. A native modal dialog: Escape
 * closes it, and the focus returns. The result takes it away at once.
 */
export function openViewer(options: Options): () => void {
	const { layer, t, images, thumbnail } = options;
	let { index } = options;
	const calm = matchMedia("(prefers-reduced-motion: reduce)").matches;

	const dialog = document.createElement("dialog");
	dialog.className = "fo-lightbox";
	dialog.tabIndex = -1;
	dialog.setAttribute("aria-label", t("image.view"));
	const make = (name: string, parent: HTMLElement, tag = "div") => {
		const el = document.createElement(tag);
		el.className = `fo-lightbox-${name}`;
		parent.append(el);
		return el;
	};
	const shade = make("shade", dialog);
	const stage = make("stage", dialog);
	const track = make("track", stage);
	const top = make("top", dialog);
	const button = (
		name: keyof typeof ICONS,
		label: string,
		parent: HTMLElement,
		run: () => void,
	) => {
		const el = make(name, parent, "button") as HTMLButtonElement;
		el.type = "button";
		el.title = label;
		el.setAttribute("aria-label", label);
		el.innerHTML = `<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${ICONS[name]}"/></svg>`;
		el.addEventListener("click", run);
		return el;
	};
	button("close", t("help.close"), top, () => close());
	const count = make("count", top);
	const actions = make("actions", top);
	const edit = options.onEdit
		? button("edit", t("image.edit"), actions, () => void change())
		: null;
	button("save", t("image.download"), actions, () =>
		options.onSave(images[index]),
	);
	const caption = make("caption", dialog);
	const several = images.length > 1;
	const back = several
		? button("back", t("image.previous"), dialog, () => go(index - 1))
		: null;
	const next = several
		? button("next", t("image.next"), dialog, () => go(index + 1))
		: null;

	/* ------------------------------ pictures ------------------------------ */

	const slides = new Map<number, Slide>();
	/** Addresses made here, for pictures that were edited. */
	const made: string[] = [];
	let view = WHOLE;
	const screen = (): Size => ({
		width: stage.clientWidth || window.innerWidth,
		height: stage.clientHeight || window.innerHeight,
	});
	const step = () => screen().width + GAP;
	const now = () => slides.get(index) as Slide;
	const most = () => mostZoom(now().picture, now().shown, screen());

	const animate = (el: HTMLElement, how: string | null) => {
		el.style.transition = how && !calm ? `transform ${how}` : "none";
	};
	const place = (how: string | null = null) => {
		const { img } = now();
		animate(img, how);
		img.style.transform = `translate(${view.x}px, ${view.y}px) scale(${view.zoom})`;
		dialog.toggleAttribute("data-zoomed", view.zoom > 1.01);
	};
	const slideTo = (x: number, how: string | null = null) => {
		animate(track, how);
		track.style.transform = `translateX(${x}px)`;
	};
	/** Where a transition has got to, to take over from there. */
	const caught = (el: HTMLElement): View => {
		const value = getComputedStyle(el).transform;
		if (!value || value === "none") return WHOLE;
		const { a, e, f } = new DOMMatrixReadOnly(value);
		return { zoom: a, x: e, y: f };
	};

	/** `from`: a copy of the picture that is loaded already. */
	const measure = (slide: Slide, from = slide.img) => {
		const { img } = slide;
		const width = from.naturalWidth;
		const height = from.naturalHeight;
		// A vector may have no size of its own.
		slide.picture = width && height ? { width, height } : screen();
		slide.shown = fitted(slide.picture, screen());
		img.style.width = `${slide.shown.width}px`;
		img.style.height = `${slide.shown.height}px`;
		img.style.margin = `${-slide.shown.height / 2}px 0 0 ${-slide.shown.width / 2}px`;
	};
	const load = (at: number) => {
		const image = images[at];
		if (!image || slides.has(at)) return;
		const root = make("slide", track);
		const img = document.createElement("img");
		img.alt = image.alt;
		img.draggable = false;
		// The first one grows out of the page, and has to be there for it.
		img.decoding = slides.size ? "async" : "sync";
		const slide: Slide = { root, img, picture: screen(), shown: screen() };
		img.addEventListener("load", () => {
			measure(slide);
			if (slides.get(index) === slide && !gesture) {
				view = settled(view, slide.shown, screen(), most());
				place();
			}
		});
		img.addEventListener("error", () => {
			root.textContent = t("image.failed");
			root.dataset.failed = "";
		});
		img.src = image.src;
		const source = thumbnail(image.id);
		// Of an edited one the page may still show what it was.
		if (source?.complete && source.src === img.src) measure(slide, source);
		root.append(img);
		root.style.left = `${at * step()}px`;
		slides.set(at, slide);
	};
	/** The one in view and those beside it; more would be a lot of memory. */
	const update = () => {
		for (const [at, { root }] of slides)
			if (Math.abs(at - index) > 1) {
				root.remove();
				slides.delete(at);
			}
		for (const at of [index, index - 1, index + 1]) load(at);
		for (const [at, { root }] of slides)
			root.toggleAttribute("data-current", at === index);
		const image = images[index];
		count.textContent = several ? `${index + 1} / ${images.length}` : "";
		caption.textContent = image.caption;
		caption.hidden = !image.caption.trim();
		const focused = document.activeElement;
		if (edit) edit.disabled = !image.ready;
		if (back) back.hidden = index === 0;
		if (next) next.hidden = index === images.length - 1;
		// A button that goes takes the focus along, and with it the keys.
		if (
			focused instanceof HTMLButtonElement &&
			(focused.hidden || focused.disabled) &&
			dialog.contains(focused)
		)
			dialog.focus();
		hideThumbnail(thumbnail(image.id));
	};
	const go = (to: number) => {
		const at = Math.min(images.length - 1, Math.max(0, to));
		if (at !== index) {
			// The one that leaves is whole again when it is looked at next.
			view = WHOLE;
			place(`0.3s ${EASE}`);
			index = at;
			update();
			place();
		}
		slideTo(-index * step(), `0.42s ${EASE}`);
	};

	/** In the page there is a gap where the picture was taken from. */
	let hidden: HTMLImageElement | null = null;
	const hideThumbnail = (img: HTMLImageElement | null) => {
		if (hidden) hidden.style.visibility = "";
		hidden = calm ? null : img;
		if (hidden) hidden.style.visibility = "hidden";
	};
	/** The transform that puts the picture over the one in the page. */
	const overThumbnail = () => {
		const box = thumbnail(images[index].id)?.getBoundingClientRect();
		const { width, height } = screen();
		if (!box?.width || box.bottom < 0 || box.top > height) return null;
		const x = (box.left + box.right - width) / 2;
		const y = (box.top + box.bottom - height) / 2;
		return `translate(${x}px, ${y}px) scale(${box.width / now().shown.width})`;
	};

	/* ------------------------------- closing ------------------------------ */

	let closing = false;
	const gone = () => {
		window.clearTimeout(tapped);
		hideThumbnail(null);
		window.removeEventListener("resize", onResize);
		for (const url of made) URL.revokeObjectURL(url);
		dialog.remove();
	};
	const close = () => {
		if (closing) return;
		closing = true;
		uncover();
		options.onLeave(images[index].id);
		const { img } = now();
		const from = caught(img);
		const to = calm ? null : overThumbnail();
		dialog.toggleAttribute("data-leaving", true);
		shade.style.opacity = "";
		if (to) {
			img.style.transition = "none";
			img.animate(
				[
					{
						transform: `translate(${from.x}px, ${from.y}px) scale(${from.zoom})`,
					},
					{ transform: to },
				],
				{ duration: 280, easing: EASE, fill: "forwards" },
			);
		} else stage.style.opacity = "0";
		window.setTimeout(
			() => {
				// The focus goes back to it, which it cannot take while hidden.
				hideThumbnail(null);
				dialog.close();
			},
			calm ? 0 : 280,
		);
	};
	const change = async () => {
		const image = images[index];
		const at = index;
		const file = await options.onEdit?.(image);
		if (!file || closing) return;
		const src = URL.createObjectURL(file);
		made.push(src);
		images[at] = { ...image, src };
		// Its size may be another one now.
		slides.get(at)?.root.remove();
		slides.delete(at);
		view = WHOLE;
		update();
		place();
	};

	/* ------------------------------- fingers ------------------------------ */

	const pointers = new Map<number, Point>();
	let gesture: Gesture | null = null;
	let start: Point = { x: 0, y: 0 };
	let last: { at: Point; time: number }[] = [];
	let tapped = 0;
	let lastTap: { at: Point; time: number } | null = null;

	const fromMiddle = ({ x, y }: Point): Point => {
		const { width, height } = screen();
		return { x: x - width / 2, y: y - height / 2 };
	};
	const speed = (): Point => {
		const first = last[0];
		const end = last[last.length - 1];
		const time = end && first ? end.time - first.time : 0;
		// Held still before it was let go.
		if (!time || performance.now() - end.time > 80) return { x: 0, y: 0 };
		return {
			x: (end.at.x - first.at.x) / time,
			y: (end.at.y - first.at.y) / time,
		};
	};
	const zoomTo = (zoom: number, at: Point, how: string | null) => {
		view = settled(zoomAt(view, at, zoom), now().shown, screen(), most(), at);
		place(how);
	};
	const toggleZoom = (at: Point) => {
		const { shown } = now();
		if (view.zoom > 1.01) view = WHOLE;
		else {
			const zoom = tapZoom(shown, screen(), most());
			view = settled(zoomAt(WHOLE, at, zoom), shown, screen(), most());
		}
		place(`0.36s ${EASE}`);
	};
	/** Lets go of what one finger did, for two or for none. */
	const begin = (held = false) => {
		const points = [...pointers.values()];
		start = points[0];
		last = [];
		if (points.length === 2) {
			view = caught(now().img);
			shade.style.opacity = "";
			dialog.removeAttribute("data-moving");
			slideTo(-index * step(), `0.2s ${EASE}`);
			gesture = {
				kind: "pinch",
				from: view,
				a: fromMiddle(points[0]),
				b: fromMiddle(points[1]),
			};
		} else gesture = { kind: "press", held };
	};
	const middle = (a: Point, b: Point): Point => ({
		x: (a.x + b.x) / 2,
		y: (a.y + b.y) / 2,
	});
	const apart = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);

	stage.addEventListener("pointerdown", (e) => {
		if (closing || e.button !== 0 || pointers.size > 1) return;
		stage.setPointerCapture(e.pointerId);
		pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
		window.clearTimeout(tapped);
		begin();
	});
	stage.addEventListener("pointermove", (e) => {
		if (!pointers.has(e.pointerId) || !gesture) return;
		const at = { x: e.clientX, y: e.clientY };
		pointers.set(e.pointerId, at);
		if (gesture.kind === "pinch") {
			const [p, q] = [...pointers.values()].map(fromMiddle);
			if (!q) return;
			const { from, a, b } = gesture;
			const m0 = middle(a, b);
			const m = middle(p, q);
			const wanted = (from.zoom * apart(p, q)) / Math.max(1, apart(a, b));
			const limit = most();
			// Beyond what it can rest at it goes on, but slowly.
			const zoom =
				wanted < 1
					? 1 - (1 - wanted) / 2
					: wanted > limit
						? limit * (wanted / limit) ** 0.3
						: wanted;
			view = zoomAt(from, m0, zoom);
			view = { ...view, x: view.x + m.x - m0.x, y: view.y + m.y - m0.y };
			return place();
		}
		last.push({ at, time: performance.now() });
		while (last.length > 2 && last[last.length - 1].time - last[0].time > 80)
			last.shift();
		if (gesture.kind === "press") {
			const slop = e.pointerType === "mouse" ? MOUSE_SLOP : TOUCH_SLOP;
			const across = Math.abs(at.x - start.x);
			const along = Math.abs(at.y - start.y);
			if (Math.hypot(across, along) < slop) return;
			start = at;
			view = caught(now().img);
			if (gesture.held || view.zoom > 1.01)
				gesture = { kind: "pan", from: view };
			else if (across > along)
				gesture = { kind: "page", from: caught(track).x };
			else gesture = { kind: "away" };
		}
		const dx = at.x - start.x;
		const dy = at.y - start.y;
		if (gesture.kind === "pan") {
			const limit = reach(now().shown, screen(), view.zoom);
			view = {
				zoom: view.zoom,
				x: elastic(gesture.from.x + dx, limit.x),
				y: elastic(gesture.from.y + dy, limit.y),
			};
			place();
		} else if (gesture.kind === "page") {
			const x = gesture.from + dx;
			const end = -(images.length - 1) * step();
			slideTo(x > 0 ? x / 3 : x < end ? end + (x - end) / 3 : x);
		} else if (gesture.kind === "away") {
			const far = Math.min(1, Math.abs(dy) / screen().height);
			view = { zoom: 1 - far * 0.4, x: dx, y: dy };
			place();
			shade.style.opacity = String(1 - far * 1.4);
			dialog.toggleAttribute("data-moving", true);
		}
	});
	const release = (e: PointerEvent) => {
		if (!pointers.delete(e.pointerId) || !gesture) return;
		const was = gesture;
		const canceled = e.type === "pointercancel";
		if (pointers.size) {
			// One finger of two is left: it moves on with what there is.
			return begin(true);
		}
		gesture = null;
		const v = canceled ? { x: 0, y: 0 } : speed();
		const at = { x: e.clientX, y: e.clientY };
		if (was.kind === "press" && !was.held) {
			if (!canceled) tap(at, e.pointerType);
			return;
		}
		if (was.kind === "page") {
			const moved = caught(track).x + index * step();
			const way = Math.abs(v.x) > FLICK ? v.x : moved;
			const far =
				Math.abs(v.x) > FLICK
					? Math.sign(v.x) === Math.sign(moved)
					: Math.abs(moved) > screen().width * 0.35;
			return go(far && !canceled ? index - Math.sign(way) : index);
		}
		if (was.kind === "away") {
			const down = at.y - start.y;
			if (!canceled && (down > AWAY || (v.y > FLICK * 1.4 && down > 0)))
				return close();
			view = WHOLE;
			shade.style.opacity = "";
			dialog.removeAttribute("data-moving");
			return place(`0.36s ${EASE}`);
		}
		const { shown } = now();
		if (was.kind === "pan" && !canceled) {
			// Pulled on over the edge: to the next one.
			const limit = reach(shown, screen(), view.zoom);
			const over = was.from.x + at.x - start.x;
			if (Math.abs(over) > limit.x + 90 && Math.abs(at.x - start.x) > 90)
				return go(index - Math.sign(over));
			// As far as its speed takes it.
			view = { ...view, x: view.x + v.x * 220, y: view.y + v.y * 220 };
		}
		view = settled(view, shown, screen(), most());
		place(`0.5s ${EASE}`);
	};
	stage.addEventListener("pointerup", release);
	stage.addEventListener("pointercancel", release);

	const tap = (at: Point, pointer: string) => {
		const box = now().img.getBoundingClientRect();
		const beside =
			at.x < box.left ||
			at.x > box.right ||
			at.y < box.top ||
			at.y > box.bottom;
		const time = performance.now();
		if (
			lastTap &&
			time - lastTap.time < DOUBLE_TAP_MS &&
			apart(at, lastTap.at) < DOUBLE_TAP_PX
		) {
			lastTap = null;
			return toggleZoom(fromMiddle(at));
		}
		if (pointer === "mouse" && beside) return close();
		lastTap = { at, time };
		// A finger's tap shows the picture alone, once it is not the first of two.
		if (pointer !== "mouse")
			tapped = window.setTimeout(
				() => dialog.toggleAttribute("data-bare"),
				DOUBLE_TAP_MS,
			);
	};

	/* -------------------------- mouse and keyboard ------------------------- */

	stage.addEventListener(
		"wheel",
		(e) => {
			e.preventDefault();
			if (closing || gesture) return;
			const by = Math.min(60, Math.max(-60, e.deltaY));
			zoomTo(
				Math.min(most(), Math.max(1, view.zoom * Math.exp(-by * 0.008))),
				fromMiddle({ x: e.clientX, y: e.clientY }),
				null,
			);
		},
		{ passive: false },
	);
	dialog.addEventListener("keydown", (e) => {
		// Keys pressed here are not for the editor.
		e.stopPropagation();
		if (e.metaKey || e.ctrlKey || e.altKey) return;
		const center = { x: 0, y: 0 };
		if (e.key === "ArrowLeft") go(index - 1);
		else if (e.key === "ArrowRight") go(index + 1);
		else if (e.key === "+" || e.key === "=")
			zoomTo(view.zoom * 1.5, center, `0.2s ${EASE}`);
		else if (e.key === "-") zoomTo(view.zoom / 1.5, center, `0.2s ${EASE}`);
		else if (e.key === "0") zoomTo(1, center, `0.2s ${EASE}`);
		else return;
		e.preventDefault();
	});
	dialog.addEventListener("cancel", (e) => {
		e.preventDefault();
		close();
	});
	// The browser can close it by itself, at a second Escape.
	dialog.addEventListener("close", () => {
		if (!closing) {
			closing = true;
			uncover();
		}
		gone();
	});
	const onResize = () => {
		for (const [at, slide] of slides) {
			measure(slide);
			slide.root.style.left = `${at * step()}px`;
		}
		view = settled(view, now().shown, screen(), most());
		place();
		slideTo(-index * step());
	};
	window.addEventListener("resize", onResize);

	/* ------------------------------- opening ------------------------------ */

	layer.append(dialog);
	dialog.showModal();
	// Not its first button, which would be drawn with a ring.
	dialog.focus();
	const uncover = options.cover(close);
	update();
	slideTo(-index * step());
	place();
	const from = calm ? null : overThumbnail();
	if (from)
		now().img.animate([{ transform: from }, { transform: "none" }], {
			duration: 360,
			easing: EASE,
		});
	return () => {
		if (!closing) {
			closing = true;
			uncover();
		}
		gone();
	};
}
