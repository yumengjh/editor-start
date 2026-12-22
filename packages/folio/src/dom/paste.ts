import { parseMarkdown } from "../markdown";
import { domToRuns, normalize } from "../model/inline";
import { imageWidth } from "../model/media";
import { createBlock } from "../model/schema";
import type { Block, Run } from "../model/types";
import { BLOCKS_MIME } from "../store/commands";

const BLOCKISH = new Set([
	"P",
	"DIV",
	"H1",
	"H2",
	"H3",
	"H4",
	"H5",
	"H6",
	"UL",
	"OL",
	"LI",
	"BLOCKQUOTE",
	"PRE",
	"HR",
	"TABLE",
	"FIGURE",
	"IMG",
	"SECTION",
	"ARTICLE",
	"HEADER",
	"FOOTER",
	"MAIN",
]);

function trimRuns(runs: Run[]): Run[] {
	const out = normalize(runs.map((r) => ({ ...r })));
	if (out.length) out[0] = { ...out[0], text: out[0].text.replace(/^\s+/, "") };
	const last = out.length - 1;
	if (last >= 0)
		out[last] = { ...out[last], text: out[last].text.replace(/\s+$/, "") };
	return normalize(
		out.map((r) => ({
			...r,
			text: r.text.replace(/[ \t\r\n]+/g, (m) =>
				m.includes("\n") && r.marks?.code ? m : " ",
			),
		})),
	);
}

function inlineRuns(el: Node): Run[] {
	return trimRuns(domToRuns(el));
}

function hasBlockChild(el: Element) {
	return Array.from(el.children).some((c) => BLOCKISH.has(c.tagName));
}

function listBlocks(list: Element, indent: number, out: Block[]) {
	const ordered = list.tagName === "OL";
	for (const li of Array.from(list.children)) {
		if (li.tagName !== "LI") continue;
		const clone = li.cloneNode(true) as Element;
		for (const nested of Array.from(clone.querySelectorAll("ul,ol")))
			nested.remove();
		const checkbox = clone.querySelector(
			'input[type="checkbox"]',
		) as HTMLInputElement | null;
		checkbox?.remove();
		const type = checkbox ? "todo" : ordered ? "numbered" : "bulleted";
		const props: Record<string, unknown> = { indent };
		if (checkbox)
			props.checked = checkbox.checked || checkbox.hasAttribute("checked");
		out.push(createBlock(type, props, inlineRuns(clone)));
		for (const nested of Array.from(li.children)) {
			if (nested.tagName === "UL" || nested.tagName === "OL") {
				listBlocks(nested, indent + 1, out);
			}
		}
	}
}

function percentWidth(value: string | null) {
	const width = imageWidth(
		value?.endsWith("%") ? Number.parseFloat(value) : undefined,
	);
	return width === undefined ? null : { width };
}

function walk(el: Element, out: Block[]) {
	let inline: Node[] = [];
	const flushInline = () => {
		if (!inline.length) return;
		const wrapper = document.createElement("span");
		for (const n of inline) wrapper.appendChild(n.cloneNode(true));
		const runs = inlineRuns(wrapper);
		if (runs.length) out.push(createBlock("paragraph", {}, runs));
		inline = [];
	};
	for (const node of Array.from(el.childNodes)) {
		if (
			node.nodeType !== Node.ELEMENT_NODE ||
			!BLOCKISH.has((node as Element).tagName)
		) {
			if (
				node.nodeType === Node.ELEMENT_NODE &&
				(node as Element).tagName === "BR"
			) {
				inline.push(document.createTextNode("\n"));
			} else inline.push(node);
			continue;
		}
		flushInline();
		const child = node as HTMLElement;
		const tag = child.tagName;
		if (/^H[1-6]$/.test(tag)) {
			out.push(
				createBlock("heading", { level: Number(tag[1]) }, inlineRuns(child)),
			);
		} else if (tag === "UL" || tag === "OL") {
			listBlocks(child, 0, out);
		} else if (tag === "BLOCKQUOTE") {
			out.push(createBlock("quote", {}, trimRuns(domToRuns(child))));
		} else if (tag === "PRE") {
			const code = child.querySelector("code");
			const lang = code?.className.match(/language-([\w+-]+)/)?.[1] ?? "";
			out.push(
				createBlock("code", {
					code: child.textContent?.replace(/\n$/, "") ?? "",
					language: lang,
				}),
			);
		} else if (tag === "HR") {
			out.push(createBlock("divider"));
		} else if (tag === "IMG") {
			const src = child.getAttribute("src");
			if (src)
				out.push(
					createBlock("image", {
						src,
						alt: child.getAttribute("alt") ?? "",
						...percentWidth(child.getAttribute("width")),
					}),
				);
		} else if (tag === "FIGURE") {
			const img = child.querySelector("img");
			if (img?.getAttribute("src")) {
				out.push(
					createBlock("image", {
						src: img.getAttribute("src"),
						alt:
							child.querySelector("figcaption")?.textContent ??
							img.getAttribute("alt") ??
							"",
						...percentWidth(child.style.width || img.getAttribute("width")),
					}),
				);
			}
		} else if (tag === "TABLE") {
			const rows = Array.from(child.querySelectorAll("tr")).map((tr) =>
				Array.from(tr.children).map((cell) => inlineRuns(cell)),
			);
			const cols = Math.max(0, ...rows.map((r) => r.length));
			if (cols) {
				const filled = rows.map((r) =>
					Array.from({ length: cols }, (_, i) => r[i] ?? []),
				);
				out.push(
					createBlock("table", { rows: filled, align: Array(cols).fill(null) }),
				);
			}
		} else if (tag === "LI") {
			out.push(createBlock("bulleted", { indent: 0 }, inlineRuns(child)));
		} else if (hasBlockChild(child)) {
			walk(child, out);
		} else {
			const runs = inlineRuns(child);
			if (runs.length) out.push(createBlock("paragraph", {}, runs));
		}
	}
	flushInline();
}

export function htmlToBlocks(html: string): Block[] {
	const doc = new DOMParser().parseFromString(html, "text/html");
	const out: Block[] = [];
	walk(doc.body, out);
	return out;
}

export const isMarkdownFile = (file: File) =>
	/\.(md|markdown|txt)$/i.test(file.name);

export type PastePayload =
	| { kind: "blocks"; blocks: Block[] }
	| { kind: "text"; text: string }
	| { kind: "files"; files: File[] };

/** Decide how clipboard data should land in the editor. */
export function readClipboard(data: DataTransfer): PastePayload | null {
	const own = data.getData(BLOCKS_MIME);
	if (own) {
		try {
			return { kind: "blocks", blocks: JSON.parse(own) as Block[] };
		} catch {
			/* fall through */
		}
	}
	if (data.files.length)
		return { kind: "files", files: Array.from(data.files) };
	const html = data.getData("text/html");
	const text = data.getData("text/plain");
	// Code editors put plain text in styled <div>/<span>s: prefer the text then.
	if (
		html &&
		/<(h[1-6]|ul|ol|li|table|blockquote|pre|img|strong|b|em|i|a|code|hr|s|del)[\s>]/i.test(
			html,
		)
	) {
		const blocks = htmlToBlocks(html);
		// A single paragraph is just inline text (keeps marks).
		if (blocks.length) return { kind: "blocks", blocks };
	}
	if (!text) return null;
	if (
		/\n/.test(text.trim()) ||
		/^(#{1,6} |[-*+] |\d+\. |> |```|\||!\[|<img\s)/.test(text)
	) {
		const blocks = parseMarkdown(text);
		if (blocks.length) return { kind: "blocks", blocks };
	}
	return { kind: "text", text: text.replace(/\r\n?/g, "\n") };
}
