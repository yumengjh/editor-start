import { highlightCode } from "../highlight";

/** Highlight code and open links in a new tab, inside freshly rendered preview HTML. */
export function enhancePreview(root: ParentNode): void {
	for (const code of root.querySelectorAll<HTMLElement>("pre > code")) {
		const lang = code.className.match(/language-([\w+#-]+)/)?.[1] ?? "";
		code.innerHTML = highlightCode(code.textContent ?? "", lang);
	}
	for (const a of root.querySelectorAll<HTMLAnchorElement>("a[href]")) {
		a.target = "_blank";
		a.rel = "noreferrer noopener";
	}
}
