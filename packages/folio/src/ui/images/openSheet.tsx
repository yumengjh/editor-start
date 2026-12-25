import { createRoot } from "react-dom/client";
import type { Runtime } from "../context";
import { ImageSheet, type LeaveHandle } from "./ImageSheet";
import type { Cover } from "./index";

/** The screen that crops and turns a picture, over everything. */
export function openSheet(
	{ layer, t, confirm }: Pick<Runtime, "layer" | "t" | "confirm">,
	image: { src: string; name: string },
	cover: Cover,
): Promise<File | null> {
	const dialog = document.createElement("dialog");
	dialog.className = "fo-st";
	dialog.setAttribute("aria-label", t("image.edit"));
	layer.append(dialog);
	const before = document.activeElement;
	dialog.showModal();
	const root = createRoot(dialog);
	return new Promise((resolve) => {
		const handle: LeaveHandle = { leave: null };
		const uncover = cover(async () => handle.leave?.());
		let closed = false;
		const finish = (file: File | null) => {
			if (closed) return;
			closed = true;
			uncover();
			dialog.toggleAttribute("data-leaving", true);
			const remove = () => {
				root.unmount();
				dialog.close();
				dialog.remove();
				if (before instanceof HTMLElement && before.isConnected)
					before.focus({ preventScroll: true });
			};
			if (matchMedia("(prefers-reduced-motion: reduce)").matches) remove();
			else window.setTimeout(remove, 180);
			// At once: what is under it changes while it still covers that.
			resolve(file);
		};
		// Escape, and the back button of browsers that send it to dialogs.
		dialog.addEventListener("cancel", (e) => {
			e.preventDefault();
			void handle.leave?.();
		});
		for (const type of ["keydown", "paste", "copy", "cut"] as const)
			dialog.addEventListener(type, (e) => e.stopPropagation());
		root.render(
			<ImageSheet
				src={image.src}
				name={image.name}
				t={t}
				confirm={confirm}
				handle={handle}
				onDone={finish}
			/>,
		);
	});
}
