import { nameFromUrl } from "../model/media";
import { createBlock } from "../model/schema";
import type { Block } from "../model/types";
import type { EditorStore } from "../store/store";

export type UploadKind = "image" | "attachment";

/** A file on its way into a block. Not part of the document. */
export interface Upload {
	readonly file: File;
	readonly kind: UploadKind;
	/** Object URL of an image, shown until the uploaded one has loaded. */
	readonly preview?: string;
	readonly status: "uploading" | "failed" | "done";
	/** What to tell the user, when the failure has its own message. */
	readonly notice?: string;
	/** The block exists only for this file: discarding the upload removes it. */
	readonly inserted: boolean;
	/** Made here from the block's own picture: nothing but its address changes. */
	readonly edited?: boolean;
}

/** A failure whose message is written for the user. */
export class UploadNotice extends Error {}

export type SendFile = (
	file: File,
	kind: UploadKind,
	/** Compressed already, when it was made. */
	edited: boolean,
) => Promise<string>;

const isImage = (file: File) => file.type.startsWith("image/");
const baseName = (file: File) => file.name.replace(/\.\w+$/, "");
const propsFor = (file: File, kind: UploadKind) =>
	kind === "image"
		? { src: "", alt: baseName(file) }
		: { src: "", name: file.name, size: file.size };

/**
 * Files being stored for one editor. Blocks go into the document at once
 * with an empty address, which is filled in when the file is stored; the
 * progress lives here so it is never saved or synced.
 */
export class Uploads {
	private entries = new Map<string, Upload>();
	private listeners = new Map<string, Set<() => void>>();

	constructor(
		private editor: EditorStore,
		private send: SendFile,
		private attachments: () => boolean,
	) {}

	get(id: string): Upload | undefined {
		return this.entries.get(id);
	}

	subscribe(id: string, listener: () => void): () => void {
		const set = this.listeners.get(id) ?? new Set();
		this.listeners.set(id, set.add(listener));
		return () => {
			set.delete(listener);
			if (!set.size && this.listeners.get(id) === set)
				this.listeners.delete(id);
		};
	}

	/** Whether a block of the document still waits for its file. */
	get pending(): boolean {
		for (const [id, entry] of this.entries)
			if (entry.status === "uploading" && this.editor.indexOf(id) >= 0)
				return true;
		return false;
	}

	/** The files this editor takes: images, and others unless attachments are off. */
	accepted(files: Iterable<File>): File[] {
		return Array.from(files).filter((f) => isImage(f) || this.attachments());
	}

	/**
	 * Blocks for `files`. Put them in the document, then call `start` to
	 * store the files.
	 */
	prepare(files: Iterable<File>): { blocks: Block[]; start(): void } {
		const items = this.accepted(files).map((file) => {
			const kind: UploadKind = isImage(file) ? "image" : "attachment";
			return { file, kind, block: createBlock(kind, propsFor(file, kind)) };
		});
		return {
			blocks: items.map((i) => i.block),
			start: () => {
				for (const { file, kind, block } of items)
					this.run(block.id, file, kind, true);
			},
		};
	}

	/** Insert `files` as blocks after block `after` (null: at the end). */
	insertAfter(after: string | null, files: Iterable<File>) {
		const { blocks, start } = this.prepare(files);
		if (!blocks.length) return;
		this.editor.insertAfter(after, blocks);
		start();
	}

	/** Store the picture of a block that was just inserted for it. */
	store(id: string, picture: File) {
		this.run(id, picture, "image", true);
	}

	/** Store what an image was made into, in its place. */
	change(id: string, picture: File) {
		this.run(id, picture, "image", false, true);
	}

	/** Store a file into an existing block; more files go into blocks after it. */
	fill(id: string, files: Iterable<File>) {
		const kind = this.editor.get(id)?.type;
		if (kind !== "image" && kind !== "attachment") return;
		const all = this.accepted(files);
		const first = all.find((f) => kind === "attachment" || isImage(f));
		if (first) this.run(id, first, kind, false);
		this.insertAfter(
			id,
			all.filter((f) => f !== first),
		);
	}

	retry(id: string) {
		const entry = this.entries.get(id);
		if (entry?.status === "failed")
			this.run(id, entry.file, entry.kind, entry.inserted, entry.edited);
	}

	/** Give up on a file; the block goes too when it was made for it. */
	discard(id: string) {
		const entry = this.entries.get(id);
		if (!entry) return;
		this.set(id, undefined);
		if (entry.inserted && this.editor.indexOf(id) >= 0)
			this.editor.remove([id]);
	}

	/** Release previews when the editor goes away. */
	dispose() {
		for (const id of [...this.entries.keys()]) this.set(id, undefined);
	}

	private set(id: string, entry: Upload | undefined) {
		const old = this.entries.get(id);
		if (old?.preview && old.preview !== entry?.preview)
			URL.revokeObjectURL(old.preview);
		if (entry) this.entries.set(id, entry);
		else this.entries.delete(id);
		for (const listener of this.listeners.get(id) ?? []) listener();
	}

	private run(
		id: string,
		file: File,
		kind: UploadKind,
		inserted: boolean,
		edited = false,
	) {
		const old = this.entries.get(id);
		const entry: Upload = {
			file,
			kind,
			preview:
				kind === "image"
					? ((old?.file === file ? old.preview : undefined) ??
						URL.createObjectURL(file))
					: undefined,
			status: "uploading",
			inserted,
			edited,
		};
		this.set(id, entry);
		// A newer file, a retry or a discard replaces the entry: ignore this one.
		const current = () => this.entries.get(id) === entry;
		Promise.resolve()
			.then(() => this.send(file, kind, edited))
			.then((src) => {
				if (!current()) return;
				if (typeof src !== "string" || !src.trim())
					throw new Error("the upload returned no address");
				this.finish(id, entry, src.trim());
			})
			.catch((error: unknown) => {
				if (!current()) return;
				if (!(error instanceof UploadNotice))
					console.error("Folio: storing a file failed", error);
				this.set(id, {
					...entry,
					status: "failed",
					notice: error instanceof UploadNotice ? error.message : undefined,
				});
			});
	}

	private finish(id: string, entry: Upload, src: string) {
		const block = this.editor.get(id);
		// A block made for the file gets its address without an undo step.
		if (entry.inserted || !block) this.editor.patchProps(id, { src });
		else if (entry.edited) this.editor.updateProps(id, { src });
		else
			this.editor.updateProps(id, {
				...propsFor(entry.file, entry.kind),
				...(block.props.alt ? { alt: block.props.alt } : null),
				src,
			});
		if (!entry.preview) return this.set(id, undefined);
		// Keep the preview until the stored image is there, so nothing jumps.
		const done: Upload = { ...entry, status: "done" };
		this.set(id, done);
		const image = new Image();
		image.onload = image.onerror = () => {
			if (this.entries.get(id) === done) this.set(id, undefined);
		};
		image.src = src;
	}
}

/** Open the browser's file picker. */
export function pickFiles(
	options: { accept?: string; multiple?: boolean },
	onPick: (files: File[]) => void,
) {
	const input = document.createElement("input");
	input.type = "file";
	input.accept = options.accept ?? "";
	input.multiple = Boolean(options.multiple);
	input.onchange = () => {
		if (input.files?.length) onPick(Array.from(input.files));
	};
	input.click();
}

/** Props for a block that points to an address the user gave. */
export const linkedProps = (kind: UploadKind, src: string) =>
	kind === "image" ? { src } : { src, name: nameFromUrl(src) };
