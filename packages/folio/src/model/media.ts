import { escapeHtml, safeHref } from "./inline";

/** Props of an image block. */
export interface ImageProps {
	[key: string]: unknown;
	src: string;
	/** Text for screen readers; also the caption until `caption` is set. */
	alt: string;
	/** Visible caption, once it differs from `alt` ("" for none). */
	caption?: string;
	/** Percent of the content width; the image's own size when left out. */
	width?: number;
	/** Centered when left out. */
	align?: "left" | "right";
}

/** What the host does for the viewer of images and the screen that edits them. */
export interface ImageOptions {
	/**
	 * Save an image, for an app whose web view has no downloads: open the
	 * system's share sheet, for example. Default: a download. An image of a site
	 * that does not let others read it still opens in a new tab.
	 */
	saveFile?(file: File): void | Promise<void>;
	/**
	 * An image covers the screen, to look at or to edit. `close` goes back one
	 * step: for an app whose back button does not reach the page. It says
	 * whether nothing covers the page any more; the user may stay, to keep
	 * changes.
	 */
	onOpen?(close: () => Promise<boolean>): void;
	/** The page is back, however that happened. */
	onClose?(): void;
}

/** Props of an attachment block. */
export interface AttachmentProps {
	[key: string]: unknown;
	src: string;
	name: string;
	/** Bytes, when known. */
	size?: number;
}

const IMAGE_DATA = /^data:image\/[\w.+-]+[;,]/i;
const FILE_DATA = /^data:application\/octet-stream[;,]/i;
const edge = (url: string) => url.slice(0, 80).trimStart();

/** `safeHref` for `<img src>`, where `data:image/…` is safe: images run no scripts. */
export function safeImageSrc(src: string): string {
	return IMAGE_DATA.test(edge(src)) ? src.trim() : safeHref(src);
}

/** `safeHref` for downloads: data URLs only as opaque bytes, which browsers never render. */
export function safeFileHref(src: string): string {
	return FILE_DATA.test(edge(src)) ? src.trim() : safeHref(src);
}

export const imageCaption = (props: ImageProps): string =>
	typeof props.caption === "string" ? props.caption : (props.alt ?? "");

export const imageWidth = (value: unknown): number | undefined =>
	typeof value === "number" && value >= 1 && value <= 100 ? value : undefined;

export const imageAlign = (value: unknown): ImageProps["align"] =>
	value === "left" || value === "right" ? value : undefined;

/** Inline CSS of an image's figure, or "" for the default look. */
export function figureCss(props: ImageProps): string {
	const width = imageWidth(props.width);
	const align = imageAlign(props.align);
	if (width === undefined && !align) return "";
	return [
		width === undefined
			? "width: fit-content; max-width: 100%"
			: `width: ${width}%`,
		`margin-left: ${align === "left" ? "0" : "auto"}`,
		`margin-right: ${align === "right" ? "0" : "auto"}`,
	].join("; ");
}

/** "1.2 MB"; "" when the size is unknown. */
export function formatBytes(size: unknown): string {
	if (typeof size !== "number" || !Number.isFinite(size) || size < 0) return "";
	if (size < 1024) return `${Math.round(size)} B`;
	const units = ["KB", "MB", "GB", "TB"];
	let value = size / 1024;
	let unit = 0;
	while (value >= 1023.5 && unit < units.length - 1) {
		value /= 1024;
		unit++;
	}
	return `${value < 10 ? Math.round(value * 10) / 10 : Math.round(value)} ${units[unit]}`;
}

/** Last path segment of a URL, decoded: a file name for a pasted link. */
export function nameFromUrl(url: string): string {
	if (/^(data|blob):/i.test(url)) return "";
	const path = url
		.replace(/[?#].*$/s, "")
		.replace(/^[a-z][\w+.-]*:\/\/[^/]*/i, "");
	const last = path.split("/").filter(Boolean).pop() ?? "";
	try {
		return decodeURIComponent(last);
	} catch {
		return last;
	}
}

/**
 * The address in what a user pastes into a link field: a plain URL, or the
 * Markdown / HTML snippet image hosts offer for copying.
 */
export function urlFromInput(input: string): string {
	const text = input.trim();
	const url =
		/^!?\[[^\]]*\]\(\s*<?([^\s)>]+)/.exec(text)?.[1] ??
		/<(?:img|a)\s[^>]*?(?:src|href)\s*=\s*["']([^"']+)["']/i.exec(text)?.[1] ??
		text;
	// "img.example.com/a.png" means the web address, not a path on this site.
	return /^[\w-]+(\.[\w-]+)+(:\d+)?\//.test(url) ? `https://${url}` : url;
}

/* ------------------------------------------------------------------ */
/* One-line HTML elements used in Markdown                             */
/* ------------------------------------------------------------------ */

/** `name="value"` pairs, escaped; undefined values are left out. */
export function htmlAttributes(
	attrs: Record<string, string | undefined>,
): string {
	let out = "";
	for (const [name, value] of Object.entries(attrs))
		if (value !== undefined)
			out += ` ${name}="${escapeHtml(value.replace(/[\r\n]+/g, " "))}"`;
	return out;
}

const ENTITY: Record<string, string> = {
	"&lt;": "<",
	"&gt;": ">",
	"&quot;": '"',
	"&#39;": "'",
	"&amp;": "&",
};
export const unescapeHtml = (text: string) =>
	text.replace(/&(?:lt|gt|quot|#39|amp);/g, (m) => ENTITY[m]);

/**
 * Attributes of a tag, or null when it has any not in `allowed` (or anything
 * unreadable): such HTML stays text rather than losing what we can't keep.
 */
export function readAttributes(
	source: string,
	allowed: readonly string[],
): Record<string, string> | null {
	const out: Record<string, string> = {};
	const pattern = /\s*([\w-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')|\s*\/?\s*$/y;
	while (pattern.lastIndex < source.length) {
		const m = pattern.exec(source);
		if (!m) return null;
		if (m[1] === undefined) break;
		const name = m[1].toLowerCase();
		if (!allowed.includes(name) || name in out) return null;
		out[name] = unescapeHtml(m[2] ?? m[3]);
	}
	return out;
}
