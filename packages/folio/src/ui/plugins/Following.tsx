import { useCallback, useLayoutEffect, useRef } from "react";
import { scrollRoom } from "../../dom/scrollRoom";
import type { PluginPanel } from "../../plugin";
import { useRuntime } from "../context";
import { keepCaret } from "../domView";
import { floatingPortal, useDismiss } from "../floating";
import { keyboardViewport } from "../keyboard/viewport";
import { SCROLLER_SELECTOR, scrollport } from "../virtual/blockGeometry";
import { PanelContent, type PanelRequest } from "./panels";

/** Between the panel and what it is about, and to the edges of the screen. */
const GAP = 8;
/** Up to this width it is a phone, where the panel is as wide as the screen. */
const NARROW = 720;
/** The keyboard reports its height again within this time while it slides. */
const STILL_MS = 120;
/** A hardware keyboard never comes. */
const WAIT_MS = 500;

/** What can be seen of the page: a phone's keyboard takes away from it. */
function screen() {
	const vv = window.visualViewport;
	const top = vv?.offsetTop ?? 0;
	return { top, bottom: top + (vv?.height ?? window.innerHeight) };
}

/** A panel with a field that stays with what it changes: `PluginPanel.follows`. */
export function Following({
	panel,
	request,
	close,
}: {
	panel: PluginPanel;
	request: PanelRequest;
	close(): void;
}) {
	const { t, layer, root, panels } = useRuntime();
	const ref = useRef<HTMLDivElement>(null);
	const about = useRef<HTMLElement | null>(null);
	/** Where it went first: it does not jump about while one types. */
	const kept = useRef<{ left: number; above: boolean } | null>(null);

	const find = useCallback(() => {
		const { trigger, blockIds } = request;
		const own = typeof trigger === "function" ? trigger() : trigger;
		about.current =
			own instanceof HTMLElement && own.isConnected
				? own
				: (root.current?.querySelector<HTMLElement>(
						`.fo-blk[data-block-id="${CSS.escape(blockIds?.[0] ?? "")}"]`,
					) ?? null);
		return about.current;
	}, [request, root]);
	find();
	useDismiss(ref, close, true, about);

	/** `reveal`: bring what it is about into view, too. */
	const place = useCallback(
		(reveal: boolean) => {
			const el = ref.current;
			const anchor = find();
			const editor = root.current;
			if (!el || !anchor || !editor) return;
			const { top, bottom } = screen();
			const wide = window.innerWidth > NARROW || !panels.dock;
			el.toggleAttribute("data-wide", wide);
			// It stands where the tools are, which make room for it.
			for (const part of [editor, layer])
				part.toggleAttribute("data-following", !wide);
			el.style.maxHeight = `${bottom - top - 2 * GAP}px`;
			const height = el.offsetHeight;
			const scroller = anchor.closest<HTMLElement>(SCROLLER_SELECTOR);
			if (!wide) {
				const at = bottom - height - GAP;
				el.style.left = `${GAP}px`;
				el.style.top = `${at}px`;
				// The last line of a document, too, can be scrolled to above it.
				editor.style.setProperty("--fo-dock", "0px");
				editor.style.setProperty(
					"--fo-dock",
					`${Math.max(0, editor.getBoundingClientRect().bottom - at)}px`,
				);
			}
			if (reveal && scroller) {
				const port = scrollport(scroller);
				const first = Math.max(top, port.top + scrollRoom(scroller).top) + GAP;
				editor.style.setProperty(
					"--fo-following-room",
					`${Math.max(0, Math.round(bottom - height - 2 * GAP - first))}px`,
				);
				const { top: from, bottom: to } = anchor.getBoundingClientRect();
				// The panel is never over what it is about, if both have room.
				const clear =
					to + 2 * GAP + height <= Math.min(bottom, port.bottom) ||
					from - GAP - height >= first;
				const last =
					wide && clear
						? Math.min(bottom, port.bottom) - GAP
						: bottom - height - 2 * GAP;
				if (from < first || to - from > last - first)
					scroller.scrollTop -= first - from;
				else if (to > last) scroller.scrollTop += to - last;
			}
			if (!wide) return;
			const box = anchor.getBoundingClientRect();
			const under = box.bottom + GAP;
			const over = box.top - GAP - height;
			const width = el.offsetWidth;
			kept.current ??= {
				left: box.left + box.width / 2 - width / 2,
				above: under + height > bottom - GAP && over >= top + GAP,
			};
			const { left, above } = kept.current;
			el.dataset.side = above ? "above" : "below";
			el.style.left = `${Math.max(GAP, Math.min(left, window.innerWidth - width - GAP))}px`;
			el.style.top = `${Math.max(top + GAP, Math.min(above ? over : under, bottom - height - GAP))}px`;
		},
		[find, layer, panels, root],
	);

	useLayoutEffect(() => {
		const el = ref.current;
		const editor = root.current;
		if (!el) return;
		place(true);
		// Under the finger that opened it: the keyboard comes up for nothing else.
		el.querySelector<HTMLElement>("input, textarea")?.focus({
			preventScroll: true,
		});
		const phone = !el.hasAttribute("data-wide");
		let timer = 0;
		const show = () => el.setAttribute("data-ready", "");
		// It would be at the bottom first and jump up with the keyboard.
		if (!phone || keyboardViewport.read().open) show();
		else timer = window.setTimeout(show, WAIT_MS);
		const frame = requestAnimationFrame(() => place(true));
		const onResize = () => {
			place(true);
			if (el.hasAttribute("data-ready")) return;
			window.clearTimeout(timer);
			timer = window.setTimeout(show, STILL_MS);
		};
		const onScroll = (e: Event) => {
			if (!(e.target instanceof Node && el.contains(e.target))) place(false);
		};
		const observer = new ResizeObserver(() => place(true));
		observer.observe(el);
		const anchor = find();
		if (anchor) observer.observe(anchor);
		const vv = window.visualViewport;
		vv?.addEventListener("resize", onResize);
		vv?.addEventListener("scroll", onScroll);
		window.addEventListener("resize", onResize);
		document.addEventListener("scroll", onScroll, true);
		return () => {
			window.clearTimeout(timer);
			cancelAnimationFrame(frame);
			observer.disconnect();
			vv?.removeEventListener("resize", onResize);
			vv?.removeEventListener("scroll", onScroll);
			window.removeEventListener("resize", onResize);
			document.removeEventListener("scroll", onScroll, true);
			editor?.style.removeProperty("--fo-dock");
			editor?.style.removeProperty("--fo-following-room");
			for (const part of [editor, layer])
				part?.removeAttribute("data-following");
		};
	}, [place, find, layer, root]);

	return floatingPortal(
		ref,
		<div
			ref={ref}
			className="fo-floating fo-plugin-panel fo-following"
			data-panel={request.name}
			role="dialog"
			aria-label={t(panel.title)}
			onMouseDown={keepCaret}
		>
			<PanelContent panel={panel} request={request} close={close} />
		</div>,
		layer,
	);
}
