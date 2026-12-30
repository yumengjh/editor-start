import { newId, safeImageUrl } from "../core/model";
import { standInUrl } from "../core/standin";

export interface StoredImage {
	src: string;
	w: number;
	h: number;
	/** `src` only stands in: the address that takes its place. */
	later?: Promise<string>;
}

const read = (file: Blob) =>
	new Promise<string>((resolve, reject) => {
		const reader = new FileReader();
		reader.onload = () => resolve(String(reader.result));
		reader.onerror = () => reject(reader.error);
		reader.readAsDataURL(file);
	});

const load = (src: string) =>
	new Promise<HTMLImageElement>((resolve, reject) => {
		const image = new Image();
		image.onload = () => resolve(image);
		image.onerror = () => reject(new Error("Cannot read the image"));
		image.src = src;
	});

/** Longest side and size of a picture that is stored inside the board. */
const MAX_SIDE = 1800;
const SMALL = 200 * 1024;

/** Put a picture into a data URL, smaller if it is large. */
async function embed(file: File, image: HTMLImageElement): Promise<string> {
	const animated = /gif|svg/.test(file.type);
	const scale = Math.min(
		1,
		MAX_SIDE / Math.max(image.naturalWidth, image.naturalHeight),
	);
	if (animated || (file.size <= SMALL && scale === 1)) return read(file);
	const canvas = document.createElement("canvas");
	canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
	canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
	canvas.getContext("2d")?.drawImage(image, 0, 0, canvas.width, canvas.height);
	const small = await new Promise<Blob | null>((resolve) =>
		canvas.toBlob(resolve, "image/webp", 0.85),
	);
	return small && small.size < file.size ? read(small) : read(file);
}

export async function storeImage(
	file: File,
	upload?: (file: File) => Promise<string>,
): Promise<StoredImage> {
	const url = URL.createObjectURL(file);
	try {
		const image = await load(url);
		const src = safeImageUrl(
			upload ? await upload(file) : await embed(file, image),
		);
		if (!src) throw new Error("The image has no usable address");
		// An SVG may come without a size of its own.
		return { src, w: image.naturalWidth || 300, h: image.naturalHeight || 300 };
	} finally {
		URL.revokeObjectURL(url);
	}
}

/** So small that it is no weight in a document; the size of the real one is known. */
const STAND_IN = 24;
const QUICK_MS = 300;

/** Something to show until the picture is where it is kept. No other has the same. */
function standIn(image: HTMLImageElement): string {
	const scale = STAND_IN / Math.max(image.naturalWidth, image.naturalHeight, 1);
	const canvas = document.createElement("canvas");
	canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
	canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
	canvas.getContext("2d")?.drawImage(image, 0, 0, canvas.width, canvas.height);
	return standInUrl(canvas.toDataURL("image/png"), newId());
}

/**
 * Like `storeImage`, for a place that may take its time: there is something to
 * show at once, and `later` says where it is. If it cannot be kept there it is
 * put into the document, and `failed` told why: no picture is lost.
 */
export async function storeSoon(
	file: File,
	upload: (file: File) => Promise<string>,
	failed: (error: unknown) => void,
): Promise<StoredImage> {
	const url = URL.createObjectURL(file);
	try {
		const image = await load(url);
		const size = {
			w: image.naturalWidth || 300,
			h: image.naturalHeight || 300,
		};
		const kept = upload(file)
			.then((address) => {
				const src = safeImageUrl(address);
				if (!src) throw new Error("The image has no usable address");
				return src;
			})
			.catch((error) => {
				failed(error);
				return embed(file, image);
			});
		const src = await Promise.race([
			kept,
			new Promise<null>((resolve) => setTimeout(resolve, QUICK_MS, null)),
		]);
		return src === null
			? { src: standIn(image), ...size, later: kept }
			: { src, ...size };
	} finally {
		URL.revokeObjectURL(url);
	}
}

export function pickImages(): Promise<File[]> {
	return new Promise((resolve) => {
		const input = document.createElement("input");
		input.type = "file";
		input.accept = "image/*";
		input.multiple = true;
		input.onchange = () => resolve([...(input.files ?? [])]);
		input.oncancel = () => resolve([]);
		input.click();
	});
}

export function saveFile(blob: Blob, name: string) {
	const link = document.createElement("a");
	link.href = URL.createObjectURL(blob);
	link.download = name;
	link.click();
	setTimeout(() => URL.revokeObjectURL(link.href), 10000);
}

/* ------------------------------- saving ------------------------------- */

const DATABASE = "yueboard";
const STORE = "boards";

function open(): Promise<IDBDatabase> {
	return new Promise((resolve, reject) => {
		const request = indexedDB.open(DATABASE, 1);
		request.onupgradeneeded = () => request.result.createObjectStore(STORE);
		request.onsuccess = () => resolve(request.result);
		request.onerror = () => reject(request.error);
	});
}

async function run<T>(
	mode: IDBTransactionMode,
	action: (store: IDBObjectStore) => IDBRequest<T>,
): Promise<T> {
	const db = await open();
	try {
		return await new Promise<T>((resolve, reject) => {
			const transaction = db.transaction(STORE, mode);
			const request = action(transaction.objectStore(STORE));
			transaction.oncomplete = () => resolve(request.result);
			transaction.onerror = () => reject(transaction.error);
			transaction.onabort = () => reject(transaction.error);
		});
	} finally {
		db.close();
	}
}

/** The board saved in this browser under a key, unchecked. */
export const loadSaved = (key: string): Promise<unknown> =>
	run("readonly", (store) => store.get(key));
export const save = (key: string, data: unknown): Promise<unknown> =>
	run("readwrite", (store) => store.put(data, key));
