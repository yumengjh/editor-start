import {
	type AgentEditor,
	iconButton,
	make,
	pressable,
	setText,
} from "../editor";
import { icons } from "../icons";
import { copyBoth, copyText } from "./copy";
import {
	type Block,
	type Coloured,
	coloured,
	type Inline,
	labelOf,
	type Piece,
	parse,
	plain,
} from "./markdown";

type T = AgentEditor["t"];

interface Drawing {
	/** Without it there are no buttons, and nothing is folded. */
	t?: T;
	/** More is on its way. */
	open: boolean;
}

/**
 * A block with buttons, or with something the user did to it. It is kept and
 * told what is new, where others are compared with a fresh one.
 */
interface Part {
	block: Block;
	update(block: Block): void;
	/** Nothing more comes. */
	settle?(): void;
}
const parts = new WeakMap<Node, Part>();
type Of<Kind extends Block["kind"]> = Extract<Block, { kind: Kind }>;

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
		if (part.kind === "code" || part.kind === "math") {
			const code = el("code");
			if (part.kind === "math") code.className = "ya-math";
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

/** An icon that says for a while that it is done. */
function copyButton(t: T, label: string, copy: () => Promise<boolean>) {
	let timer = 0;
	const button = iconButton(icons.copy, label, async () => {
		const done = await copy();
		window.clearTimeout(timer);
		show(done);
		timer = window.setTimeout(() => show(false), 1600);
	});
	const show = (done: boolean) => {
		const icon = button.firstElementChild;
		if (icon) icon.innerHTML = done ? icons.check : icons.copy;
		const text = done ? t("agent.chat.copied") : label;
		button.setAttribute("aria-label", text);
		button.title = text;
	};
	return button;
}

/* ---------------------------------- code --------------------------------- */

/** More lines are folded: 15 of them are shown then, see the styles. */
const MANY_LINES = 18;

/** Those before the first that is new are not touched. */
function drawColours(
	code: HTMLElement,
	old: readonly Coloured[],
	next: readonly Coloured[],
) {
	let same = 0;
	while (
		same < old.length &&
		same < next.length &&
		old[same].look === next[same].look &&
		old[same].text === next[same].text
	)
		same++;
	next.slice(same).forEach(({ text, look }, i) => {
		const fresh = look
			? make("span", `ya-tk-${look}`, text)
			: document.createTextNode(text);
		const mine = code.childNodes[same + i];
		if (mine) morph(mine, fresh);
		else code.append(fresh);
	});
	while (code.childNodes.length > next.length) code.lastChild?.remove();
}

/** Someone is in it: then it stays as it is. */
function isUsed(box: HTMLElement): boolean {
	const selection = document.getSelection();
	return (
		box.scrollLeft > 0 ||
		box.contains(document.activeElement) ||
		Boolean(
			selection &&
				!selection.isCollapsed &&
				(box.contains(selection.anchorNode) ||
					box.contains(selection.focusNode)),
		)
	);
}

/** The box around it that is scrolled up and down. */
function scrollerOf(element: HTMLElement): HTMLElement | null {
	for (let up = element.parentElement; up; up = up.parentElement)
		if (
			up.scrollHeight > up.clientHeight + 1 &&
			/auto|scroll/.test(getComputedStyle(up).overflowY)
		)
			return up;
	return null;
}

function drawCode(first: Of<"code">, drawing: Drawing): HTMLElement {
	const { t } = drawing;
	const code = el("code");
	const box = make("pre", "ya-code", code);
	box.tabIndex = 0;
	const name = make("span", "ya-code-name");
	const top = make("div", "ya-code-top", name);
	const element = make("div", "ya-code-box", top, box);
	let drawn: Coloured[] = [];
	let lines = 0;
	/** What the user wants; null: nothing was said. */
	let wanted: boolean | null = null;
	let folded = false;

	const more = t && pressable(make("button", "ya-code-more"), () => press());
	const fit = () => {
		if (!t || !more) return;
		const long = lines > MANY_LINES && !drawing.open;
		if (long && wanted === null && isUsed(box)) wanted = true;
		folded = long && !wanted;
		element.toggleAttribute("data-folded", folded);
		more.hidden = !long;
		more.setAttribute("aria-expanded", String(!folded));
		setText(
			more,
			folded
				? t("agent.chat.md.all", { count: lines })
				: t("agent.chat.md.less"),
		);
	};
	const press = () => {
		if (!more) return;
		const scroller = scrollerOf(element);
		const before = more.getBoundingClientRect().top;
		wanted = folded;
		fit();
		// Folded, it would be gone from under the finger.
		if (folded && scroller)
			scroller.scrollTop += more.getBoundingClientRect().top - before;
	};
	if (t)
		top.append(
			copyButton(t, t("agent.chat.md.copyCode"), () =>
				copyText(code.textContent ?? ""),
			),
		);
	if (more) element.append(more);

	const part: Part = {
		block: first,
		update(block) {
			if (block.kind !== "code") return;
			part.block = block;
			setText(name, labelOf(block.lang));
			top.hidden = !t && !name.textContent;
			const next = coloured(block.text, block.lang);
			drawColours(code, drawn, next);
			drawn = next;
			lines = block.text.split("\n").length;
			fit();
		},
		settle: fit,
	};
	part.update(first);
	parts.set(element, part);
	return element;
}

/* --------------------------------- tables -------------------------------- */

/** About how wide it is, in letters of Chinese. */
const widthOf = (text: string) =>
	Array.from(text).reduce((sum, char) => sum + (char > "\u2e7f" ? 1 : 0.55), 0);

/** So wide that it can be read, and no wider than what is in it. */
function leastOf(rows: readonly Inline[][][], column: number): string {
	const most = Math.max(
		...rows.map((row) =>
			Math.max(...plain(row[column]).split("\n").map(widthOf)),
		),
	);
	const least = Math.min(most + 0.5, most > 30 ? 12 : 8);
	return `calc(${Math.round(least * 10) / 10}em + 20px)`;
}

function drawRows({ rows, align }: Of<"table">): HTMLTableElement {
	const [head, ...others] = rows;
	const table = el("table");
	const drawRow = (cells: Inline[][], tag: "th" | "td") => {
		const row = el("tr");
		cells.forEach((cell, i) => {
			const box = el(tag);
			if (tag === "th") box.style.minWidth = leastOf(rows, i);
			box.style.textAlign = align[i] ?? "";
			drawInline(box, cell);
			row.append(box);
		});
		return row;
	};
	const top = el("thead");
	top.append(drawRow(head, "th"));
	const body = el("tbody");
	body.append(...others.map((row) => drawRow(row, "td")));
	table.append(top, body);
	return table;
}

/** For other programs: its styles are of here. */
function tableHtml(table: Element | null): string {
	if (!table) return "";
	const copy = table.cloneNode(true) as HTMLElement;
	for (const cell of copy.querySelectorAll<HTMLElement>("th, td"))
		cell.style.minWidth = "";
	for (const other of copy.querySelectorAll("[class]"))
		other.removeAttribute("class");
	return copy.outerHTML;
}

function drawTable(first: Of<"table">, { t }: Drawing): HTMLElement {
	const box = make("div", "ya-table");
	box.tabIndex = 0;
	const element = make("div", "ya-table-box", box);
	let { source } = first;
	if (t)
		element.append(
			copyButton(t, t("agent.chat.md.copyTable"), () =>
				copyBoth(source, tableHtml(box.firstElementChild)),
			),
		);
	const part: Part = {
		block: first,
		update(block) {
			if (block.kind !== "table") return;
			part.block = block;
			source = block.source;
			const next = drawRows(block);
			if (box.firstChild) morph(box.firstChild, next);
			else box.append(next);
		},
	};
	part.update(first);
	parts.set(element, part);
	return element;
}

/* --------------------------------- blocks -------------------------------- */

function drawBlock(block: Block, drawing: Drawing): HTMLElement {
	const drawAll = (blocks: Block[]) =>
		blocks.map((each) => drawBlock(each, drawing));
	switch (block.kind) {
		case "heading": {
			const heading = el("p");
			heading.className = "ya-heading";
			heading.dataset.level = String(block.level);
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
		case "code":
			return drawCode(block, drawing);
		case "math": {
			const math = make("div", "ya-formula", block.text);
			math.tabIndex = 0;
			return math;
		}
		case "quote": {
			const quote = el("blockquote");
			quote.append(...drawAll(block.blocks));
			return quote;
		}
		case "list": {
			const list = el(block.start === null ? "ul" : "ol");
			if (block.start !== null && block.start !== 1)
				list.setAttribute("start", String(block.start));
			// Room for its longest number.
			if (block.start !== null) {
				const last = Math.max(1, block.start + block.items.length - 1);
				list.dataset.digits = String(Math.min(4, String(last).length));
			}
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
				const body = drawAll(item.blocks);
				if (item.checked === undefined) line.append(...body);
				else line.append(make("div", "", ...body));
				list.append(line);
			}
			return list;
		}
		case "table":
			return drawTable(block, drawing);
		case "rule":
			return el("hr");
	}
}

/**
 * Makes `old` what `next` is, and leaves alone all that is the same. Words that
 * go on are only added to: what is selected in them stays selected.
 */
function morph(old: Node, next: Node) {
	const part = parts.get(old);
	const fresh = parts.get(next)?.block;
	if (old.nodeName !== next.nodeName || part?.block.kind !== fresh?.kind) {
		old.parentNode?.replaceChild(next, old);
		return;
	}
	if (part && fresh) return part.update(fresh);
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

/**
 * Markdown that may still be on its way: blocks that are done are not drawn
 * again. With `t`, code and tables can be copied, and long code is folded.
 */
export function drawMarkdown(element: HTMLElement, t?: T) {
	const drawing: Drawing = { t, open: true };
	let pieces: Piece[] = [];
	let drawn = "";
	let wasOpen: boolean | undefined;
	return {
		update(text: string, open: boolean) {
			if (text === drawn && open === wasOpen) return;
			drawing.open = open;
			const next = parse(text, open);
			next.forEach((piece, i) => {
				const old = element.children[i];
				// The last one also has to be closed when nothing more comes.
				const same =
					pieces[i]?.raw === piece.raw &&
					(i < next.length - 1 || open === wasOpen) &&
					i < pieces.length - 1;
				if (same) return;
				const part = old && parts.get(old);
				if (part?.block.kind === piece.block.kind) {
					part.update(piece.block);
					return;
				}
				const fresh = drawBlock(piece.block, drawing);
				if (old) morph(old, fresh);
				else element.append(fresh);
			});
			while (element.children.length > next.length)
				element.lastElementChild?.remove();
			// Those further up were not drawn again.
			if (open !== wasOpen)
				for (const box of element.querySelectorAll(".ya-code-box"))
					parts.get(box)?.settle?.();
			pieces = next;
			drawn = text;
			wasOpen = open;
		},
	};
}

const owns = new WeakMap<HTMLElement, ReturnType<typeof drawMarkdown>>();

/**
 * What the user said, in its bubble. Every line one began is one, and commands
 * and names stay as they were typed. It can be called again with other words.
 */
export function drawOwn(element: HTMLElement, text: string, t?: T) {
	let own = owns.get(element);
	if (!own) {
		element.replaceChildren();
		element.classList.add("ya-prose", "ya-own-words");
		own = drawMarkdown(element, t);
		owns.set(element, own);
	}
	own.update(text, false);
}
