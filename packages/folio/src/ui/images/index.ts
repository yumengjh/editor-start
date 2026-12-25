import { imageCaption, safeImageSrc } from "../../model/media";
import type { Block } from "../../model/types";
import type { Runtime } from "../context";
import { retryableImport } from "../lazyImport";
import { extensionOf, fetchPicture } from "./picture";
import { openViewer, type ViewerImage } from "./viewer";

// Few pictures are cropped: that screen downloads when it first opens.
const loadSheet = retryableImport(() => import("./openSheet"));

/** Something covers the page; returns what to call as it leaves. */
export type Cover = (leave: () => Promise<void> | void) => () => void;

/**
 * What covers the page in each editor, the last on top. The host hears of the
 * first one, and its way back leaves them one by one.
 */
const covers = new WeakMap<HTMLElement, (() => Promise<void> | void)[]>();
const coverOf =
	(runtime: Runtime): Cover =>
	(leave) => {
		const all = covers.get(runtime.layer) ?? [];
		covers.set(runtime.layer, all);
		all.push(leave);
		if (all.length === 1)
			runtime.images().onOpen?.(async () => {
				await all[all.length - 1]?.();
				return !all.length;
			});
		return () => {
			const at = all.indexOf(leave);
			if (at < 0) return;
			all.splice(at, 1);
			if (!all.length) runtime.images().onClose?.();
		};
	};

const isImage = (block: Block | undefined) => block?.type === "image";
const nameOf = (runtime: Runtime, id: string) =>
	String(runtime.store.get(id)?.props.alt || "").trim() || "image";

/** The images of the document as they are now, but not those folded away. */
function imagesOf({ store, uploads }: Runtime, current: string): ViewerImage[] {
	return store.state.blocks
		.filter((b) => isImage(b) && (b.id === current || !store.isHidden(b.id)))
		.map((b) => ({
			id: b.id,
			src:
				uploads.get(b.id)?.preview ?? safeImageSrc(String(b.props.src ?? "")),
			alt: String(b.props.alt ?? ""),
			caption: imageCaption(b.props as Parameters<typeof imageCaption>[0]),
			// While it is on its way there is nothing to change yet.
			ready: Boolean(b.props.src),
		}))
		.filter((image) => image.src);
}

/** Crop, turn or mirror the image of a block. Resolves with the new one. */
export async function editImage(
	runtime: Runtime,
	id: string,
): Promise<File | null> {
	const block = runtime.store.get(id);
	if (!isImage(block) || !block?.props.src) return null;
	const { openSheet } = await loadSheet();
	const file = await openSheet(
		runtime,
		{
			src: safeImageSrc(String(block.props.src)),
			name: nameOf(runtime, id),
		},
		coverOf(runtime),
	);
	// It may have been deleted meanwhile, on another device.
	if (file && runtime.store.get(id)) runtime.uploads.change(id, file);
	return file;
}

/** Give an image to the host to save, or to the browser. */
export async function saveImage(runtime: Runtime, src: string, name: string) {
	const { saveFile } = runtime.images();
	const file = name.trim() || "image";
	if (saveFile) {
		const blob = await fetchPicture(src).catch(() => null);
		if (blob) {
			const type = blob.type || "image/png";
			return saveFile(
				new File(
					[blob],
					`${file.replace(/[\\/:*?"<>|]+/g, " ")}.${extensionOf(type)}`,
					{
						type,
					},
				),
			);
		}
	}
	// Another site's image opens in a new tab instead when the browser insists.
	const a = document.createElement("a");
	a.href = src;
	a.download = file;
	a.target = "_blank";
	a.rel = "noreferrer noopener";
	a.click();
}

/** Show the image of a block over the page, with the others beside it. */
export function viewImage(runtime: Runtime, id: string, readOnly: boolean) {
	// Two quick taps are a double click as well: once is enough.
	if (covers.get(runtime.layer)?.length) return;
	const images = imagesOf(runtime, id);
	const index = images.findIndex((image) => image.id === id);
	if (index < 0) return;
	const { store, root } = runtime;
	openViewer({
		layer: runtime.layer,
		t: runtime.t,
		images,
		index,
		cover: coverOf(runtime),
		thumbnail: (of) =>
			root.current?.querySelector<HTMLImageElement>(
				`.fo-blk[data-block-id="${CSS.escape(of)}"] .fo-image-frame img`,
			) ?? null,
		onSave: ({ src, alt }) =>
			void saveImage(runtime, src, alt).catch((error: unknown) =>
				console.error("Folio: saving an image failed", error),
			),
		onEdit: readOnly ? undefined : (image) => editImage(runtime, image.id),
		// The page goes where the reader went.
		onLeave: (last) => {
			if (last === id || !store.get(last)) return;
			store.scrollToBlock(last);
			if (!readOnly) store.select([last]);
		},
	});
}
