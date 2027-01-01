import {
	type RefObject,
	useCallback,
	useEffect,
	useMemo,
	useRef,
	useState,
} from "react";
import { createPortal } from "react-dom";
import { getOffsets, type Offsets, setOffsets } from "../../dom/selection";
import type { EmojiGroup, StickerItem, StickerOptions } from "../../options";
import { focusEnd } from "../../store/commands";
import { whenIdle } from "../../store/schedule";
import { insertAtCaret } from "../CodeArea";
import { type EmojiTarget, type OpenEmoji, useRuntime } from "../context";
import type { Anchor } from "../floating";
import { LazyBoundary, lazyPart } from "../LazyPart";
import { retryableImport } from "../lazyImport";
import { richControllers } from "../RichText";
import { getSourceEditor } from "../source/registry";
import { insertSticker } from "../stickers";

// The panel and its emoji list download when the editor is used for the first
// time, or when the panel opens.
const importPanel = retryableImport(() => import("./EmojiPanel"));
export const EmojiPanel = lazyPart<{
	anchor: Anchor | null;
	trigger?: HTMLElement;
	groups?: EmojiGroup[];
	stickers?: StickerOptions;
	onPick(emoji: string): void;
	onSticker(sticker: StickerItem): void;
	onClose(): void;
}>(() => importPanel().then((module) => module.default));

/** Someone is here to write, and does not only look at the page. */
const SIGNS = ["pointerdown", "pointermove", "focusin"] as const;

/**
 * So that the panel need not wait for its code and font when it opens. Not with
 * the page: whoever only reads does without them.
 */
export function useWarmPanel(
	root: RefObject<HTMLElement | null>,
	layer: HTMLElement,
	groups?: EmojiGroup[],
	offered = true,
) {
	const latest = useRef(groups);
	latest.current = groups;
	useEffect(() => {
		const el = root.current;
		if (!el || !offered) return;
		let stop = () => {};
		const ignore = () => {
			for (const sign of SIGNS) el.removeEventListener(sign, begin);
		};
		const begin = () => {
			ignore();
			stop = whenIdle(() => {
				EmojiPanel.preload();
				const { connection } = navigator as Navigator & {
					connection?: { saveData?: boolean };
				};
				const family = getComputedStyle(el)
					.getPropertyValue("--fo-emoji-font")
					.trim();
				if (!family || connection?.saveData) return;
				importPanel().then(
					({ bringFont }) => bringFont(layer, latest.current),
					// It is tried again when the panel opens.
					() => {},
				);
			}, 2000);
		};
		for (const sign of SIGNS)
			el.addEventListener(sign, begin, { passive: true });
		return () => {
			ignore();
			stop();
		};
	}, [root, layer, offered]);
}

interface Opened {
	anchor: Anchor;
	trigger?: HTMLElement;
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
	useWarmPanel(root, layer, groups);

	// A click elsewhere has already moved the focus; otherwise give it back.
	const dismiss = useCallback(() => {
		const active = document.activeElement;
		if (!active || active === document.body || layer.contains(active))
			opened?.restore();
		setOpened(null);
	}, [opened, layer]);
	const shown = useRef({ opened, dismiss });
	shown.current = { opened, dismiss };

	const open = useCallback<OpenEmoji>(
		(anchor, target, trigger) => {
			const now = shown.current;
			if (trigger && now.opened?.trigger === trigger) return now.dismiss();
			const source = getSourceEditor(store);
			const active = document.activeElement;
			const inSource =
				store.state.mode === "source" ||
				(store.state.mode === "split" && active?.closest(".fo-md-source"));
			if (source && inSource) {
				const { start, end } = source.selection();
				setOpened({
					anchor,
					trigger,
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
			const code = target ? null : codeField();
			if (code) {
				const { selectionStart: start, selectionEnd: end } = code;
				const place = () => {
					store.clearSelection();
					code.focus({ preventScroll: true });
					code.setSelectionRange(start, end);
				};
				setOpened({
					anchor,
					trigger,
					insert: (emoji) => {
						place();
						insertAtCaret(code, emoji);
					},
					restore: place,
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
				trigger,
				insert: (emoji) => place()?.insertText(emoji),
				restore: () => void place(),
			});

			/** The code with the caret, or where one wrote last. */
			function codeField(): HTMLTextAreaElement | null {
				const code = ".fo-blk-code .fo-code-area-input";
				if (active instanceof HTMLElement && root.current?.contains(active)) {
					if (active.matches(code)) return active as HTMLTextAreaElement;
					if (richControllers.has(active)) return null;
				}
				const id = store.caret?.blockId;
				return id && store.get(id)?.type === "code"
					? (root.current?.querySelector<HTMLTextAreaElement>(
							`[data-block-id="${CSS.escape(id)}"]${code}`,
						) ?? null)
					: null;
			}
			function caretTarget(): EmojiTarget | undefined {
				const caret = store.caret;
				return caret && store.get(caret.blockId)?.content
					? {
							blockId: caret.blockId,
							offset:
								typeof caret.position === "number"
									? caret.position
									: typeof caret.position === "object" &&
											"end" in caret.position
										? caret.position.end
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
	const list = useMemo(() => groups, [groups]);

	if (!opened) return null;
	return createPortal(
		// biome-ignore lint/a11y/noStaticElementInteractions: stops portal key events from reaching the editor
		<div onKeyDown={(e) => e.stopPropagation()}>
			<LazyBoundary part="emoji" kind="floating" onClose={close}>
				<EmojiPanel
					anchor={opened.anchor}
					trigger={opened.trigger}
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
