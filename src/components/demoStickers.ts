import type { StickerOptions, StickerPack } from "@folio/editor/react";

const NAMES = ["fish", "sleepy", "heart", "star", "coffee", "sun"] as const;

/**
 * Stickers as any host adds them. The visitor's own stay until the page
 * closes: a real app keeps them. The document has its own copy of each.
 */
export function demoStickers(t: (key: string) => string): StickerOptions {
	const pack: StickerPack = {
		id: "sample",
		label: t("app.stickers.label"),
		stickers: NAMES.map((name) => ({
			id: name,
			src: `${import.meta.env.BASE_URL}stickers/${name}.svg`,
			name: t(`app.stickers.${name}`),
		})),
	};
	return {
		packs: () => [pack],
		add(files) {
			pack.stickers.unshift(
				...files.map((file) => ({
					id: crypto.randomUUID(),
					src: URL.createObjectURL(file),
					name: file.name.replace(/\.[^.]+$/, ""),
				})),
			);
		},
		rename(id, name) {
			const found = pack.stickers.find((each) => each.id === id);
			if (found) found.name = name;
		},
	};
}
