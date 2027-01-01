import type { Editor } from "./editor";
import { button, el, ICONS, isCalm, PUSH } from "./icons";
import type { Row } from "./rows";

interface Item {
	element: HTMLLIElement;
	go: HTMLButtonElement;
	fold: HTMLButtonElement;
	row: Row;
}

/** More than this are neither drawn while out of sight, nor moved one by one. */
const MANY = 100;

/** The headings as rows, to go to one or fold what is beneath it. */
export class HeadingList {
	readonly element = el("div", "yol-scroll");
	private readonly list = document.createElement("ul");
	private readonly mark = el("i", "yol-mark");
	private items = new Map<string, Item>();
	private none: HTMLElement | null = null;
	/** The row that was marked: another one is brought into view, this one not again. */
	private marked: string | null = null;

	constructor(
		private readonly t: Editor["t"],
		private readonly onGo: (id: string) => void,
		private readonly onFold: (id: string) => void,
	) {
		this.element.append(this.mark, this.list);
	}

	/** `glides`: they were folded just now, and the others close up. */
	draw(rows: readonly Row[], glides = false) {
		const before = glides && !isCalm() ? this.tops() : null;
		const many = rows.length > MANY;
		this.list.toggleAttribute("data-many", many);
		const items = new Map<string, Item>();
		rows.forEach((row, i) => {
			const item = this.items.get(row.id) ?? this.make(row.id);
			items.set(row.id, item);
			this.fill(item, row);
			// Only those that are elsewhere: a long list stays as it is.
			const there = this.list.children[i];
			if (there !== item.element)
				this.list.insertBefore(item.element, there ?? null);
		});
		while (this.list.children.length > rows.length)
			this.list.lastElementChild?.remove();
		this.items = items;
		this.list.hidden = rows.length < 2;
		if (rows.length < 2 && !this.none) {
			this.none = el("p", "yol-none");
			this.none.textContent = this.t("toc.none");
			this.element.append(this.none);
		} else if (rows.length >= 2) {
			this.none?.remove();
			this.none = null;
		}
		this.follow();
		if (before) this.glide(before);
	}

	/** Its place may be known only now that it is seen. */
	follow() {
		const now = [...this.items.values()].find(({ row }) => row.marked);
		this.mark.hidden = !now || this.list.hidden;
		const item = now?.element;
		if (!now || !item?.offsetHeight) return;
		const { offsetTop: top, offsetHeight: high } = item;
		const first = this.marked === null;
		if (first) this.mark.style.transition = "none";
		this.mark.style.transform = `translateY(${top + (high - this.mark.offsetHeight) / 2}px)`;
		if (first) {
			void this.mark.offsetWidth;
			this.mark.style.transition = "";
		}
		if (this.marked === now.row.id) return;
		this.marked = now.row.id;
		const box = this.element;
		// In a long list what is read stays in view; the page around it stays put.
		if (first) box.scrollTop = top - (box.clientHeight - high) / 2;
		else if (top < box.scrollTop) box.scrollTop = top - 8;
		else if (top + high > box.scrollTop + box.clientHeight)
			box.scrollTop = top + high + 8 - box.clientHeight;
	}

	private make(id: string): Item {
		const element = document.createElement("li");
		const fold = button("yol-fold", ICONS.next, "", () => this.onFold(id));
		const go = button("yol-row", "", "", () => this.onGo(id));
		go.append(document.createElement("span"));
		element.append(fold, go);
		return { element, go, fold, row: {} as Row };
	}

	private fill(item: Item, row: Row) {
		const { element, go, fold, row: was } = item;
		item.row = row;
		if (was.text !== row.text || was.open !== row.open) {
			const text = row.text || this.t("toc.untitled");
			(go.firstChild as HTMLElement).textContent = text;
			go.title = text;
			go.removeAttribute("aria-label");
			fold.hidden = row.open === undefined;
			const name = this.t(row.open ? "toc.fold" : "toc.unfold", { text });
			fold.title = name;
			fold.setAttribute("aria-label", name);
			fold.setAttribute("aria-expanded", String(row.open === true));
		}
		if (was.depth !== row.depth)
			element.style.setProperty("--depth", String(row.depth));
		if (was.title !== row.title)
			element.toggleAttribute("data-title", row.title);
		if (was.marked === row.marked) return;
		if (row.marked) element.setAttribute("aria-current", "true");
		else element.removeAttribute("aria-current");
	}

	private tops() {
		const tops = new Map<string, number>();
		if (this.items.size <= MANY)
			for (const [id, { element }] of this.items)
				tops.set(id, element.offsetTop - this.element.scrollTop);
		return tops;
	}

	/** The rows below close up or make room; those that come are from under theirs. */
	private glide(before: ReadonlyMap<string, number>) {
		if (!before.size || this.items.size > MANY) return;
		const { scrollTop } = this.element;
		for (const [id, { element }] of this.items) {
			const was = before.get(id);
			const y = was === undefined ? -10 : was - (element.offsetTop - scrollTop);
			if (!y) continue;
			element.animate(
				[
					{
						transform: `translateY(${y}px)`,
						opacity: was === undefined ? 0 : 1,
					},
					{ transform: "none", opacity: 1 },
				],
				{ duration: 300, easing: PUSH },
			);
		}
	}
}
