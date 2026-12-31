import {
	type ComponentType,
	useCallback,
	useEffect,
	useState,
	useSyncExternalStore,
} from "react";
import type {
	EmojiGroup,
	FolioOptions,
	KeyboardPanelHooks,
	StickerOptions,
} from "../../options";
import { retryableImport } from "../lazyImport";
import { keyboardViewport } from "./viewport";

export interface KeyboardToolbarProps {
	items: FolioOptions["keyboardToolbar"];
	/** Panels open above the toolbar instead of in the keyboard's place. */
	popover: boolean;
	/** What the page does with those itself. */
	hooks?: KeyboardPanelHooks;
	/** Pulled down, the toolbar puts the keyboard away. */
	pullDown: boolean;
	/** A short toolbar stays while the keyboard is away. */
	rests: boolean;
	emojis?: EmojiGroup[];
	stickers?: StickerOptions;
}

// Phones download it; other devices never do.
const importToolbar = retryableImport(() => import("./KeyboardToolbar"));

function useMedia(query: string) {
	const subscribe = useCallback(
		(notify: () => void) => {
			const media = window.matchMedia(query);
			media.addEventListener("change", notify);
			return () => media.removeEventListener("change", notify);
		},
		[query],
	);
	return useSyncExternalStore(
		subscribe,
		() => window.matchMedia(query).matches,
		() => false,
	);
}

/** Whether this editor has the keyboard toolbar, and its component once loaded. */
export function useKeyboardToolbar(
	option: FolioOptions["keyboardToolbar"],
	readOnly: boolean,
) {
	const touch = useMedia("(pointer: coarse)");
	const narrow = useMedia("(max-width: 720px)");
	const [Toolbar, setToolbar] =
		useState<ComponentType<KeyboardToolbarProps> | null>(null);
	const [failed, setFailed] = useState(false);
	const wanted = !readOnly && (option === true || (option !== false && touch));
	useEffect(() => {
		if (!wanted) return;
		// Before anything has the focus: the height without a keyboard.
		keyboardViewport.read();
		let live = true;
		importToolbar().then(
			(module) => live && setToolbar(() => module.default),
			// Without it the ordinary toolbars stay, as on a computer.
			() => live && setFailed(true),
		);
		return () => {
			live = false;
		};
	}, [wanted]);
	const enabled = wanted && !failed;
	return {
		enabled,
		/** It takes the place of the formatting toolbar at the top. */
		replaces: enabled && narrow,
		Toolbar: enabled ? Toolbar : null,
	};
}
