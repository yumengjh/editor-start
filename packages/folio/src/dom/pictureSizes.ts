/**
 * How large each picture was when it was shown last, on this device. A page
 * does not know it before the picture is there: without this, all that is
 * below moves down a moment after the page was opened.
 */
export interface PictureSize {
	width: number;
	height: number;
}
/** "failed": there was no picture, but a box that says so. */
export type LastPicture = PictureSize | "failed";

const KEY = "folio:pictures";
const MOST = 300;
/** By a short name of the address; the one shown last is at the end. */
let known: Map<string, LastPicture> | undefined;
let saving: ReturnType<typeof setTimeout> | undefined;

/** Not the address itself: it can be a whole picture, or a private link. */
function nameOf(src: string) {
	let hash = 5381;
	for (let i = 0; i < src.length; i++)
		hash = (Math.imul(hash, 33) ^ src.charCodeAt(i)) >>> 0;
	return `${src.length.toString(36)}.${hash.toString(36)}`;
}

function read(): Map<string, LastPicture> {
	const found = new Map<string, LastPicture>();
	try {
		const kept: unknown = JSON.parse(
			globalThis.localStorage?.getItem(KEY) ?? "[]",
		);
		for (const [name, width, height] of kept as [string, number, number][])
			if (typeof name === "string")
				found.set(name, width > 0 && height > 0 ? { width, height } : "failed");
	} catch {
		/* nothing kept, or by another version */
	}
	return found;
}

function save() {
	saving = undefined;
	try {
		const rows = Array.from(known ?? [], ([name, was]) =>
			was === "failed" ? [name, 0, 0] : [name, was.width, was.height],
		);
		globalThis.localStorage?.setItem(KEY, JSON.stringify(rows));
	} catch {
		/* only for as long as the page is open */
	}
}

export function lastPicture(src: string): LastPicture | undefined {
	known ??= read();
	return known.get(nameOf(src));
}

export function rememberPicture(src: string, picture: LastPicture) {
	if (picture !== "failed") {
		// This page made the address, and it ends with it. One that has ended
		// stays in the document, and fails every time it is opened.
		if (/^blob:/i.test(src)) return;
		if (!(picture.width > 0 && picture.height > 0)) return;
	}
	known ??= read();
	const name = nameOf(src);
	const was = known.get(name);
	known.delete(name);
	known.set(name, picture);
	for (const oldest of known.keys()) {
		if (known.size <= MOST) break;
		known.delete(oldest);
	}
	if (JSON.stringify(was) !== JSON.stringify(picture))
		saving ??= setTimeout(save, 200);
}
