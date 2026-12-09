const tags: Readonly<Record<string, string>> = {
	B: "strong",
	STRONG: "strong",
	I: "em",
	EM: "em",
	STRIKE: "s",
	S: "s",
	DEL: "s",
	U: "u",
	CODE: "code",
	A: "a",
	DIV: "div",
	P: "p",
	BR: "br",
	UL: "ul",
	OL: "ol",
	LI: "li",
	BLOCKQUOTE: "blockquote",
};
const discarded = new Set([
	"SCRIPT",
	"STYLE",
	"TEMPLATE",
	"IFRAME",
	"OBJECT",
	"NOSCRIPT",
	"SVG",
	"MATH",
]);

export function safeHref(input: string): string | undefined {
	const href = input.trim();
	// biome-ignore lint/suspicious/noControlCharactersInRegex: Reject ambiguous browser URL normalization.
	if (!href || /[\u0000-\u001f\u007f]/.test(href)) return;
	try {
		const url = new URL(href);
		if (["http:", "https:", "mailto:"].includes(url.protocol)) return url.href;
	} catch {
		/* Only explicit and approved URL protocols are supported. */
	}
}

/** Copy only the supported DOM shape. No parser output is attached directly. */
export function safeFragment(
	root: ParentNode,
	document: Document,
): DocumentFragment {
	const fragment = document.createDocumentFragment();
	const append = (source: ParentNode, destination: Node) => {
		for (const node of Array.from(source.childNodes)) {
			if (node.nodeType === 3) {
				destination.appendChild(
					document.createTextNode(node.textContent ?? ""),
				);
				continue;
			}
			if (node.nodeType !== 1) continue;
			const element = node as Element;
			if (discarded.has(element.tagName.toUpperCase())) continue;
			const name = tags[element.tagName];
			const href =
				name === "a" ? safeHref(element.getAttribute("href") ?? "") : undefined;
			if (!name || (name === "a" && !href)) {
				append(element, destination);
				continue;
			}
			const safe = document.createElement(name);
			if (href) safe.setAttribute("href", href);
			append(element, safe);
			destination.appendChild(safe);
		}
	};
	append(root, fragment);
	return fragment;
}

export function readHTML(surface: HTMLElement): string {
	const document = surface.ownerDocument;
	const output = document.createElement("div");
	output.append(safeFragment(surface, document));
	return output.innerHTML;
}
