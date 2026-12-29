import {
	useCallback,
	useEffect,
	useLayoutEffect,
	useState,
	useSyncExternalStore,
} from "react";
import { useEditor, useRuntime } from "../context";
import { keyboardViewport as viewport } from "./viewport";

/** The keyboard may still be sliding: the bar comes once it stands still. */
const STILL_MS = 160;

function subscribeKeyboard(notify: () => void) {
	const vv = window.visualViewport;
	vv?.addEventListener("resize", notify);
	window.addEventListener("resize", notify);
	return () => {
		vv?.removeEventListener("resize", notify);
		window.removeEventListener("resize", notify);
	};
}

/**
 * Whether the short toolbar shows: nobody writes, the keyboard is away, and
 * nothing else has the bottom of the screen. `free`: the keyboard's toolbar is
 * gone, too.
 */
export function useResting(free: boolean): boolean {
	const { annotations, review, side } = useRuntime();
	const mode = useEditor((s) => s.mode);
	const up = useSyncExternalStore(
		subscribeKeyboard,
		() => viewport.read().open,
		() => false,
	);
	/** One points at places, or a card is open: both have buttons down there. */
	const marking = useSyncExternalStore(
		annotations.subscribe,
		() => {
			const shown = annotations.getShown();
			return Boolean(
				shown?.picking || shown?.all.some((each) => each.annotation.current),
			);
		},
		() => false,
	);
	const beside = useSyncExternalStore(
		side.subscribe,
		() => side.getName() !== null,
		() => false,
	);
	/** Changes are being decided on, not the text written. */
	const reviewing = useSyncExternalStore(
		review.subscribe,
		() => Boolean(review.getShown()?.view.open),
		() => false,
	);
	const ready =
		free &&
		!up &&
		!marking &&
		!beside &&
		!reviewing &&
		(mode === "wysiwyg" || mode === "split");
	const [still, setStill] = useState(false);
	useEffect(() => {
		if (!ready) return;
		let timer = 0;
		const wait = () => {
			window.clearTimeout(timer);
			timer = window.setTimeout(() => setStill(true), STILL_MS);
		};
		wait();
		const off = subscribeKeyboard(wait);
		return () => {
			window.clearTimeout(timer);
			off();
			setStill(false);
		};
	}, [ready]);
	return ready && still;
}

/** `--fo-rest` on the editor: how much at its bottom the bar takes. */
export function useRestRoom(bar: React.RefObject<HTMLElement | null>) {
	const { root } = useRuntime();
	const measure = useCallback(() => {
		const el = bar.current;
		const editor = root.current;
		if (!el || !editor) return;
		const room =
			editor.getBoundingClientRect().bottom - el.getBoundingClientRect().top;
		editor.style.setProperty("--fo-rest", `${Math.round(room)}px`);
	}, [bar, root]);
	useLayoutEffect(() => {
		measure();
		const editor = root.current;
		window.addEventListener("resize", measure);
		return () => {
			window.removeEventListener("resize", measure);
			editor?.style.removeProperty("--fo-rest");
		};
	}, [measure, root]);
}
