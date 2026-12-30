import type { Bytes } from "./bytes";

/** Those that are drawn in a smaller form. WebP is small already, and twice is worse. */
const HEAVY = /^image\/(png|jpe?g|bmp|avif)$/;
const FROM_BYTES = 50 * 1024;
/** Less than that is not worth losing anything for. */
const WORTH = 0.9;
const QUALITY = 0.85;
/** More pixels than that phones do not draw. */
const MOST_PIXELS = 16_000_000;

/** Animated ones say so near the start: `acTL` in a PNG, `avis` in an AVIF. */
const moves = (bytes: Bytes) =>
	/acTL|ftypavis/.test(String.fromCharCode(...bytes.subarray(0, 4096)));

const encode = (canvas: HTMLCanvasElement, type: string) =>
	new Promise<Blob | null>((done) =>
		canvas.toBlob(
			// A browser that cannot write `type` answers with a PNG.
			(blob) => done(blob?.type === type ? blob : null),
			type,
			QUALITY,
		),
	);

function isOpaque(context: CanvasRenderingContext2D) {
	const { width, height } = context.canvas;
	const { data } = context.getImageData(0, 0, width, height);
	for (let at = 3; at < data.length; at += 4) if (data[at] < 255) return false;
	return true;
}

/**
 * A picture as WebP, where that is clearly smaller; else as it was. Browsers
 * that cannot write WebP (Safari) make a JPEG of a PNG without transparency.
 */
export async function shrink(
	type: string,
	bytes: Bytes,
): Promise<{ type: string; bytes: Bytes }> {
	const same = { type, bytes };
	if (!HEAVY.test(type) || bytes.length < FROM_BYTES || moves(bytes))
		return same;
	try {
		const bitmap = await createImageBitmap(new Blob([bytes], { type }), {
			imageOrientation: "from-image",
		});
		const { width, height } = bitmap;
		const canvas = document.createElement("canvas");
		if (width * height <= MOST_PIXELS) Object.assign(canvas, { width, height });
		const context = canvas.getContext("2d");
		if (!context || canvas.width !== width || canvas.height !== height) {
			bitmap.close();
			return same;
		}
		context.drawImage(bitmap, 0, 0);
		bitmap.close();
		const small =
			(await encode(canvas, "image/webp")) ??
			(type === "image/png" && isOpaque(context)
				? await encode(canvas, "image/jpeg")
				: null);
		if (!small || small.size > bytes.length * WORTH) return same;
		return {
			type: small.type,
			bytes: new Uint8Array(await small.arrayBuffer()),
		};
	} catch {
		// It cannot be read here: others may be able to.
		return same;
	}
}
