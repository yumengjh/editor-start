import { createRoot } from "react-dom/client";
import { createTranslator } from "../i18n";
import type { PrepareStickersOptions } from "./index";
import { type LeaveHandle, StickerSheet } from "./StickerSheet";

/** The screen in a dialog over everything; see `prepareStickers`. */
export function openStickerSheet(
	files: readonly File[],
	options: PrepareStickersOptions,
): Promise<File[] | null> {
	const t = createTranslator(options);
	const layer = document.createElement("div");
	layer.className = "folio-layer";
	layer.dataset.theme = options.theme ?? "auto";
	// Taps here are never for zooming the page.
	layer.dataset.zoom = "none";
	const dialog = document.createElement("dialog");
	dialog.className = "fo-st";
	dialog.setAttribute("aria-label", t("sticker.prepare"));
	layer.append(dialog);
	document.body.append(layer);
	const before = document.activeElement;
	const { overflow } = document.documentElement.style;
	document.documentElement.style.overflow = "hidden";
	dialog.showModal();
	const root = createRoot(dialog);

	return new Promise((resolve) => {
		let closed = false;
		const finish = (result: File[] | null) => {
			if (closed) return;
			closed = true;
			options.onClose?.();
			dialog.toggleAttribute("data-leaving", true);
			const remove = () => {
				root.unmount();
				dialog.close();
				layer.remove();
				document.documentElement.style.overflow = overflow;
				if (before instanceof HTMLElement && before.isConnected)
					before.focus({ preventScroll: true });
				// Last: whoever waits finds the focus where it was.
				resolve(result);
			};
			if (matchMedia("(prefers-reduced-motion: reduce)").matches) remove();
			else window.setTimeout(remove, 180);
		};
		const handle: LeaveHandle = { leave: null };
		const leave = async () => {
			if (!closed) await handle.leave?.();
			return closed;
		};
		// Escape, and the back button of browsers that send it to dialogs.
		dialog.addEventListener("cancel", (e) => {
			e.preventDefault();
			void leave();
		});
		for (const type of ["keydown", "paste", "copy", "cut"] as const)
			dialog.addEventListener(type, (e) => e.stopPropagation());
		root.render(
			<StickerSheet
				files={files}
				t={t}
				cutout={options.cutout}
				confirm={options.confirm ?? ((text) => window.confirm(text))}
				handle={handle}
				onDone={finish}
			/>,
		);
		options.onOpen?.(leave);
	});
}
