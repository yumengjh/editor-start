import { useCallback, useEffect, useRef, useState } from "react";
import {
	getOffsets,
	type Offsets,
	rangeForOffsets,
	setOffsets,
} from "../dom/selection";
import { markOf } from "../model/textStyles";
import type { MarkKey } from "../model/types";
import { CustomButton } from "./CustomButton";
import { owns, type Runtime, useRuntime } from "./context";
import {
	type Anchor,
	floatingPortal,
	useDismiss,
	useFloating,
} from "./floating";
import { Icons } from "./icons";
import { useButtons } from "./plugins/useButtons";
import { type RichController, richControllers } from "./RichText";
import { PaletteControl } from "./StyleControls";
import { paintRange } from "./selection/paint";

interface ToolbarState {
	el: HTMLElement;
	controller: RichController;
	anchor: Anchor;
	marks: Partial<Record<MarkKey, boolean>>;
	style: ReturnType<RichController["state"]>["style"];
	link?: string;
}

const BUTTONS = [
	{ key: "bold", Icon: Icons.Bold, label: "format.bold", kbd: "B" },
	{ key: "italic", Icon: Icons.Italic, label: "format.italic", kbd: "I" },
	{
		key: "underline",
		Icon: Icons.Underline,
		label: "format.underline",
		kbd: "U",
	},
	{ key: "strike", Icon: Icons.Strike, label: "format.strike", kbd: "⇧X" },
	{ key: "code", Icon: Icons.CodeInline, label: "format.code", kbd: "E" },
] as const;

function currentSelection(runtime: Runtime): ToolbarState | null {
	const sel = window.getSelection();
	if (!sel || sel.rangeCount === 0) return null;
	const node = sel.anchorNode;
	const host = (
		node?.nodeType === Node.ELEMENT_NODE
			? (node as Element)
			: node?.parentElement
	)?.closest<HTMLElement>("[data-rich]");
	if (!host || !owns(runtime, host)) return null;
	const controller = richControllers.get(host);
	if (!controller || controller.readOnly) return null;
	const range = sel.getRangeAt(0);
	if (!host.contains(range.endContainer)) return null;
	const state = controller.state();
	if (state.collapsed) return null;
	// A cross-block selection keeps a collapsed caret at its start: anchor
	// above the selected text of the start block instead.
	const cross = runtime.store.textRange();
	const hostId = host.closest<HTMLElement>("[data-block-id]")?.dataset.blockId;
	const crossRange =
		cross && cross.start.blockId === hostId
			? rangeForOffsets(host, cross.start.offset, host.textContent?.length ?? 0)
			: null;
	const crossRect = crossRange?.getBoundingClientRect();
	const rect = crossRect?.width ? crossRect : range.getBoundingClientRect();
	return {
		el: host,
		controller,
		anchor: {
			left: rect.left,
			top: rect.top,
			bottom: rect.bottom,
			width: rect.width,
		},
		marks: state.marks,
		style: state.style,
		link: state.link,
	};
}

export function InlineToolbar() {
	const runtime = useRuntime();
	const { t, layer, mac } = runtime;
	const [state, setState] = useState<ToolbarState | null>(null);
	const [linking, setLinking] = useState<{
		el: HTMLElement;
		offsets: Offsets;
		anchor: Anchor;
	} | null>(null);
	const [href, setHref] = useState("");
	const pointerDown = useRef(false);
	const ref = useRef<HTMLDivElement>(null);
	const input = useRef<HTMLInputElement>(null);

	const refresh = useCallback(() => {
		if (pointerDown.current) return;
		setState(
			// Phones show their own menu here; the keyboard toolbar has the format.
			runtime.options.inlineToolbar &&
				!runtime.options.keyboardToolbar &&
				runtime.store.state.settings.inlineToolbar
				? currentSelection(runtime)
				: null,
		);
	}, [runtime]);

	useEffect(() => {
		const onSel = () => refresh();
		const onDown = (e: PointerEvent) => {
			if (ref.current?.contains(e.target as Node)) return;
			// What a button here has opened is a part of it.
			if ((e.target as Element).closest?.(".fo-palette-menu")) return;
			pointerDown.current = true;
			setState(null);
		};
		const onUp = () => {
			pointerDown.current = false;
			setTimeout(refresh, 0);
		};
		const onScroll = () => setState(null);
		document.addEventListener("selectionchange", onSel);
		document.addEventListener("pointerdown", onDown, true);
		document.addEventListener("pointerup", onUp, true);
		document.addEventListener("scroll", onScroll, true);
		return () => {
			document.removeEventListener("selectionchange", onSel);
			document.removeEventListener("pointerdown", onDown, true);
			document.removeEventListener("pointerup", onUp, true);
			document.removeEventListener("scroll", onScroll, true);
		};
	}, [refresh]);

	const openLink = useCallback((s: ToolbarState | null) => {
		if (!s) return;
		const offsets = getOffsets(s.el);
		if (!offsets) return;
		setHref(s.link ?? "");
		setLinking({ el: s.el, offsets, anchor: s.anchor });
		setTimeout(() => input.current?.focus(), 0);
	}, []);

	useEffect(() => {
		const onLink = () => openLink(currentSelection(runtime));
		runtime.linkListeners.add(onLink);
		return () => {
			runtime.linkListeners.delete(onLink);
		};
	}, [openLink, runtime]);

	// The press goes on to where it was meant for: nothing to put back.
	const leaveLink = useCallback(() => setLinking(null), []);
	useDismiss(ref, leaveLink, Boolean(linking));

	// With the caret in the field, the browser no longer shows what it is for.
	useEffect(() => {
		if (!linking) return;
		const { el, offsets } = linking;
		return paintRange(rangeForOffsets(el, offsets.start, offsets.end));
	}, [linking]);

	/** Back in the text, with the same part selected. */
	const reselect = () => {
		if (!linking) return;
		const { el, offsets } = linking;
		el.focus({ preventScroll: true });
		setOffsets(el, offsets.start, offsets.end);
		setLinking(null);
		setTimeout(refresh, 0);
	};

	const applyLink = (value: string | null) => {
		if (!linking) return;
		reselect();
		const controller = richControllers.get(linking.el);
		let url = value?.trim() ?? "";
		if (url && !/^([a-z][\w+.-]*:|#|\/|\.)/i.test(url)) url = `https://${url}`;
		controller?.setLink(url || null);
	};

	const buttons = useButtons().filter((button) => button.in.inline);
	const palettes = runtime.extras.textStyles.filter((style) => style.palette);
	const shown = linking ?? state;
	const pos = useFloating(ref, shown?.anchor ?? null, {
		placement: "above",
		align: "center",
		offset: 8,
	});
	if (!shown || typeof document === "undefined") return null;

	return floatingPortal(
		ref,
		// biome-ignore lint/a11y/noStaticElementInteractions: keeps the text selection while clicking toolbar buttons
		<div
			ref={ref}
			className="fo-floating fo-inline-toolbar"
			style={pos ? { left: pos.left, top: pos.top } : { visibility: "hidden" }}
			onMouseDown={(e) => {
				if (!(e.target as HTMLElement).closest("input")) e.preventDefault();
			}}
		>
			{linking ? (
				<form
					className="fo-link-form"
					onSubmit={(e) => {
						e.preventDefault();
						applyLink(href);
					}}
				>
					<Icons.Link size={15} />
					<input
						ref={input}
						value={href}
						placeholder={t("format.linkPlaceholder")}
						onChange={(e) => setHref(e.target.value)}
						onKeyDown={(e) => {
							if (e.key !== "Escape" || e.nativeEvent.isComposing) return;
							// Only the field closes, and the link stays as it was.
							e.preventDefault();
							e.stopPropagation();
							reselect();
						}}
					/>
					<button
						type="submit"
						className="fo-icon-btn sm"
						title={t("format.apply")}
					>
						<Icons.Check size={15} />
					</button>
					{href ? (
						<button
							type="button"
							className="fo-icon-btn sm"
							title={t("format.unlink")}
							onClick={() => applyLink(null)}
						>
							<Icons.Unlink size={15} />
						</button>
					) : null}
				</form>
			) : state ? (
				<>
					{BUTTONS.map(({ key, Icon, label, kbd }) => (
						<button
							key={key}
							type="button"
							className={`fo-icon-btn${state.marks[key] ? " on" : ""}`}
							title={`${t(label)}  ${mac ? "⌘" : "Ctrl+"}${kbd}`}
							onClick={() => {
								state.controller.toggle(key);
								setTimeout(refresh, 0);
							}}
						>
							<Icon size={16} />
						</button>
					))}
					{palettes.length || buttons.length ? (
						<span className="fo-sep" />
					) : null}
					{palettes.map((of) => (
						<PaletteControl
							key={of.key}
							of={of}
							current={state.style[markOf(of)]}
							above
							onPick={(value) => {
								state.controller.setStyle(markOf(of), value);
								setTimeout(refresh, 0);
							}}
						/>
					))}
					{buttons.map((button) => (
						<CustomButton key={button.key} item={button} keepFocus />
					))}
				</>
			) : null}
		</div>,
		layer,
	);
}
