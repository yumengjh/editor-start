/** Has pictures made, by a model for that. */
import type { Cut } from "@yumg/yueditor/edit";
import { connectionBase } from "./connect";
import { explain, plainFetch } from "./fetch";
import type { Made, Picture } from "./host";
import type { Connection } from "./types";
import { WebError } from "./web";

export const SHAPES = ["square", "wide", "tall"] as const;
export type Shape = (typeof SHAPES)[number];

/** What is kept in a document should be no larger than this, as base64. */
const MOST = 900_000;
const WAIT_MS = 240_000;

const RATIO: Record<Shape, string> = {
	square: "1:1",
	wide: "3:2",
	tall: "2:3",
};
const SIZES: Record<string, Record<Shape, string>> = {
	siliconflow: { square: "1024x1024", wide: "1536x1024", tall: "1024x1536" },
	ark: { square: "2048x2048", wide: "2496x1664", tall: "1664x2496" },
	other: { square: "1024x1024", wide: "1536x1024", tall: "1024x1536" },
};

const at = (value: unknown, ...path: (string | number)[]): unknown => {
	let found = value;
	for (const key of path)
		found = (found as Record<string, unknown> | null | undefined)?.[key];
	return found;
};
const dataOf = (url: unknown): Picture | null => {
	const parts =
		typeof url === "string"
			? /^data:(image\/[\w.+-]+);base64,(.+)$/s.exec(url)
			: null;
	return parts && { mime: parts[1], base64: parts[2] };
};
const bytesOf = ({ base64 }: Picture) =>
	Uint8Array.from(atob(base64), (char) => char.charCodeAt(0));

async function base64Of(blob: Blob): Promise<string> {
	const bytes = new Uint8Array(await blob.arrayBuffer());
	let text = "";
	for (let i = 0; i < bytes.length; i += 0x8000)
		text += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
	return btoa(text);
}

/** Whether the browser can show what is there, also where it may not read it. */
function shows(url: string, signal: AbortSignal): Promise<boolean> {
	if (typeof Image !== "function" || !/^https?:/i.test(url))
		return Promise.resolve(false);
	return new Promise((resolve, reject) => {
		const image = new Image();
		const stop = () => {
			image.src = "";
			reject(signal.reason);
		};
		const end = (good: boolean) => () => {
			signal.removeEventListener("abort", stop);
			resolve(good);
		};
		image.onload = end(true);
		image.onerror = end(false);
		image.referrerPolicy = "no-referrer";
		if (signal.aborted) return stop();
		signal.addEventListener("abort", stop, { once: true });
		image.src = url;
	});
}

/** `from`: a picture that is to be changed. */
export async function makePicture(
	connection: Connection,
	{ prompt, shape, from }: { prompt: string; shape: Shape; from?: Picture },
	signal: AbortSignal,
): Promise<Made> {
	const { format, service, key, model, name: by } = connection;
	const base = connectionBase(connection);
	const wait = AbortSignal.timeout(
		connection.timeout ? connection.timeout * 1000 : WAIT_MS,
	);
	const either = AbortSignal.any([signal, wait]);
	const send = async (
		url: string,
		headers: Record<string, string>,
		body: unknown,
	) => {
		let response: Response;
		try {
			response = await plainFetch()(url, {
				method: "POST",
				headers:
					body instanceof FormData
						? headers
						: { "content-type": "application/json", ...headers },
				body: body instanceof FormData ? body : JSON.stringify(body),
				signal: either,
				redirect: "error",
			});
		} catch (error) {
			signal.throwIfAborted();
			throw new WebError(wait.aborted ? "timeout" : explain(error), by);
		}
		const answer: unknown = await response.json().catch(() => {
			signal.throwIfAborted();
			if (wait.aborted) throw new WebError("timeout", by);
			return null;
		});
		if (!response.ok)
			throw new WebError(explain(at(answer, "error") ?? answer, response), by);
		return answer;
	};
	const bearer = { authorization: `Bearer ${key}` };
	const none = () => new WebError("model", by);

	if (format === "gemini") {
		const answer = await send(
			`${base}/models/${encodeURIComponent(model.replace(/^models\//, ""))}:generateContent`,
			{ "x-goog-api-key": key },
			{
				contents: [
					{
						role: "user",
						parts: [
							...(from
								? [{ inlineData: { mimeType: from.mime, data: from.base64 } }]
								: []),
							{ text: prompt },
						],
					},
				],
				generationConfig: {
					responseModalities: ["TEXT", "IMAGE"],
					imageConfig: { aspectRatio: RATIO[shape] },
				},
			},
		);
		const parts = at(answer, "candidates", 0, "content", "parts");
		for (const part of Array.isArray(parts) ? parts : []) {
			const data = at(part, "inlineData", "data");
			const mime = at(part, "inlineData", "mimeType");
			if (typeof data === "string")
				return { mime: String(mime ?? "image/png"), base64: data };
		}
		throw none();
	}
	if (service === "openrouter") {
		const answer = await send(`${base}/chat/completions`, bearer, {
			model,
			modalities: ["image", "text"],
			image_config: { aspect_ratio: RATIO[shape] },
			messages: [
				{
					role: "user",
					content: [
						{ type: "text", text: prompt },
						...(from
							? [
									{
										type: "image_url",
										image_url: {
											url: `data:${from.mime};base64,${from.base64}`,
										},
									},
								]
							: []),
					],
				},
			],
		});
		const picture = dataOf(
			at(answer, "choices", 0, "message", "images", 0, "image_url", "url"),
		);
		if (!picture) throw none();
		return picture;
	}

	const size = (SIZES[service] ?? SIZES.other)[shape];
	const picture = from && `data:${from.mime};base64,${from.base64}`;
	let answer: unknown;
	if (service === "xai")
		// It wants JSON for both: https://docs.x.ai/developers/model-capabilities/images/editing
		answer = await send(
			`${base}/images/${from ? "edits" : "generations"}`,
			bearer,
			{
				model,
				prompt,
				aspect_ratio: RATIO[shape],
				response_format: "b64_json",
				...(picture && { image: { url: picture, type: "image_url" } }),
			},
		);
	else if (service === "siliconflow")
		// Those that change a picture do not take a size there.
		answer = await send(`${base}/images/generations`, bearer, {
			model,
			prompt,
			...(picture ? { image: picture } : { image_size: size }),
		});
	else if (service === "ark")
		answer = await send(`${base}/images/generations`, bearer, {
			model,
			prompt,
			size,
			response_format: "b64_json",
			watermark: false,
			...(picture && { image: picture }),
		});
	else if (from) {
		const form = new FormData();
		form.set("model", model);
		form.set("prompt", prompt);
		form.set("size", size);
		form.set(
			"image",
			new Blob([bytesOf(from)], { type: from.mime }),
			`picture.${from.mime.split("/")[1]}`,
		);
		answer = await send(`${base}/images/edits`, bearer, form);
	} else
		answer = await send(`${base}/images/generations`, bearer, {
			model,
			prompt,
			size,
		});
	const first = at(answer, "data", 0) ?? at(answer, "images", 0);
	const data = at(first, "b64_json");
	if (typeof data === "string") {
		const kind = at(answer, "output_format");
		return {
			// PNG and WebP say in their first letters what they are.
			mime: data.startsWith("/9j/")
				? "image/jpeg"
				: data.startsWith("UklGR")
					? "image/webp"
					: `image/${typeof kind === "string" ? kind : "png"}`,
			base64: data,
		};
	}
	const url = at(first, "url");
	const inside = dataOf(url);
	if (inside) return inside;
	if (typeof url !== "string") throw none();
	try {
		const response = await fetch(url, {
			signal: either,
			credentials: "omit",
			referrerPolicy: "no-referrer",
		});
		if (!response.ok) throw new TypeError("Failed to fetch");
		const blob = await response.blob();
		return {
			mime: blob.type.startsWith("image/") ? blob.type : "image/png",
			base64: await base64Of(blob),
		};
	} catch (error) {
		signal.throwIfAborted();
		const failure = wait.aborted ? "timeout" : explain(error);
		// Many keep pictures at an address that no page may read. It is made and
		// paid for, and can be seen: better linked to than lost.
		if (failure === "cors") {
			const seen = await shows(url, either).catch(() => {
				signal.throwIfAborted();
				throw new WebError("timeout", by);
			});
			if (seen) return { url };
			throw new WebError("picture", by);
		}
		throw new WebError(failure, by);
	}
}

/** Cut by the editor; as it is, unless it is too large for a document. */
export async function cropPicture(
	crop: (src: string, cut: Cut) => Promise<File>,
	src: string,
	cut: Cut,
	signal: AbortSignal,
): Promise<Picture | string> {
	try {
		const file = await crop(src, cut);
		signal.throwIfAborted();
		const picture = { mime: file.type, base64: await base64Of(file) };
		return picture.base64.length > MOST ? await smaller(picture) : picture;
	} catch (error) {
		signal.throwIfAborted();
		const { reason, message } = error as { reason?: string; message?: string };
		if (reason === "cut" && message) return message;
		if (reason === "fixed")
			return "This is a GIF or a drawing (SVG). Those cannot be cut, turned or mirrored: say so to the user.";
		if (reason === "unreadable")
			return "This picture is on another site that does not let it be read, or is damaged, so it cannot be cut. Say so to the user: they can download it and put it in again.";
		return "The picture could not be cut.";
	}
}

/** Small enough for a document; as it is where it cannot be made smaller. */
export async function smaller(picture: Picture): Promise<Picture> {
	if (
		picture.base64.length <= MOST / 3 ||
		typeof createImageBitmap !== "function"
	)
		return picture;
	try {
		const bitmap = await createImageBitmap(
			new Blob([bytesOf(picture)], { type: picture.mime }),
		);
		const canvas = document.createElement("canvas");
		for (const [edge, quality] of [
			[1600, 0.88],
			[1280, 0.8],
			[1024, 0.7],
		]) {
			const scale = Math.min(1, edge / Math.max(bitmap.width, bitmap.height));
			canvas.width = Math.round(bitmap.width * scale);
			canvas.height = Math.round(bitmap.height * scale);
			canvas
				.getContext("2d")
				?.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
			// Where there is no WebP it is a PNG, and larger: that is seen below.
			const made = dataOf(canvas.toDataURL("image/webp", quality));
			if (made && made.base64.length <= MOST) {
				bitmap.close();
				return made.base64.length < picture.base64.length ? made : picture;
			}
		}
		bitmap.close();
	} catch {
		// It is shown as it came.
	}
	return picture;
}
