/** The source of a formula on a page of someone else, where it is kept there. */

const TEX = 'annotation[encoding="application/x-tex"]';
/** Wikipedia puts it around everything. */
const withoutStyle = (tex: string) =>
	/^\{\\(?:displaystyle|textstyle)\s([\s\S]*)\}$/.exec(tex)?.[1] ?? tex;

/**
 * KaTeX (ChatGPT, Notion and many more), MathJax, MathML with its source
 * (Wikipedia, arXiv), and SiYuan. Null: it is none, or does not tell.
 */
export function texFrom(element: Element): string | null {
	const name = element.localName;
	let tex: string | null | undefined;
	if (element.matches(".katex, .katex-display, mjx-container, math"))
		tex =
			element.querySelector(TEX)?.textContent ??
			(name === "math" ? element : element.querySelector("math"))?.getAttribute(
				"alttext",
			);
	else if (name === "span" && element.matches(".mwe-math-element"))
		tex =
			element.querySelector(TEX)?.textContent ??
			element.querySelector("math")?.getAttribute("alttext") ??
			element.querySelector("img")?.getAttribute("alt");
	else if (element.matches('div[data-subtype="math"][data-content]'))
		tex = element.getAttribute("data-content");
	else if (name === "span" && element.hasAttribute("data-content")) {
		const type = element.getAttribute("data-type") ?? "";
		if (/(^|\s)inline-math(\s|$)/.test(type))
			tex = element.getAttribute("data-content");
	}
	return tex ? withoutStyle(tex.trim()) || null : null;
}
