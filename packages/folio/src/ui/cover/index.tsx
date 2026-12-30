import {
	useEffect,
	useLayoutEffect,
	useRef,
	useState,
	useSyncExternalStore,
} from "react";
import { useEditor, useRuntime } from "../context";
import { useKeyboardGone } from "../keyboard/resting";
import type { OpenedCover } from "./host";
import { Magnifier } from "./magnifier";

/** The bar has faded, also where nothing tells that it has. */
const GONE_MS = 220;
const FIELD =
	"input:not([type=button], [type=range], [type=color], [type=checkbox], [type=radio]), textarea, select, [contenteditable]:not([contenteditable=false])";

function useShownCover() {
	const { cover } = useRuntime();
	return useSyncExternalStore(cover.subscribe, cover.getShown, cover.getShown);
}

/** The element over the text: the last thing in what scrolls. */
export function CoverSurface() {
	const shown = useShownCover();
	return shown && !shown.leaving ? (
		<Surface key={shown.opened.id} opened={shown.opened} />
	) : null;
}

function Surface({ opened }: { opened: OpenedCover }) {
	const { t } = useRuntime();
	const element = useRef<HTMLDivElement>(null);
	useLayoutEffect(() => {
		const surface = element.current;
		// Not by a ref: opened from another mode, those around it are not set yet.
		const outer = surface?.parentElement;
		const page = surface?.previousElementSibling;
		if (!surface || !outer || !(page instanceof HTMLElement)) return;
		outer.dataset.covered = "";
		// Also from the keyboard and for screen readers. Where it is not known, the
		// surface still takes every press.
		page.setAttribute("inert", "");
		surface.focus({ preventScroll: true });
		const magnifier = new Magnifier(surface, page, outer);
		opened.magnifier = magnifier;
		const clean = opened.cover.render(surface, opened);
		return () => {
			clean?.();
			magnifier.drop();
			opened.magnifier = null;
			surface.replaceChildren();
			page.removeAttribute("inert");
			delete outer.dataset.covered;
		};
	}, [opened]);
	return (
		// biome-ignore lint/a11y/useSemanticElements: what is in it is up to the plugin
		<div
			ref={element}
			className="fo-cover"
			role="region"
			aria-label={t(opened.cover.title)}
			tabIndex={-1}
		/>
	);
}

/** Its bar at the bottom, the keys, and when it has to close. */
export function CoverControls() {
	const { cover, options, root } = useRuntime();
	const shown = useShownCover();
	const mode = useEditor((s) => s.mode);
	const { readOnly } = options;
	useEffect(() => {
		if (mode !== "wysiwyg" || readOnly) cover.close();
	}, [mode, readOnly, cover]);

	const opened = shown && !shown.leaving ? shown.opened : null;
	useLayoutEffect(() => {
		const editor = root.current;
		if (!editor || !opened) return;
		editor.dataset.cover = "";
		// What is above the text stays in view, but is about writing.
		const tools = editor.querySelectorAll(
			".fo-format-toolbar, .fo-rest, .fo-dock",
		);
		for (const tool of tools) tool.setAttribute("inert", "");
		return () => {
			delete editor.dataset.cover;
			for (const tool of tools) tool.removeAttribute("inert");
		};
	}, [opened, root]);

	useEffect(() => {
		if (!opened) return;
		const onKeyDown = (event: KeyboardEvent) => {
			const { target } = event;
			if (event.defaultPrevented || !(target instanceof Element)) return;
			// Nowhere is as good as here: a press on nothing in particular was the last.
			const here = target === document.body || root.current?.contains(target);
			if (!here || target.closest(FIELD)) return;
			if (event.key === "Escape") cover.back(opened);
			else if (!opened.cover.key?.(event)) return;
			event.preventDefault();
			event.stopPropagation();
		};
		document.addEventListener("keydown", onKeyDown, true);
		return () => document.removeEventListener("keydown", onKeyDown, true);
	}, [opened, cover, root]);

	return shown?.opened.cover.bar ? (
		<Bar
			key={shown.opened.id}
			opened={shown.opened}
			leaving={shown.leaving}
			onGone={() => cover.gone(shown.opened)}
		/>
	) : null;
}

function Bar({
	opened,
	leaving,
	onGone,
}: {
	opened: OpenedCover;
	leaving: boolean;
	onGone(): void;
}) {
	const element = useRef<HTMLDivElement>(null);
	const { root } = useRuntime();
	useLayoutEffect(() => {
		const editor = root.current;
		if (!editor) return;
		editor.dataset.coverBar = "";
		return () => {
			delete editor.dataset.coverBar;
		};
	}, [root]);
	// It comes once the bottom of the screen is still, and leaves by fading only.
	const ready = useKeyboardGone();
	const [placed, setPlaced] = useState(false);
	useLayoutEffect(() => {
		const bar = element.current;
		if (!bar) return;
		const clean = opened.cover.bar?.(bar, opened);
		// Without having been below there is nothing for it to come up from.
		bar.getBoundingClientRect();
		setPlaced(true);
		return () => {
			clean?.();
			bar.replaceChildren();
		};
	}, [opened]);
	const gone = useRef(onGone);
	gone.current = onGone;
	useEffect(() => {
		if (!leaving) return;
		element.current?.setAttribute("inert", "");
		const timer = setTimeout(() => gone.current(), GONE_MS);
		return () => clearTimeout(timer);
	}, [leaving]);
	return (
		// As high as the editor, so that the bar can stay at the end of what is in
		// view where the page around the editor is what scrolls.
		<div className="fo-cover-foot">
			{/* biome-ignore lint/a11y/noStaticElementInteractions: only keeps the focus where it is */}
			<div
				ref={element}
				className="fo-cover-bar"
				data-shown={ready && placed && !leaving ? "" : undefined}
				data-leaving={leaving ? "" : undefined}
				// Its buttons take no focus: the keys go on to the cover.
				onMouseDown={(event) => {
					if (!(event.target as Element).closest("input, textarea, select"))
						event.preventDefault();
				}}
			/>
		</div>
	);
}
