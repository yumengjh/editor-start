/** Turning files into data URLs, and shrinking images before that. */

export interface ImageCompression {
	/** Longest side in pixels; larger images are scaled down. Default 2048. */
	maxSize?: number;
	/** Quality from 0 to 1 for WebP and JPEG. Default 0.85. */
	quality?: number;
	/** Images smaller than this many bytes that fit `maxSize` are kept. Default 300 KB. */
	minBytes?: number;
}

/** An attachment's bytes, typed so that browsers download them and never render them. */
export async function readAttachment(file: File): Promise<string> {
	const url = await readDataUrl(file);
	return `data:application/octet-stream;base64,${url.slice(url.indexOf(",") + 1)}`;
}

export function readDataUrl(file: File): Promise<string> {
	return new Promise((resolve, reject) => {
		const reader = new FileReader();
		reader.onload = () => resolve(String(reader.result));
		reader.onerror = () => reject(reader.error);
		reader.readAsDataURL(file);
	});
}

const COMPRESSIBLE = /^image\/(png|jpeg|webp|bmp|avif)$/;

/** Animated PNG and WebP name their animation chunk near the start. */
export async function animated(file: File): Promise<boolean> {
	if (!/png|webp/.test(file.type)) return false;
	const head = new Uint8Array(await file.slice(0, 4096).arrayBuffer());
	const text = String.fromCharCode(...head);
	return text.includes("acTL") || text.includes("ANIM");
}

export const encode = (
	canvas: HTMLCanvasElement,
	type: string,
	quality: number,
) =>
	new Promise<Blob | null>((resolve) =>
		canvas.toBlob(
			// A browser that cannot write `type` answers with a PNG.
			(blob) => resolve(blob?.type === type ? blob : null),
			type,
			quality,
		),
	);

/**
 * A smaller version of a large image, or the file itself when it is already
 * small, animated, a vector, or would not get smaller.
 */
export async function compressImage(
	file: File,
	options: ImageCompression = {},
): Promise<File> {
	const { maxSize = 2048, quality = 0.85, minBytes = 300 * 1024 } = options;
	if (!COMPRESSIBLE.test(file.type) || (await animated(file))) return file;
	try {
		const bitmap = await createImageBitmap(file, {
			imageOrientation: "from-image",
		});
		const scale = Math.min(1, maxSize / Math.max(bitmap.width, bitmap.height));
		if (scale === 1 && file.size < minBytes) {
			bitmap.close();
			return file;
		}
		const canvas = document.createElement("canvas");
		canvas.width = Math.max(1, Math.round(bitmap.width * scale));
		canvas.height = Math.max(1, Math.round(bitmap.height * scale));
		canvas
			.getContext("2d")
			?.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
		bitmap.close();
		// JPEG has no transparency, so only photos that were JPEG fall back to it.
		const blob =
			(await encode(canvas, "image/webp", quality)) ??
			(await encode(
				canvas,
				file.type === "image/jpeg" ? "image/jpeg" : "image/png",
				quality,
			));
		if (!blob || blob.size >= file.size) return file;
		const extension = blob.type.slice("image/".length).replace("jpeg", "jpg");
		return new File([blob], file.name.replace(/(\.\w+)?$/, `.${extension}`), {
			type: blob.type,
		});
	} catch {
		// Undecodable here: keep the original.
		return file;
	}
}
