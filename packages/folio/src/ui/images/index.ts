import type { Cut } from "../../edit/cut";
import { safeImageSrc } from "../../model/media";
import type { Block } from "../../model/types";
import type { Runtime } from "../context";
import { retryableImport } from "../lazyImport";
import { getViewHandle } from "../viewHandles";
import { picturesIn, viewerImage } from "./rendered";
import { saveImage as save } from "./save";
import { openViewer } from "./viewer";

// Few pictures are cropped: that screen downloads when it first opens.
const loadSheet = retryableImport(() => import("./openSheet"));

const loadCut = retryableImport(() => import("./cutPicture"));

/** The same without a screen, for plugins. */
export const cropImage = async (src: string, cut: Cut) =>
	(await loadCut()).cutPicture(safeImageSrc(src), cut);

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
export const saveImage = (runtime: Runtime, src: string, name: string) =>
	save(src, name, runtime.images().saveFile);

/** An image in the rendered HTML of the preview was opened. */
export function viewRendered(
	runtime: Runtime,
	article: HTMLElement,
	img: HTMLImageElement,
) {
	const { store } = runtime;
	const pictures = () =>
		picturesIn(article, store.state.blocks, (id) => store.indexOf(id));
	const id = pictures().get(img)?.id;
	if (!id) return;
	const thumbnail = (of: string) => {
		for (const [each, block] of pictures()) if (block.id === of) return each;
		return null;
	};
	open(runtime, id, store.state.blocks, {
		thumbnail,
		onLeave(last) {
			const there = thumbnail(last);
			if (there) there.scrollIntoView({ block: "center" });
			else getViewHandle(store, "preview")?.scrollToBlock(last);
		},
	});
}

/** Show the image of a block over the page, with the others beside it. */
export function viewImage(runtime: Runtime, id: string, readOnly: boolean) {
	const { store, root } = runtime;
	open(
		runtime,
		id,
		// But not those folded away.
		store.state.blocks.filter((b) => b.id === id || !store.isHidden(b.id)),
		{
			thumbnail: (of) =>
				root.current?.querySelector<HTMLImageElement>(
					`.fo-blk[data-block-id="${CSS.escape(of)}"] .fo-image-frame img`,
				) ?? null,
			onEdit: readOnly ? undefined : (image) => editImage(runtime, image.id),
			onLeave(last) {
				store.scrollToBlock(last);
				if (!readOnly) store.select([last]);
			},
		},
	);
}

function open(
	runtime: Runtime,
	id: string,
	blocks: readonly Block[],
	page: Pick<
		Parameters<typeof openViewer>[0],
		"thumbnail" | "onEdit" | "onLeave"
	>,
) {
	// Two quick taps are a double click as well: once is enough.
	if (covers.get(runtime.layer)?.length) return;
	const images = blocks
		.filter(isImage)
		.map((block) => {
			const image = viewerImage(block);
			// On its way there is a picture already, but nothing to change yet.
			const src = runtime.uploads.get(block.id)?.preview ?? image.src;
			return { ...image, src };
		})
		.filter((image) => image.src);
	const index = images.findIndex((image) => image.id === id);
	if (index < 0) return;
	openViewer({
		...page,
		layer: runtime.layer,
		t: runtime.t,
		images,
		index,
		cover: coverOf(runtime),
		onSave: ({ src, alt }) =>
			void saveImage(runtime, src, alt).catch((error: unknown) =>
				console.error("Folio: saving an image failed", error),
			),
		// The page goes where the reader went.
		onLeave(last) {
			if (last !== id && runtime.store.get(last)) page.onLeave(last);
		},
	});
}
