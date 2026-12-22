import type { Runtime } from "./context";

/** Show an image over the page. A native modal dialog: Escape closes it and focus returns. */
export function openLightbox(
	{ layer, t }: Pick<Runtime, "layer" | "t">,
	image: { src: string; alt: string },
) {
	const dialog = document.createElement("dialog");
	dialog.className = "fo-lightbox";
	dialog.setAttribute("aria-label", image.alt || t("image.view"));
	const img = document.createElement("img");
	img.src = image.src;
	img.alt = image.alt;
	const close = document.createElement("button");
	close.type = "button";
	close.className = "fo-lightbox-close";
	close.title = t("help.close");
	close.setAttribute("aria-label", t("help.close"));
	close.textContent = "×";
	dialog.append(img, close);
	dialog.addEventListener("click", () => dialog.close());
	// Keys pressed here are not for the editor.
	dialog.addEventListener("keydown", (e) => e.stopPropagation());
	dialog.addEventListener("close", () => dialog.remove());
	layer.append(dialog);
	dialog.showModal();
}
