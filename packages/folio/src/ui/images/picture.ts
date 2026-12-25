/** Reading a picture of the document, and writing what was made of it. */

import { animated, encode } from "../fileData";
import { type Area, type Bounds, type Pose, posed, poseMatrix } from "./crop";

/** `fixed`: moving or drawn from shapes, which a canvas would take from it. */
export class PictureError extends Error {
	constructor(readonly reason: "fixed" | "unreadable") {
		super(`Folio: the picture is ${reason}`);
	}
}

export interface Picture extends Bounds {
	image: HTMLImageElement;
	type: string;
}

/** iOS draws nothing at all on a canvas with more dots than this. */
const MOST_DOTS = 16_000_000;

/** The bytes at an address. Fails for a site that does not let others read them. */
export async function fetchPicture(src: string): Promise<Blob> {
	const answer = await fetch(src);
	if (!answer.ok) throw new Error(`${answer.status} for the picture`);
	return answer.blob();
}

export async function openPicture(src: string): Promise<Picture> {
	let blob: Blob;
	try {
		blob = await fetchPicture(src);
	} catch {
		throw new PictureError("unreadable");
	}
	if (/svg|gif/.test(blob.type) || (await animated(blob)))
		throw new PictureError("fixed");
	const image = new Image();
	const url = URL.createObjectURL(blob);
	try {
		await new Promise((resolve, reject) => {
			image.onload = resolve;
			image.onerror = reject;
			image.src = url;
		});
		await image.decode?.().catch(() => {});
	} catch {
		URL.revokeObjectURL(url);
		throw new PictureError("unreadable");
	}
	return {
		image,
		type: blob.type,
		width: image.naturalWidth,
		height: image.naturalHeight,
	};
}

/** Its address goes: the picture cannot be drawn any more. */
export const closePicture = ({ image }: Picture) =>
	URL.revokeObjectURL(image.src);

/** Draw `area` of the picture in its pose, filling the canvas. */
export function drawPicture(
	canvas: HTMLCanvasElement,
	picture: Picture,
	pose: Pose,
	area: Area,
) {
	const context = canvas.getContext("2d");
	if (!context) throw new Error("no canvas");
	const x = canvas.width / area.width;
	const y = canvas.height / area.height;
	context.setTransform(1, 0, 0, 1, 0, 0);
	context.clearRect(0, 0, canvas.width, canvas.height);
	context.imageSmoothingQuality = "high";
	context.setTransform(x, 0, 0, y, -area.x * x, -area.y * y);
	context.transform(...poseMatrix(picture, pose));
	context.drawImage(picture.image, 0, 0);
}

/** Whether any dot lets something through; in strips, to need less memory. */
function transparent(canvas: HTMLCanvasElement) {
	const { width, height } = canvas;
	const context = canvas.getContext("2d");
	if (!context) return false;
	const strip = 512;
	for (let top = 0; top < height; top += strip) {
		const { data } = context.getImageData(
			0,
			top,
			width,
			Math.min(strip, height - top),
		);
		for (let i = 3; i < data.length; i += 4) if (data[i] < 255) return true;
	}
	return false;
}

export async function savePicture(
	picture: Picture,
	pose: Pose,
	area: Area,
	name: string,
): Promise<File> {
	const scale = Math.min(1, Math.sqrt(MOST_DOTS / (area.width * area.height)));
	const canvas = document.createElement("canvas");
	canvas.width = Math.max(1, Math.floor(area.width * scale));
	canvas.height = Math.max(1, Math.floor(area.height * scale));
	drawPicture(canvas, picture, pose, area);
	const blob =
		(await encode(canvas, "image/webp", 0.92)) ??
		// JPEG has no transparency.
		(picture.type !== "image/jpeg" && transparent(canvas)
			? await encode(canvas, "image/png", 1)
			: await encode(canvas, "image/jpeg", 0.92));
	if (!blob) throw new Error("the picture cannot be written");
	return new File([blob], `${name}.${extensionOf(blob.type)}`, {
		type: blob.type,
	});
}

export const extensionOf = (type: string) =>
	type
		.replace(/^image\//, "")
		.replace(/\+.*$/, "")
		.replace("jpeg", "jpg") || "png";

/** The whole picture in this pose. */
export const wholeOf = (picture: Bounds, pose: Pose): Area => ({
	x: 0,
	y: 0,
	...posed(picture, pose),
});
