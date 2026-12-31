/**
 * HTML from the clipboard → blocks: what its tags say, and nothing guessed.
 * Pages, chats and office apps that write it their own way are for a plugin
 * (`readPasted`), such as `@yumg/yueclipboard`.
 */
import { domToRuns, normalize, sliceRuns, textOf } from "../model/inline";
import { imageWidth } from "../model/media";
import { createBlock } from "../model/schema";
import type { Block, Run } from "../model/types";
import { blocksToRuns } from "./blockText";

const words = (list: string) => new Set(list.split(" "));
const CONTAINERS = words(
	"P DIV SECTION ARTICLE HEADER FOOTER MAIN ASIDE NAV DETAILS SUMMARY DL DT DD FIGURE FIGCAPTION FORM",
);
const BLOCKS = words("H1 H2 H3 H4 H5 H6 UL OL LI BLOCKQUOTE PRE HR TABLE IMG");
const SKIPPED = words(
	"SCRIPT STYLE META LINK TITLE HEAD TEMPLATE NOSCRIPT SVG IFRAME BUTTON SELECT TEXTAREA INPUT",
);
const isBlock = (node: Node): node is Element =>
	node.nodeType === Node.ELEMENT_NODE &&
	(CONTAINERS.has((node as Element).tagName) ||
		BLOCKS.has((node as Element).tagName));
const hasBlock = (el: Element) =>
	Boolean(el.querySelector([...CONTAINERS, ...BLOCKS].join()));

/** Text as a browser shows it: spaces and line ends are one space, `<br>` a line. */
function inline(nodes: Node[]): Run[] {
	const box = document.createElement("span");
	for (const node of nodes) box.append(node.cloneNode(true));
	const texts = document.createTreeWalker(box, NodeFilter.SHOW_TEXT);
	while (texts.nextNode()) {
		const text = texts.currentNode;
		text.nodeValue = (text.nodeValue ?? "").replace(/\s+/g, " ");
	}
	const runs = normalize(
		domToRuns(box).map((run) =>
			// Addresses that run something, or are only good on that page.
			/^(#|javascript:|vbscript:|data:|file:|about:)/i.test(
				run.marks?.link?.trim() ?? "",
			)
				? { ...run, marks: { ...run.marks, link: undefined } }
				: run,
		),
	);
	const text = textOf(runs);
	const start = text.length - text.trimStart().length;
	return sliceRuns(runs, start, Math.max(start, text.trimEnd().length));
}

const percent = (value: string | null | undefined) => {
	const width = imageWidth(
		value?.endsWith("%") ? Number.parseFloat(value) : undefined,
	);
	return width === undefined ? null : { width };
};

function image(img: Element, caption?: string | null, width?: string) {
	const src = img.getAttribute("src")?.trim();
	// Files of the computer or the page it was copied from.
	if (!src || /^(?!https?:|data:image\/)[a-z][\w+.-]+:/i.test(src)) return [];
	return [
		createBlock("image", {
			src: src.startsWith("//") ? `https:${src}` : src,
			alt: caption?.trim() || img.getAttribute("alt") || "",
			...percent(width || img.getAttribute("width")),
		}),
	];
}

function list(el: Element, indent: number): Block[] {
	const start = Number(el.getAttribute("start"));
	const out: Block[] = [];
	for (const item of Array.from(el.children)) {
		if (/^[UO]L$/.test(item.tagName)) out.push(...list(item, indent + 1));
		if (item.tagName !== "LI") continue;
		const inner = Array.from(item.childNodes);
		const lists = inner.filter((node) => /^[UO]L$/.test(node.nodeName));
		// Only there to move a list in, as pages and our own HTML write it.
		if (
			lists.length &&
			/list-style(-type)?:\s*none/i.test(item.getAttribute("style") ?? "") &&
			inner.every((node) => lists.includes(node) || !node.textContent?.trim())
		) {
			out.push(...lists.flatMap((each) => list(each as Element, indent + 1)));
			continue;
		}
		const box = item.querySelector('input[type="checkbox"]');
		const todo = box?.closest("li") === item;
		const type = todo ? "todo" : el.tagName === "OL" ? "numbered" : "bulleted";
		const rest = document.createElement("div");
		for (const node of inner)
			if (!lists.includes(node as ChildNode)) rest.append(node.cloneNode(true));
		const [first, ...more] = read(rest);
		const text = first?.content && !first.props.indent;
		out.push(
			createBlock(
				type,
				{
					indent,
					...(todo && { checked: box?.hasAttribute("checked") }),
					...(type === "numbered" && !out.length && start > 1 && { start }),
				},
				text ? first.content : [],
			),
			...(first && !text ? [first] : []),
			...more,
			...lists.flatMap((each) => list(each as Element, indent + 1)),
		);
	}
	return out;
}

function table(el: Element): Block[] {
	const rows = Array.from(el.querySelectorAll("tr"))
		.filter((row) => row.closest("table") === el)
		.map((row) =>
			Array.from(row.children).map((cell) => blocksToRuns(read(cell))),
		);
	const width = Math.max(0, ...rows.map((row) => row.length));
	return width
		? [
				createBlock("table", {
					rows: rows.map((row) =>
						Array.from({ length: width }, (_, i) => row[i] ?? []),
					),
					align: Array(width).fill(null),
				}),
			]
		: [];
}

function element(el: Element): Block[] {
	const tag = el.tagName;
	if (/^H[1-6]$/.test(tag))
		return [
			createBlock(
				"heading",
				{ level: Number(tag[1]) },
				blocksToRuns(readInside(el), " "),
			),
		];
	switch (tag) {
		case "UL":
		case "OL":
			return list(el, 0);
		case "LI":
			return read(el);
		case "BLOCKQUOTE":
			return [createBlock("quote", {}, blocksToRuns(read(el)))];
		case "PRE": {
			const language = el
				.querySelector("code")
				?.className.match(/language-([\w+#-]+)/)?.[1];
			const code = (el.textContent ?? "").replace(/^\n|\n$/g, "");
			return [createBlock("code", { code, language: language ?? "" })];
		}
		case "HR":
			return [createBlock("divider")];
		case "IMG":
			return image(el);
		case "TABLE":
			return table(el);
		case "FIGURE": {
			const img = el.querySelector("img");
			if (img && !el.querySelector("table,pre"))
				return image(
					img,
					el.querySelector("figcaption")?.textContent,
					(el as HTMLElement).style.width,
				);
		}
	}
	return read(el);
}

/** The text of a heading, which has no blocks of its own. */
const readInside = (el: Element) =>
	hasBlock(el)
		? read(el)
		: [createBlock("paragraph", {}, inline(Array.from(el.childNodes)))];

function read(el: Element): Block[] {
	const out: Block[] = [];
	let line: Node[] = [];
	const flush = () => {
		const runs = inline(line);
		line = [];
		if (textOf(runs)) out.push(createBlock("paragraph", {}, runs));
	};
	for (const node of Array.from(el.childNodes)) {
		if (node.nodeType === Node.ELEMENT_NODE && SKIPPED.has(node.nodeName))
			continue;
		if (isBlock(node)) {
			flush();
			out.push(...element(node));
		} else if (
			node.nodeType === Node.ELEMENT_NODE &&
			hasBlock(node as Element)
		) {
			// All of it in one <b> or <a>.
			flush();
			out.push(...read(node as Element));
		} else if (node.nodeType !== Node.COMMENT_NODE) line.push(node);
	}
	flush();
	return out;
}

export function htmlToBlocks(html: string): Block[] {
	return read(new DOMParser().parseFromString(html, "text/html").body);
}
