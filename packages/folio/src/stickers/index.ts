import type { DeepPartial, Messages, TranslatorOptions } from "../i18n";
import type { StickerOptions } from "../options";
import { retryableImport } from "../ui/lazyImport";

export interface PrepareStickersOptions
	extends Pick<StickerOptions, "cutout" | "onOpen" | "onClose"> {
	locale?: string;
	messages?: DeepPartial<Messages> | Record<string, unknown>;
	/** As the editor's option of that name. */
	translate?: TranslatorOptions["translate"];
	theme?: "auto" | "light" | "dark";
	/** Asks before changes are thrown away. Default: window.confirm. */
	confirm?(message: string): boolean | Promise<boolean>;
}

// Few people make stickers: the screen downloads when it first opens.
const load = retryableImport(() => import("./open"));

/**
 * A full screen to crop, cut out and shrink pictures and GIFs before they
 * become stickers. Resolves with a file for each, named as the user named it,
 * or with null when they went back. The editor's panel opens it by itself;
 * call it for a sticker screen of your own.
 */
export async function prepareStickers(
	files: readonly File[],
	options: PrepareStickersOptions = {},
): Promise<File[] | null> {
	if (!files.length) return null;
	return (await load()).openStickerSheet(files, options);
}
