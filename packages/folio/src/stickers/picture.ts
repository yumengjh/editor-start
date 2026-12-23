/** Opening pictures for the sticker screen, and saving what was made of them. */

import { animated, encode } from "../ui/fileData";
import { Cutout, visibleArea } from "./cutout";
import { type Area, changeGif, type Gif, isGif, readGif } from "./gif";

export type Shape = "free" | "square" | "circle";
/** The longest side of what is saved; 0 keeps the picture's own. */
export type Size = 128 | 240 | 0;

export interface Draft {
	id: number;
	file: File;
	name: string;
	/** `fixed`: animated in a way that cannot be written again, so saved as it is. */
	kind: "still" | "gif" | "fixed";
	/** Of the canvas; a large photo is worked on at a smaller size. */
	width: number;
	height: number;
	shrunk: boolean;
	/** What is on the screen: the picture with its cut-out. */
	canvas: HTMLCanvasElement;
	gif?: Gif;
	/** Made when it is first needed: it holds every dot. */
	cutout?: Cutout;
	crop: Area;
	shape: Shape;
}

/** Enough for a sticker, and a phone can still undo steps on it. */
const WORK = 1600;
/** Used again as they are when nothing was changed. JPEGs carry where they were taken. */
const KEEP = /^image\/(png|webp|gif|svg\+xml)$/;

let count = 0;

function sized(width: number, height: number) {
	const canvas = document.createElement("canvas");
	canvas.width = Math.max(1, Math.round(width));
	canvas.height = Math.max(1, Math.round(height));
	const context = canvas.getContext("2d");
	if (!context) throw new Error("no canvas");
	context.imageSmoothingQuality = "high";
	return { canvas, context };
}

/** Turned the way it was photographed: `<img>` does that by itself. */
function load(file: Blob): Promise<HTMLImageElement> {
	return new Promise((resolve, reject) => {
		const url = URL.createObjectURL(file);
		const image = new Image();
		image.onload = () => {
			// Drawn before the address goes: some browsers read the file late.
			const done = () => {
				URL.revokeObjectURL(url);
				resolve(image);
			};
			image.decode ? image.decode().then(done, done) : done();
		};
		image.onerror = () => {
			URL.revokeObjectURL(url);
			reject(new Error("the picture cannot be read"));
		};
		image.src = url;
	});
}

export const wholeArea = (d: Pick<Draft, "width" | "height">): Area => ({
	x: 0,
	y: 0,
	width: d.width,
	height: d.height,
});
const same = (a: Area, b: Area) =>
	a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height;

export async function openPicture(file: File): Promise<Draft> {
	const base = {
		id: ++count,
		file,
		name: file.name.replace(/\.\w{1,5}$/, ""),
		shape: "free" as Shape,
	};
	const head = new Uint8Array(await file.slice(0, 6).arrayBuffer());
	if (isGif(head)) {
		try {
			const gif = readGif(new Uint8Array(await file.arrayBuffer()));
			const { width, height } = gif;
			const { canvas, context } = sized(width, height);
			const first = gif.frames().next().value;
			if (first)
				context.putImageData(
					new ImageData(new Uint8ClampedArray(first.rgba), width, height),
					0,
					0,
				);
			const size = { width, height };
			return {
				...base,
				...size,
				// One frame is a still picture, and can be cut out.
				kind: gif.count > 1 ? "gif" : "still",
				shrunk: false,
				canvas,
				gif: gif.count > 1 ? gif : undefined,
				crop: wholeArea(size),
			};
		} catch (error) {
			// The browser may know better; then it is saved as it is.
			console.warn("Folio: this GIF can only be saved as it is", error);
		}
	}
	const image = await load(file);
	// A vector without a size of its own.
	const fullWidth = image.naturalWidth || 512;
	const fullHeight = image.naturalHeight || 512;
	const scale = Math.min(1, WORK / Math.max(fullWidth, fullHeight));
	const { canvas, context } = sized(fullWidth * scale, fullHeight * scale);
	context.drawImage(image, 0, 0, canvas.width, canvas.height);
	const { width, height } = canvas;
	const fixed = isGif(head) || (await animated(file));
	const trimmed = fixed
		? null
		: visibleArea({
				width,
				height,
				rgba: context.getImageData(0, 0, width, height).data,
			});
	return {
		...base,
		kind: fixed ? "fixed" : "still",
		width,
		height,
		shrunk: scale < 1,
		canvas,
		crop: trimmed ?? { x: 0, y: 0, width, height },
	};
}

/** The cut-out of a draft, with the dots it works on. */
export function cutoutOf(draft: Draft): Cutout {
	draft.cutout ??= new Cutout({
		width: draft.width,
		height: draft.height,
		rgba: contextOf(draft).getImageData(0, 0, draft.width, draft.height).data,
	});
	return draft.cutout;
}
function contextOf({ canvas }: Draft) {
	const context = canvas.getContext("2d");
	if (!context) throw new Error("no canvas");
	return context;
}

/** Show a change of the cut-out. */
export function repaint(draft: Draft, area: Area | null) {
	if (!area || !draft.cutout) return;
	const { area: at, rgba } = draft.cutout.paint(area);
	contextOf(draft).putImageData(
		new ImageData(rgba, at.width, at.height),
		at.x,
		at.y,
	);
}

/**
 * Give a subject cut out by the host to the cut-out, to go on by hand. It may
 * come back smaller, but not trimmed: then nobody knows where it belongs.
 * Says whether there is anything in it.
 */
export async function applySubject(draft: Draft, subject: Blob) {
	const image = await load(subject);
	const { width, height } = draft;
	const across = image.width / width;
	const down = image.height / height;
	// A picture made smaller is rounded to whole pixels.
	if (Math.abs(across - down) * Math.min(width, height) > 2)
		throw new Error(
			`the subject is ${image.width}×${image.height}, not in the proportions of ${width}×${height}`,
		);
	const { context } = sized(width, height);
	context.drawImage(image, 0, 0, width, height);
	const { data } = context.getImageData(0, 0, width, height);
	if (!visibleArea({ width, height, rgba: data })) return false;
	repaint(draft, cutoutOf(draft).apply(data));
	return true;
}

/** The picture without its cut-out, for whoever finds the subject. */
export function originalOf(draft: Draft): Promise<Blob> {
	const { width, height } = draft;
	const { canvas, context } = sized(width, height);
	const data = context.createImageData(width, height);
	data.data.set(cutoutOf(draft).picture.rgba);
	context.putImageData(data, 0, 0);
	return new Promise((resolve, reject) =>
		canvas.toBlob(
			(blob) => (blob ? resolve(blob) : reject(new Error("no picture"))),
			"image/png",
		),
	);
}

/**
 * The part that is saved: the crop, without the edges that were cut out. They
 * would make the sticker small in a large, empty frame. A square or a circle
 * was chosen as such, and stays.
 */
function savedArea(draft: Draft): Area {
	const { crop, shape } = draft;
	if (shape !== "free" || !draft.cutout?.used) return crop;
	const { x, y, width, height } = crop;
	const { data } = contextOf(draft).getImageData(x, y, width, height);
	const seen = visibleArea({ width, height, rgba: data });
	return seen ? { ...seen, x: seen.x + x, y: seen.y + y } : crop;
}

/** How large it is saved. */
export function savedSize(draft: Draft, size: Size, crop = savedArea(draft)) {
	const scale = size
		? Math.min(1, size / Math.max(crop.width, crop.height))
		: 1;
	return {
		width: Math.max(1, Math.round(crop.width * scale)),
		height: Math.max(1, Math.round(crop.height * scale)),
	};
}

const EXTENSION: Record<string, string> = {
	"image/jpeg": "jpg",
	"image/svg+xml": "svg",
};
function named({ name, file }: Draft, blob: Blob) {
	const extension = EXTENSION[blob.type] ?? blob.type.replace("image/", "");
	const base = name.trim() || file.name.replace(/\.\w{1,5}$/, "") || "sticker";
	return new File([blob], `${base}.${extension}`, { type: blob.type });
}

export async function savePicture(
	draft: Draft,
	size: Size,
	onProgress?: (share: number) => void,
	signal?: AbortSignal,
): Promise<File> {
	const { file, kind, shape, canvas } = draft;
	const crop = savedArea(draft);
	const { width, height } = savedSize(draft, size, crop);
	const cut = Boolean(draft.cutout?.used);
	const uncut = !cut && shape !== "circle" && same(crop, wholeArea(draft));
	const smaller = draft.shrunk || width < crop.width || height < crop.height;
	if (kind === "fixed" || (uncut && !smaller && KEEP.test(file.type)))
		return named(draft, file);
	let blob: Blob | null;
	if (draft.gif) {
		const bytes = await changeGif(
			draft.gif,
			{ area: crop, width, height, round: shape === "circle" },
			onProgress,
			signal,
		);
		blob = new Blob([bytes as BlobPart], { type: "image/gif" });
	} else {
		// By halves: a single large step leaves out most of the dots.
		let from: HTMLCanvasElement = canvas;
		let area = crop;
		while (area.width > width * 2 && area.height > height * 2) {
			const half = sized(area.width / 2, area.height / 2);
			half.context.drawImage(
				from,
				area.x,
				area.y,
				area.width,
				area.height,
				0,
				0,
				half.canvas.width,
				half.canvas.height,
			);
			from = half.canvas;
			area = wholeArea(half.canvas);
		}
		const { canvas: out, context } = sized(width, height);
		if (shape === "circle") {
			context.beginPath();
			context.ellipse(
				width / 2,
				height / 2,
				width / 2,
				height / 2,
				0,
				0,
				Math.PI * 2,
			);
			context.clip();
		}
		context.drawImage(
			from,
			area.x,
			area.y,
			area.width,
			area.height,
			0,
			0,
			width,
			height,
		);
		const { data } = context.getImageData(0, 0, width, height);
		let clear = false;
		for (let i = 3; i < data.length && !clear; i += 4) clear = data[i] < 255;
		blob =
			(await encode(out, "image/webp", 0.86)) ??
			(clear
				? await encode(out, "image/png", 1)
				: await encode(out, "image/jpeg", 0.88));
		if (!blob) throw new Error("the picture cannot be written");
	}
	// Made smaller, and yet more bytes: then the original is the better one.
	if (uncut && KEEP.test(file.type) && blob.size >= file.size)
		return named(draft, file);
	return named(draft, blob);
}
