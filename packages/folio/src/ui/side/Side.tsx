import {
	type KeyboardEvent,
	type PointerEvent,
	useEffect,
	useLayoutEffect,
	useReducer,
	useRef,
	useState,
	useSyncExternalStore,
} from "react";
import { createPortal } from "react-dom";
import { useRuntime } from "../context";
import { keepCaret } from "../domView";
import { Icons } from "../icons";
import { versionsHostOf } from "../versions/host";
import { SideFrame } from "./frame";
import { DOCKED, EDGES, type Edge, SHEET } from "./geometry";
import type { ShownSide } from "./host";

/** What is pressed there is meant for itself. */
const OWN = "button, input, textarea, select, a, [data-held]";

/** Another page covers the editor: the history, or the records of the review. */
function useCovered(): boolean {
	const { store, review } = useRuntime();
	const versions = versionsHostOf(store);
	const records = useSyncExternalStore(
		review.subscribe,
		() => review.getPage() !== null,
		() => false,
	);
	const history = useSyncExternalStore(
		versions?.subscribe ?? nothing,
		() => versions?.getView().open ?? false,
		() => false,
	);
	return records || history;
}
const nothing = () => () => {};

/** Where the caret was in the text, for when the panel is done with it. */
interface Caret {
	element: HTMLElement;
	range?: Range;
}

/** Gives the focus back, if the panel has it. */
function giveBack(
	panel: HTMLElement,
	caret: Caret | null,
	button: Element | null | undefined,
) {
	const active = document.activeElement;
	if (!(active instanceof HTMLElement) || !panel.contains(active)) return;
	// On a phone the keyboard would come up again.
	if (window.matchMedia("(pointer: coarse)").matches) return active.blur();
	if (caret?.element.isConnected) {
		caret.element.focus({ preventScroll: true });
		const { range } = caret;
		if (!range?.startContainer.isConnected) return;
		const selection = document.getSelection();
		selection?.removeAllRanges();
		selection?.addRange(range);
	} else if (button instanceof HTMLElement && button.isConnected)
		button.focus({ preventScroll: true });
	else active.blur();
}

/** The panel, wherever it is. What is in it is drawn once, and stays. */
export function Side({ shown }: { shown: ShownSide }) {
	const { opened, leaving } = shown;
	const { panel } = opened;
	const { t, root, layer, side } = useRuntime();
	const [, draw] = useReducer((count: number) => count + 1, 0);
	const [element] = useState(() => {
		const made = document.createElement("section");
		made.className = "fo-side";
		made.setAttribute("role", "complementary");
		return made;
	});
	const [frame, setFrame] = useState<SideFrame | null>(null);
	const caret = useRef<Caret | null>(null);
	const header = useRef<HTMLDivElement>(null);
	const body = useRef<HTMLDivElement>(null);
	const covered = useCovered();

	const title = t(panel.title);
	useLayoutEffect(() => {
		element.setAttribute("aria-label", title);
	}, [element, title]);
	useLayoutEffect(() => {
		element.toggleAttribute("data-covered", covered);
	}, [element, covered]);

	useLayoutEffect(() => {
		const editor = root.current;
		if (!editor) return;
		const onLeave = ({ target, relatedTarget }: FocusEvent) => {
			if (
				!(target instanceof HTMLElement) ||
				!(relatedTarget instanceof Node) ||
				element.contains(target) ||
				!element.contains(relatedTarget)
			)
				return;
			const selection = document.getSelection();
			caret.current = {
				element: target,
				range:
					selection?.rangeCount && target.contains(selection.anchorNode)
						? selection.getRangeAt(0).cloneRange()
						: undefined,
			};
		};
		editor.addEventListener("focusout", onLeave);
		const made: SideFrame = new SideFrame(
			element,
			editor,
			layer,
			panel.name,
			() => panel.from?.() ?? null,
			() => {
				opened.wear(made.look);
				draw();
			},
			(width) => side.onRoom(width),
		);
		const stop = made.start();
		setFrame(made);
		const top = header.current;
		const main = body.current;
		// Only now: it may want the focus, or how large it is.
		const clean = [
			top && panel.header?.(top, opened),
			main && panel.render(main, opened),
		];
		return () => {
			for (const each of clean) if (typeof each === "function") each();
			top?.replaceChildren();
			main?.replaceChildren();
			stop();
			editor.removeEventListener("focusout", onLeave);
		};
	}, [element, root, layer, opened, panel, side]);

	useEffect(() => {
		if (!frame) return;
		if (!leaving) return frame.show();
		giveBack(element, caret.current, panel.from?.());
		const timer = setTimeout(() => side.gone(opened), frame.hide() + 20);
		return () => clearTimeout(timer);
	}, [frame, leaving, element, side, opened, panel]);

	const look = frame?.look ?? "docked";
	const onKeyDown = (event: KeyboardEvent) => {
		const { nativeEvent } = event;
		if (
			event.key !== "Escape" ||
			event.defaultPrevented ||
			nativeEvent.isComposing ||
			nativeEvent.keyCode === 229
		)
			return;
		event.preventDefault();
		event.stopPropagation();
		opened.close();
	};
	/** With the keys, by so much for each. */
	const steps =
		(keys: Record<string, () => void>) => (event: KeyboardEvent) => {
			const step = keys[event.key];
			if (!step) return;
			event.preventDefault();
			event.stopPropagation();
			step();
		};
	const edge = (name: Edge) => ({
		className: "fo-side-edge",
		"data-edge": name,
		onMouseDown: keepCaret,
		onPointerDown: (event: PointerEvent<HTMLDivElement>) =>
			frame?.resize(event, name),
		onDoubleClick: () => frame?.reset(),
	});

	return createPortal(
		// biome-ignore lint/a11y/noStaticElementInteractions: what is in it has its own keys first
		<div
			className="fo-side-box"
			onKeyDown={onKeyDown}
			onDragOver={(event) => {
				event.stopPropagation();
				// A file dropped here is not for the document, nor for the browser.
				if (
					event.defaultPrevented ||
					!event.dataTransfer.types.includes("Files")
				)
					return;
				event.preventDefault();
				event.dataTransfer.dropEffect = "none";
			}}
			onDrop={(event) => event.stopPropagation()}
		>
			{look === "sheet" ? (
				<div
					className="fo-side-grip"
					role="slider"
					tabIndex={0}
					aria-orientation="vertical"
					aria-label={t("side.height")}
					aria-valuemin={SHEET.least}
					aria-valuemax={SHEET.most}
					aria-valuenow={frame?.percent ?? SHEET.first}
					onMouseDown={keepCaret}
					onPointerDown={(event) => frame?.pull(event)}
					onKeyDown={steps({
						ArrowUp: () => frame?.raise(frame.percent + 10),
						ArrowDown: () => frame?.raise(frame.percent - 10),
						Home: () => frame?.raise(SHEET.least),
						End: () => frame?.raise(SHEET.most),
						Enter: () => frame?.flip(),
						" ": () => frame?.flip(),
					})}
				>
					<i />
				</div>
			) : null}
			{/* biome-ignore lint/a11y/noStaticElementInteractions: moves a floating one */}
			<div
				className="fo-side-head"
				onMouseDown={keepCaret}
				onPointerDown={(event) => {
					if (event.target instanceof Element && !event.target.closest(OWN))
						frame?.move(event);
				}}
			>
				<div ref={header} className="fo-side-header" />
				{look !== "sheet" && frame?.dockable ? (
					<button
						type="button"
						className="fo-icon-btn"
						title={t(look === "docked" ? "side.float" : "side.dock")}
						aria-label={t(look === "docked" ? "side.float" : "side.dock")}
						onClick={() => frame.toggle()}
					>
						{look === "docked" ? (
							<Icons.SideFloat size={18} />
						) : (
							<Icons.SideDock size={18} />
						)}
					</button>
				) : null}
				<button
					type="button"
					className="fo-icon-btn fo-side-close"
					title={t("side.close")}
					aria-label={t("side.close")}
					onClick={() => opened.close()}
				>
					<Icons.Close size={18} />
				</button>
			</div>
			<div ref={body} className="fo-side-body" />
			{look === "docked" ? (
				// biome-ignore lint/a11y/useSemanticElements: an <hr> cannot be moved
				<div
					{...edge("w")}
					role="separator"
					tabIndex={0}
					aria-orientation="vertical"
					aria-label={t("side.width")}
					aria-valuemin={DOCKED.least}
					aria-valuemax={frame?.most ?? DOCKED.most}
					aria-valuenow={frame?.width ?? DOCKED.first}
					onKeyDown={steps({
						ArrowLeft: () => frame?.widen(16),
						ArrowRight: () => frame?.widen(-16),
					})}
				/>
			) : null}
			{look === "floating"
				? EDGES.map((name) => (
						<div key={name} {...edge(name)} aria-hidden="true" />
					))
				: null}
		</div>,
		element,
	);
}
