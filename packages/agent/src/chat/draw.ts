import { make } from "../editor";
import { type Block, type Inline, type Piece, parse } from "./markdown";

const el = <K extends keyof HTMLElementTagNameMap>(tag: K) =>
	document.createElement(tag);

function drawInline(parent: Node, inside: Inline[]) {
	for (const part of inside) {
		if (typeof part === "string") {
			parent.appendChild(document.createTextNode(part));
			continue;
		}
		if (part.kind === "break") {
			parent.appendChild(el("br"));
			continue;
		}
		if (part.kind === "code") {
			const code = el("code");
			code.textContent = part.text;
			parent.appendChild(code);
			continue;
		}
		if (part.kind === "link") {
			// Where it leads is always written: what a link says is up to the model.
			if (part.label && part.label !== part.url)
				parent.appendChild(document.createTextNode(`${part.label} `));
			const link = make("a", "ya-link", part.url);
			link.href = part.url;
			link.target = "_blank";
			link.rel = "noopener noreferrer nofollow";
			parent.appendChild(link);
			continue;
		}
		const inner = el(part.kind);
		drawInline(inner, part.inside);
		parent.appendChild(inner);
	}
}

function drawBlock(block: Block): HTMLElement {
	switch (block.kind) {
		case "heading": {
			const heading = el("p");
			heading.className = "ya-heading";
			heading.setAttribute("role", "heading");
			// Below the title of the panel.
			heading.setAttribute("aria-level", String(Math.min(6, block.level + 2)));
			drawInline(heading, block.inside);
			return heading;
		}
		case "text": {
			const text = el("p");
			drawInline(text, block.inside);
			return text;
		}
		case "code": {
			const code = el("code");
			code.textContent = block.text;
			const box = make("pre", "ya-code", code);
			box.tabIndex = 0;
			return box;
		}
		case "quote": {
			const quote = el("blockquote");
			quote.append(...block.blocks.map(drawBlock));
			return quote;
		}
		case "list": {
			const list = el(block.start === null ? "ul" : "ol");
			if (block.start !== null && block.start !== 1)
				list.setAttribute("start", String(block.start));
			for (const item of block.items) {
				const line = el("li");
				if (item.checked !== undefined) {
					const box = make("span", "ya-box");
					box.setAttribute("role", "img");
					box.setAttribute("aria-label", item.checked ? "✓" : "○");
					box.toggleAttribute("data-on", item.checked);
					line.className = "ya-task";
					line.append(box);
				}
				const body = item.blocks.map(drawBlock);
				if (item.checked === undefined) line.append(...body);
				else line.append(make("div", "", ...body));
				list.append(line);
			}
			return list;
		}
		case "table": {
			const [head, ...rows] = block.rows;
			const table = el("table");
			const drawRow = (cells: Inline[][], tag: "th" | "td") => {
				const row = el("tr");
				cells.forEach((cell, i) => {
					const box = el(tag);
					if (block.align[i]) box.style.textAlign = block.align[i] as string;
					drawInline(box, cell);
					row.append(box);
				});
				return row;
			};
			const top = el("thead");
			top.append(drawRow(head, "th"));
			const body = el("tbody");
			body.append(...rows.map((row) => drawRow(row, "td")));
			table.append(top, body);
			return make("div", "ya-table", table);
		}
		case "rule":
			return el("hr");
	}
}

/**
 * Makes `old` what `next` is, and leaves alone all that is the same. Words that
 * go on are only added to: what is selected in them stays selected.
 */
function morph(old: Node, next: Node) {
	if (old.nodeName !== next.nodeName) {
		old.parentNode?.replaceChild(next, old);
		return;
	}
	if (old instanceof Text && next instanceof Text) {
		if (old.data === next.data) return;
		if (next.data.startsWith(old.data))
			old.appendData(next.data.slice(old.data.length));
		else old.data = next.data;
		return;
	}
	if (old instanceof Element && next instanceof Element) {
		for (const { name } of [...old.attributes])
			if (!next.hasAttribute(name)) old.removeAttribute(name);
		for (const { name, value } of [...next.attributes])
			if (old.getAttribute(name) !== value) old.setAttribute(name, value);
	}
	const mine = [...old.childNodes];
	const others = [...next.childNodes];
	others.forEach((other, i) => {
		if (mine[i]) morph(mine[i], other);
		else old.appendChild(other);
	});
	for (const more of mine.slice(others.length)) more.remove();
}

/** Markdown that may still be on its way: blocks that are done are not drawn again. */
export function drawMarkdown(element: HTMLElement) {
	let pieces: Piece[] = [];
	let drawn = "";
	let wasOpen: boolean | undefined;
	return {
		update(text: string, open: boolean) {
			if (text === drawn && open === wasOpen) return;
			const next = parse(text, open);
			next.forEach((piece, i) => {
				const old = element.children[i];
				// The last one also has to be closed when nothing more comes.
				const same =
					pieces[i]?.raw === piece.raw &&
					(i < next.length - 1 || open === wasOpen) &&
					i < pieces.length - 1;
				if (same) return;
				const fresh = drawBlock(piece.block);
				if (old) morph(old, fresh);
				else element.append(fresh);
			});
			while (element.children.length > next.length)
				element.lastElementChild?.remove();
			pieces = next;
			drawn = text;
			wasOpen = open;
		},
	};
}
