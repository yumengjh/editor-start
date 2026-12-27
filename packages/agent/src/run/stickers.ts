/** The stickers of the user, for a model: by their names, or to look at. */
import { isNameless } from "@yumg/yueditor/edit";
import type { AgentEditor } from "../editor";
import type { Picture } from "./host";

export interface Sticker {
	id: string;
	src: string;
	name: string;
	pack: string;
}

export interface Stickers {
	/** As they are now, pack by pack. */
	all(): Promise<Sticker[]>;
	/** Small, and as a kind of picture that models know; null: it cannot be read. */
	look(sticker: Sticker, signal: AbortSignal): Promise<Picture | null>;
	/** The document's own copy, with its proportions. */
	copy(
		sticker: Sticker,
		signal: AbortSignal,
	): Promise<{ src: string; ratio?: number } | null>;
	/** Only where the application can keep a name. */
	rename?(id: string, name: string): Promise<void>;
}

/** Dots of the longer side that a model gets: enough to tell what it is. */
const EDGE = 384;
/** White and black drawings are both seen on it. */
const BEHIND = "#c8c8c8";
/** Only valid on this page, or too long to be an address. */
const LOCAL = /^(?:data|blob):/i;

function loaded(src: string, signal: AbortSignal) {
	return new Promise<HTMLImageElement | null>((resolve, reject) => {
		if (typeof Image !== "function") return resolve(null);
		const image = new Image();
		const stop = () => {
			image.src = "";
			reject(signal.reason);
		};
		const end = (found: HTMLImageElement | null) => () => {
			signal.removeEventListener("abort", stop);
			resolve(found);
		};
		image.onload = end(image);
		image.onerror = end(null);
		// Else a canvas with it cannot be read any more.
		if (/^https?:/i.test(src)) image.crossOrigin = "anonymous";
		if (signal.aborted) return stop();
		signal.addEventListener("abort", stop, { once: true });
		image.src = src;
	});
}

/** A picture for a model to see, no larger than it needs. */
export async function lookAt(
	src: string,
	signal: AbortSignal,
	edge = EDGE,
): Promise<Picture | null> {
	const image = await loaded(src, signal);
	if (!image) return null;
	// Drawings may have no size of their own.
	const width = image.naturalWidth || edge;
	const height = image.naturalHeight || edge;
	const isDrawing = /^data:image\/svg|\.svg(?:[?#]|$)/i.test(src);
	const scale = edge / Math.max(width, height);
	const canvas = document.createElement("canvas");
	const by = isDrawing ? scale : Math.min(1, scale);
	canvas.width = Math.max(1, Math.round(width * by));
	canvas.height = Math.max(1, Math.round(height * by));
	const context = canvas.getContext("2d");
	if (!context) return null;
	context.fillStyle = BEHIND;
	context.fillRect(0, 0, canvas.width, canvas.height);
	context.drawImage(image, 0, 0, canvas.width, canvas.height);
	try {
		const url = canvas.toDataURL("image/jpeg", 0.85);
		return { mime: "image/jpeg", base64: url.slice(url.indexOf(",") + 1) };
	} catch {
		return null;
	}
}

async function dataOf(src: string, signal: AbortSignal) {
	if (/^data:/i.test(src)) return src;
	const blob = await (await fetch(src, { signal })).blob();
	return new Promise<string>((resolve, reject) => {
		const reader = new FileReader();
		reader.onload = () => resolve(reader.result as string);
		reader.onerror = () => reject(reader.error);
		reader.readAsDataURL(blob);
	});
}

export function stickersOf(editor: AgentEditor): Stickers | undefined {
	const from = editor.stickers;
	if (!from) return;
	return {
		async all() {
			const packs = await from.packs();
			return packs.flatMap(({ label, stickers }) =>
				stickers.map(({ id, src, name }) => ({ id, src, name, pack: label })),
			);
		},
		look: ({ src }, signal) => lookAt(src, signal),
		async copy({ src }, signal) {
			const image = await loaded(src, signal);
			const ratio = image
				? image.naturalWidth / image.naturalHeight || undefined
				: undefined;
			try {
				return {
					src: LOCAL.test(src) ? await dataOf(src, signal) : src,
					ratio,
				};
			} catch {
				signal.throwIfAborted();
				return null;
			}
		},
		...(from.rename && {
			rename: async (id: string, name: string) => {
				await from.rename?.(id, name);
			},
		}),
	};
}

/** Those that have all these words, in the name or the pack. */
export function findStickers(
	all: readonly Sticker[],
	{ query = "", unnamed = false }: { query?: string; unnamed?: boolean },
) {
	const words = query.toLowerCase().split(/\s+/).filter(Boolean);
	return all.filter(({ name, pack }) => {
		const text = `${name} ${pack}`.toLowerCase();
		return (
			words.every((word) => text.includes(word)) &&
			(!unnamed || isNameless(name))
		);
	});
}
