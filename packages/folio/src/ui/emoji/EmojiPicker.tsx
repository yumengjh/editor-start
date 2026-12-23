import { useCallback, useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { getOffsets, type Offsets, setOffsets } from "../../dom/selection";
import type { EmojiGroup, StickerItem, StickerOptions } from "../../options";
import { focusEnd } from "../../store/commands";
import { type EmojiTarget, type OpenEmoji, useRuntime } from "../context";
import type { Anchor } from "../floating";
import { LazyBoundary, lazyPart } from "../LazyPart";
import { retryableImport } from "../lazyImport";
import { richControllers } from "../RichText";
import { getSourceEditor } from "../source/registry";
import { insertSticker } from "../stickers";

// The panel and its emoji list download when it first opens.
const importPanel = retryableImport(() => import("./EmojiPanel"));
export const EmojiPanel = lazyPart<{
	anchor: Anchor | null;
	groups?: EmojiGroup[];
	stickers?: StickerOptions;
	onPick(emoji: string): void;
	onSticker(sticker: StickerItem): void;
	onClose(): void;
}>(() => importPanel().then((module) => module.default));

interface Opened {
	anchor: Anchor;
	insert(emoji: string): void;
	/** The panel is for the Markdown source, which has no stickers. */
	source?: boolean;
	restore(): void;
}

/** Remembers where the caret was, so the panel's search field can take the focus. */
export function EmojiPicker({
	groups,
	stickers,
}: {
	groups?: EmojiGroup[];
	stickers?: StickerOptions;
}) {
	const runtime = useRuntime();
	const { store, root, layer, emoji: opener } = runtime;
	const [opened, setOpened] = useState<Opened | null>(null);

	const open = useCallback<OpenEmoji>(
		(anchor, target) => {
			const source = getSourceEditor(store);
			const active = document.activeElement;
			const inSource =
				store.state.mode === "source" ||
				(store.state.mode === "split" && active?.closest(".fo-md-source"));
			if (source && inSource) {
				const { start, end } = source.selection();
				setOpened({
					anchor,
					source: true,
					insert: (emoji) => {
						source.replace(start, end, emoji);
						source.select(start + emoji.length, start + emoji.length);
						source.focus();
					},
					restore: () => source.focus(),
				});
				return;
			}
			const rich =
				!target &&
				active instanceof HTMLElement &&
				root.current?.contains(active) &&
				richControllers.has(active)
					? active
					: null;
			const at = rich && getOffsets(rich);
			const place = () =>
				rich?.isConnected && at
					? focusRich(rich, at)
					: focusBlock(target ?? caretTarget());
			setOpened({
				anchor,
				insert: (emoji) => place()?.insertText(emoji),
				restore: () => void place(),
			});

			function caretTarget(): EmojiTarget | undefined {
				const caret = store.caret;
				return caret && store.get(caret.blockId)?.content
					? {
							blockId: caret.blockId,
							offset:
								typeof caret.position === "number"
									? caret.position
									: Number.POSITIVE_INFINITY,
						}
					: undefined;
			}
			function focusRich(el: HTMLElement, offsets: Offsets) {
				store.clearSelection();
				el.focus({ preventScroll: true });
				setOffsets(el, offsets.start, offsets.end);
				return richControllers.get(el);
			}
			function focusBlock(to: EmojiTarget | undefined) {
				const el =
					to &&
					root.current?.querySelector<HTMLElement>(
						`.fo-blk[data-block-id="${CSS.escape(to.blockId)}"] [data-rich]`,
					);
				if (el) {
					const offset = Math.min(to.offset, el.textContent?.length ?? 0);
					return focusRich(el, { start: offset, end: offset });
				}
				// No caret yet, or its block is gone: continue at the end.
				focusEnd(store);
				const last = document.activeElement;
				return last instanceof HTMLElement
					? richControllers.get(last)
					: undefined;
			}
		},
		[store, root],
	);

	useEffect(() => {
		opener.current = open;
		return () => {
			if (opener.current === open) opener.current = null;
		};
	}, [opener, open]);

	const close = useCallback(() => setOpened(null), []);
	// A click elsewhere has already moved the focus; otherwise give it back.
	const dismiss = useCallback(() => {
		const active = document.activeElement;
		if (!active || active === document.body || layer.contains(active))
			opened?.restore();
		setOpened(null);
	}, [opened, layer]);
	const list = useMemo(() => groups, [groups]);

	if (!opened) return null;
	return createPortal(
		// biome-ignore lint/a11y/noStaticElementInteractions: stops portal key events from reaching the editor
		<div onKeyDown={(e) => e.stopPropagation()}>
			<LazyBoundary part="emoji" kind="floating" onClose={close}>
				<EmojiPanel
					anchor={opened.anchor}
					groups={list}
					stickers={opened.source ? undefined : stickers}
					onSticker={(sticker) => {
						setOpened(null);
						void insertSticker(runtime, sticker);
					}}
					onPick={(emoji) => {
						setOpened(null);
						opened.insert(emoji);
					}}
					onClose={dismiss}
				/>
			</LazyBoundary>
		</div>,
		layer,
	);
}
