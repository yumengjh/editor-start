/** The large view of images in the read-only renderer: a chunk of its own. */

import type { ImageOptions } from "../model/media";
import type { Block } from "../model/types";
import { picturesIn, viewerImage } from "../ui/images/rendered";
import { saveImage } from "../ui/images/save";
import { openViewer, type ViewerText } from "../ui/images/viewer";

interface OpenOptions {
	root: HTMLElement;
	article: HTMLElement;
	img: HTMLImageElement;
	blocks: readonly Block[];
	indexOf(id: string): number;
	images: ImageOptions;
	chinese: boolean;
	/** To a block that is not in the page now. */
	scrollToBlock(id: string): void;
}

const TEXT: Record<ViewerText, [zh: string, en: string]> = {
	"image.view": ["查看大图", "View large"],
	"image.previous": ["上一张", "Previous image"],
	"image.next": ["下一张", "Next image"],
	"image.download": ["存储图片", "Save image"],
	"image.edit": ["裁剪和旋转", "Crop and rotate"],
	"image.failed": ["图片加载失败", "The image failed to load"],
	"help.close": ["关闭", "Close"],
};

/** Returns what takes it away at once, or null when there is nothing to show. */
export function openImages(options: OpenOptions): (() => void) | null {
	const { root, article, img, blocks, indexOf, images: host } = options;
	const pictures = () => picturesIn(article, blocks, indexOf);
	const current = pictures().get(img)?.id;
	const images = blocks
		.filter((block) => block.type === "image")
		.map(viewerImage)
		.filter(({ src }) => src && src !== "#");
	const index = images.findIndex(({ id }) => id === current);
	if (index < 0) return null;
	const thumbnail = (id: string) => {
		for (const [each, block] of pictures()) if (block.id === id) return each;
		return null;
	};
	return openViewer({
		layer: root,
		t: (key) => TEXT[key][options.chinese ? 0 : 1],
		images,
		index,
		thumbnail,
		cover(leave) {
			host.onOpen?.(async () => {
				await leave();
				return true;
			});
			return () => host.onClose?.();
		},
		onSave: ({ src, alt }) =>
			void saveImage(src, alt, host.saveFile).catch((error: unknown) =>
				console.error("[folio] saving an image failed", error),
			),
		// The page goes where the reader went.
		onLeave(last) {
			if (last === current) return;
			const there = thumbnail(last);
			if (there) there.scrollIntoView({ block: "center" });
			else options.scrollToBlock(last);
		},
	});
}
