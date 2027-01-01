import type { Editor } from "./editor";
import { button, el } from "./icons";

export interface PageContext {
	editor: Editor;
	/** Beside the text for as long as one wants, or in the drawer. */
	where: "panel" | "drawer";
	/**
	 * After a choice: closes the drawer, and resolves once it is gone. The panel
	 * beside the text stays, so there it resolves at once.
	 */
	close(): Promise<void>;
}

/** A page of the host, besides the headings, such as the other documents. */
export interface OutlinePage {
	/** Unique, and not "outline". */
	key: string;
	/** Message key or literal text: a word. */
	title: string;
	/** Fills it each time that it is opened; returns what takes it away. */
	render(
		element: HTMLElement,
		context: PageContext,
		// biome-ignore lint/suspicious/noConfusingVoidType: a renderer may return nothing
	): (() => void) | undefined | void;
	/** A button beside its title, such as for a new document. `icon`: SVG markup. */
	action?: { icon: string; label: string; run(context: PageContext): void };
}

/** One of them, as it is put together here. */
export interface Part {
	key: string;
	title: string;
	render(
		element: HTMLElement,
		// biome-ignore lint/suspicious/noConfusingVoidType: a renderer may return nothing
	): (() => void) | undefined | void;
	action?: HTMLElement;
}

export const partOf = (page: OutlinePage, context: PageContext): Part => ({
	key: page.key,
	title: page.title,
	render: (element) => page.render(element, context),
	action:
		page.action &&
		button(
			"fo-icon-btn",
			page.action.icon,
			context.editor.t(page.action.label),
			() => page.action?.run(context),
		),
});

/** Pages behind tabs, or a single one with its title. Each is filled when it is first seen. */
export class Pages {
	private readonly views = new Map<string, HTMLElement>();
	private readonly cleanups: (() => void)[] = [];
	private readonly tabs = new Map<string, HTMLButtonElement>();
	private readonly action = el("span", "yol-action");
	private readonly body = el("div", "yol-pages");
	private now = "";

	constructor(
		element: HTMLElement,
		t: Editor["t"],
		private readonly parts: readonly Part[],
		label: string,
		onChoose: (key: string) => void,
	) {
		const head = el("div", "yol-head");
		if (parts.length > 1) {
			const tabs = el("div", "fo-choice");
			tabs.setAttribute("role", "group");
			tabs.setAttribute("aria-label", label);
			for (const { key, title } of parts) {
				const tab = button("", "", t(title), () => {
					this.show(key);
					onChoose(key);
				});
				tab.textContent = t(title);
				tab.title = "";
				this.tabs.set(key, tab);
				tabs.append(tab);
			}
			head.append(tabs);
		} else {
			const title = document.createElement("strong");
			title.textContent = t(parts[0].title);
			head.append(title);
		}
		head.append(this.action);
		element.append(head, this.body);
	}

	get key() {
		return this.now;
	}

	/** The first one, where there is none of that name. */
	show(key: string) {
		const index = Math.max(
			0,
			this.parts.findIndex((part) => part.key === key),
		);
		const part = this.parts[index];
		if (this.now === part.key) return;
		this.now = part.key;
		for (const [key, tab] of this.tabs) {
			tab.className = key === part.key ? "on" : "";
			tab.setAttribute("aria-pressed", String(key === part.key));
		}
		if (!this.views.has(part.key)) {
			const view = el("div", "yol-page");
			view.dataset.page = part.key;
			this.views.set(part.key, view);
			// From its side, unless it is the first that is seen.
			if (this.body.firstChild) {
				const from = this.parts.findIndex(
					({ key }) =>
						key === (this.body.lastChild as HTMLElement).dataset.page,
				);
				view.dataset.off = from < index ? "after" : "before";
			}
			this.body.append(view);
			const clean = part.render(view);
			if (clean) this.cleanups.push(clean);
			void view.offsetWidth;
		}
		this.parts.forEach(({ key }, i) => {
			const view = this.views.get(key);
			if (!view) return;
			if (i === index) delete view.dataset.off;
			else view.dataset.off = i < index ? "before" : "after";
			view.inert = i !== index;
		});
		this.action.replaceChildren(...(part.action ? [part.action] : []));
	}

	destroy() {
		for (const clean of this.cleanups.splice(0)) clean();
	}
}
