/**
 * Mail, Word and most editors of web pages keep the tags of what is pasted, but
 * have no look for them: a table has no lines there, and code is like any text.
 * So the look is written into the elements. The colours are of no theme, since
 * the page they go to has its own.
 */
const LOOKS: [selector: string, css: string][] = [
	["table", "border-collapse: collapse"],
	["th, td", "border: 1px solid #c9ced6; padding: 6px 10px"],
	["th", "background-color: #f3f4f6; font-weight: 600"],
	[
		"pre",
		"background-color: #f3f4f6; padding: 10px 12px; font-family: Menlo, Consolas, monospace; white-space: pre-wrap",
	],
	[
		":not(pre) > code",
		"background-color: #f3f4f6; padding: 1px 4px; font-family: Menlo, Consolas, monospace",
	],
	[
		"blockquote",
		"border-left: 3px solid #c9ced6; margin-left: 0; padding-left: 12px",
	],
	[
		"div.callout",
		"background-color: #f3f4f6; border-left: 3px solid #8b95a5; padding: 6px 12px",
	],
];

export function withLooks(html: string): string {
	if (!/<(?:table|pre|code|blockquote)\b|class="callout/.test(html))
		return html;
	const { body } = new DOMParser().parseFromString(html, "text/html");
	for (const [selector, css] of LOOKS)
		for (const el of Array.from(body.querySelectorAll(selector))) {
			const own = el.getAttribute("style");
			// What the document says itself comes last, and wins.
			el.setAttribute("style", own ? `${css}; ${own}` : css);
		}
	return body.innerHTML;
}
