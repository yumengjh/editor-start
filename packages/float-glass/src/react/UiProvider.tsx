import {
	createContext,
	type ReactNode,
	useContext,
	useEffect,
	useMemo,
	useRef,
	useState,
} from "react";
import type { LiquidGlass } from "../glass";

/** What lies over the pages: one popover or dialog at a time. */
export interface Overlay {
	/** Another one is drawn anew. */
	id: number;
	node: ReactNode;
	/** Nothing below can be used until it is answered. */
	modal: boolean;
}

/**
 * Who opens and closes overlays. Without one, `UiProvider` keeps it itself. An
 * app whose back button should close them gives its own, tied to its history.
 */
export interface Overlays {
	/** What is open now. */
	overlay: Overlay | null;
	/** Open one, or put it in place of the open one. */
	show(node: ReactNode, options?: { modal?: boolean }): void;
	/** Close it; `then` runs once it is gone. At once when none is open. */
	close(then?: () => void): void;
}

/** The few words the parts say themselves. */
export interface UiLabels {
	/** The way back at the top left. */
	back: string;
	/** The harmless answer to a question. */
	cancel: string;
	/** Of a sheet. */
	close: string;
}

/** What stays the same while things open and close. */
interface Ui extends Pick<Overlays, "show" | "close"> {
	labels: UiLabels;
	edgeSwipeBack: boolean;
	glass?: LiquidGlass;
	onStep?(): void;
}

const ENGLISH: UiLabels = { back: "Back", cancel: "Cancel", close: "Close" };
const UiContext = createContext<Ui | null>(null);
/** Apart, as only what is open itself follows it: a long list does not. */
const OpenContext = createContext<Overlay | null>(null);

/** Around an app: what its parts share. */
export function UiProvider(props: {
	/** `show` and `close` should be the same functions every time. */
	overlays?: Overlays;
	/** Default: English. */
	labels?: Partial<UiLabels>;
	/**
	 * The page goes back when a finger comes in from the left edge, as on iOS:
	 * rows leave that edge alone. Default false.
	 */
	edgeSwipeBack?: boolean;
	/**
	 * Menus are of glass that bends what lies behind it: `liquidGlass()` of
	 * `@yumg/float-glass/glass`. Default: frosted glass, drawn by the browser.
	 */
	glass?: LiquidGlass;
	/** A finger went on to another item of a menu: for a tick to be felt. */
	onStep?(): void;
	children?: ReactNode;
}) {
	const { labels, edgeSwipeBack = false, glass, onStep } = props;
	const own = useOwnOverlays();
	const { overlay, show, close } = props.overlays ?? own;
	const back = labels?.back ?? ENGLISH.back;
	const cancel = labels?.cancel ?? ENGLISH.cancel;
	const shut = labels?.close ?? ENGLISH.close;
	const ui = useMemo(
		() => ({
			show,
			close,
			labels: { back, cancel, close: shut },
			edgeSwipeBack,
			glass,
			onStep,
		}),
		[show, close, back, cancel, shut, edgeSwipeBack, glass, onStep],
	);
	useEffect(() => {
		if (!glass) return;
		// After what the app is busy with as it starts.
		const timer = window.setTimeout(() => glass.warm(), 1000);
		return () => window.clearTimeout(timer);
	}, [glass]);
	const covered = overlay !== null;
	useEffect(() => {
		if (!glass || covered) return;
		// Before a menu is there: the page as it is now is what lies behind it.
		const press = (e: PointerEvent) => {
			const button = (e.target as Element | null)?.closest?.(
				'[aria-haspopup="menu"]:not(:disabled)',
			);
			if (button) glass.prepare();
			else glass.forget();
		};
		document.addEventListener("pointerdown", press, true);
		return () => document.removeEventListener("pointerdown", press, true);
	}, [glass, covered]);
	return (
		<UiContext.Provider value={ui}>
			<OpenContext.Provider value={overlay}>
				{props.children}
			</OpenContext.Provider>
		</UiContext.Provider>
	);
}

function useOwnOverlays(): Overlays {
	const [overlay, setOverlay] = useState<Overlay | null>(null);
	const ids = useRef(0);
	const actions = useMemo(
		(): Pick<Overlays, "show" | "close"> => ({
			show(node, { modal = false } = {}) {
				if (modal) (document.activeElement as HTMLElement | null)?.blur();
				setOverlay({ id: ids.current++, node, modal });
			},
			close(then) {
				setOverlay(null);
				then?.();
			},
		}),
		[],
	);
	return { overlay, ...actions };
}

export function useUi(): Ui {
	const ui = useContext(UiContext);
	if (!ui) throw new Error("float-glass: put <UiProvider> around the app");
	return ui;
}

/** To open and close popovers and dialogs, and to see what is open. */
export function useOverlays(): Overlays {
	const { show, close } = useUi();
	return { overlay: useContext(OpenContext), show, close };
}
