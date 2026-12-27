/** The pictures and files that are in a document, for a model. */
import type { DocBlock } from "../types";
import { clip, NOTE_LIMIT } from "./context";
import type { Picture } from "./host";
import { smaller } from "./pictures";
import type { Connection } from "./types";

/** What models can look at. The base64 of it, as services refuse larger ones. */
const PICTURES = ["image/png", "image/jpeg", "image/gif", "image/webp"];
const MOST_PICTURE = 5 << 20;
/** One that a model writes itself. The same as for agents outside. */
const MOST_ADDED = 700 << 10;
const SHOWN = [...PICTURES, "image/svg+xml"];

/** Where the files of a block are: a board has several. */
export function* sources(value: unknown): Generator<string> {
	if (Array.isArray(value)) {
		for (const item of value) yield* sources(item);
	} else if (value && typeof value === "object") {
		for (const [key, item] of Object.entries(value)) {
			if (key === "src" && typeof item === "string" && item.trim()) yield item;
			else yield* sources(item);
		}
	}
}
export const filesOf = (block: DocBlock): string[] =>
	block.type === "code" ? [] : [...sources(block.props)];

export function listFiles(blocks: DocBlock[]) {
	return blocks.flatMap((block) =>
		filesOf(block).map((_, index) => {
			const { size } = block.props;
			const said = ["name", "alt", "caption"].flatMap((key) => {
				const text = block.props[key];
				return typeof text === "string" && text ? [[key, clip(text, 200)]] : [];
			});
			return {
				block: block.id,
				index,
				kind: block.type,
				...(Object.fromEntries(said) as Record<string, string>),
				...(typeof size === "number" && { size }),
			};
		}),
	);
}

/**
 * Whether a model can look at pictures: as the user says, or by its name. A service that gets one
 * for a model that cannot refuses all of it: only those that are known to.
 */
export function seesPictures({ format, model, sees }: Connection): boolean {
	if (sees !== undefined) return sees;
	const claude = /claude-(?:3|(?:opus|sonnet|haiku)-[4-9]|fable|mythos)/i.test(
		model,
	);
	const gemini =
		/gemini-(?:1\.5|[2-9]|(?:flash|pro)[-\w]*latest)/i.test(model) &&
		!/embedding|tts/i.test(model);
	if (format === "anthropic") return claude;
	if (format === "gemini") return gemini;
	return (
		claude ||
		gemini ||
		/(?:^|\/)(?:gpt-(?:4o|4\.1|4-turbo|[5-9])|o[134](?!-mini)|o4-mini|chat-latest|kimi-k2[.-][5-9]|grok-4)/i.test(
			model,
		) ||
		/(?:^|[/\d_-])(?:vl|vision|omni|pixtral|llava)(?:[-_.\d]|$)|glm-\d(?:\.\d+)?v/i.test(
			model,
		)
	);
}

export const UNSEEN =
	"The model you are only reads text, and cannot look at pictures. Say so to the user in one sentence, and that a model that can look at pictures can be chosen at the top of the conversation; if this one can after all, that is to be said in its settings. Do not guess what is to be seen.";

function decoded(src: string): Blob {
	const comma = src.indexOf(",");
	const head = src.slice(5, comma);
	const data = src.slice(comma + 1);
	const bytes = /;base64$/i.test(head)
		? Uint8Array.from(atob(data.trim()), (char) => char.charCodeAt(0))
		: new TextEncoder().encode(decodeURIComponent(data));
	return new Blob([bytes], { type: head.split(";")[0] || "text/plain" });
}

/** Only what is in the document or of this site: a document is no reason to ask others. */
async function opened(src: string, signal: AbortSignal): Promise<Blob | null> {
	if (/^data:/i.test(src)) return src.includes(",") ? decoded(src) : null;
	const page = globalThis.location?.href;
	if (!page) return null;
	const url = new URL(src, page);
	if (url.protocol !== "blob:" && url.origin !== new URL(page).origin)
		return null;
	const response = await fetch(url, { signal, redirect: "error" });
	return response.ok ? response.blob() : null;
}

function base64Of(bytes: Uint8Array): string {
	let text = "";
	for (let at = 0; at < bytes.length; at += 0x8000)
		text += String.fromCharCode(...bytes.subarray(at, at + 0x8000));
	return btoa(text);
}

export async function getFile(
	src: string,
	sees: boolean,
	signal: AbortSignal,
): Promise<
	| {
			about: Record<string, unknown>;
			picture?: Picture;
			/** It is one, and this model cannot look at it. */
			unseen?: boolean;
	  }
	| string
> {
	let file: Blob | null = null;
	try {
		file = await opened(src, signal);
	} catch {
		signal.throwIfAborted();
	}
	if (!file)
		return "This file cannot be opened from here. Say so to the user; do not guess what is in it.";
	const type = file.type.split(";")[0].trim().toLowerCase();
	const about = { type, size: file.size };
	if (PICTURES.includes(type)) {
		if (!sees)
			return {
				about: {
					...about,
					note: UNSEEN,
				},
				unseen: true,
			};
		const base64 = base64Of(new Uint8Array(await file.arrayBuffer()));
		const whole = { mime: type, base64 };
		// Photos of a phone are larger than services take.
		const picture = base64.length > MOST_PICTURE ? await smaller(whole) : whole;
		if (picture.base64.length > MOST_PICTURE)
			return "This picture is too large to be shown. That is not supported yet, but being worked on.";
		return { about, picture };
	}
	if (/^text\/|^application\/(?:json|xml)$|^image\/svg\+xml$/.test(type)) {
		const words = await file.text();
		const content = clip(words, NOTE_LIMIT);
		return {
			about: { ...about, content, whole: content.length === words.length },
		};
	}
	return {
		about: {
			...about,
			note:
				type === "application/pdf"
					? "PDFs cannot be read yet, this is being worked on. Say so to the user; do not guess what is in it."
					: "The content of this kind of file cannot be shown.",
		},
	};
}

/** The block for a new file, or what is wrong with it. */
export function fileBlock(
	id: string,
	args: { name: string; type: string; text?: string; base64?: string },
): DocBlock | string {
	const { name, text, base64 } = args;
	const type = args.type.toLowerCase();
	if (!/^[\w.+-]+\/[\w.+-]+$/.test(type))
		return "`type` has to be a media type such as image/png.";
	if ((text === undefined) === (base64 === undefined))
		return "Give the file as `text` or as `base64`: one of the two.";
	let bytes: Uint8Array;
	try {
		bytes =
			text !== undefined
				? new TextEncoder().encode(text)
				: Uint8Array.from(atob((base64 as string).trim()), (char) =>
						char.charCodeAt(0),
					);
	} catch {
		return "`base64` is not valid.";
	}
	if (bytes.length > MOST_ADDED)
		return "Files this large are not supported yet, but being worked on. The user can add it in the application.";
	const src = `data:${type};base64,${base64Of(bytes)}`;
	return SHOWN.includes(type)
		? { id, type: "image", props: { src, alt: name } }
		: { id, type: "attachment", props: { src, name, size: bytes.length } };
}
