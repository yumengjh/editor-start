/** Where a picture is in the viewer; everything from the middle of the screen. */

export interface Size {
	width: number;
	height: number;
}
export interface Point {
	x: number;
	y: number;
}
export interface View extends Point {
	/** On top of what fits the picture on the screen. */
	zoom: number;
}
export const WHOLE: View = { zoom: 1, x: 0, y: 0 };

const clamp = (value: number, min: number, max: number) =>
	Math.min(max, Math.max(min, value));

/** As large as fits; a small picture keeps its own size. */
export function fitted(picture: Size, screen: Size): Size {
	const scale = Math.min(
		1,
		screen.width / picture.width,
		screen.height / picture.height,
	);
	return { width: picture.width * scale, height: picture.height * scale };
}

/** Far enough for its own dots, twice as large, and to fill the screen. */
export const mostZoom = (picture: Size, shown: Size, screen: Size) =>
	Math.max(
		4,
		(picture.width / shown.width) * 2,
		screen.width / shown.width,
		screen.height / shown.height,
	);

/**
 * What a double tap zooms to: as wide as the screen, so that a long screenshot
 * can be read, or as high for a panorama; and noticeably larger in any case.
 */
export const tapZoom = (shown: Size, screen: Size, most: number) =>
	Math.min(
		most,
		Math.max(2, screen.width / shown.width, screen.height / shown.height),
	);

/** How far the picture can be off the middle without showing what is beside it. */
export const reach = (shown: Size, screen: Size, zoom: number): Point => ({
	x: Math.max(0, (shown.width * zoom - screen.width) / 2),
	y: Math.max(0, (shown.height * zoom - screen.height) / 2),
});

/** `zoom` the picture and keep under `at` what is there. */
export function zoomAt(view: View, at: Point, zoom: number): View {
	const grown = zoom / view.zoom;
	return {
		zoom,
		x: at.x - (at.x - view.x) * grown,
		y: at.y - (at.y - view.y) * grown,
	};
}

/** Back to where it may rest. */
export function settled(
	view: View,
	shown: Size,
	screen: Size,
	most: number,
	at: Point = { x: 0, y: 0 },
): View {
	const zoom = clamp(view.zoom, 1, most);
	const next = zoom === view.zoom ? view : zoomAt(view, at, zoom);
	const { x, y } = reach(shown, screen, zoom);
	return { zoom, x: clamp(next.x, -x, x), y: clamp(next.y, -y, y) };
}

/** Past the limit it follows the finger a third of the way. */
export const elastic = (value: number, limit: number) =>
	Math.abs(value) <= limit
		? value
		: Math.sign(value) * (limit + (Math.abs(value) - limit) / 3);
