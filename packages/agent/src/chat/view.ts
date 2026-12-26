import type { AgentEditor } from "../editor";
import type { Connection, Talk } from "../run/types";

export interface ViewContext {
	t: AgentEditor["t"];
	locale: string;
	talk: Talk;
}

export type Page =
	| { at: "chat" }
	| { at: "history" }
	/** Of one that is there already, or a new one. */
	| { at: "connect"; edit?: Connection };

/** The row at the top and what is below it are drawn apart, and say this to each other. */
class View {
	page: Page = { at: "chat" };
	private readonly listeners = new Set<() => void>();
	/** Of the row at the top, while it is there. */
	openMenu: (() => void) | null = null;

	go(page: Page) {
		this.page = page;
		for (const listener of [...this.listeners]) listener();
	}
	subscribe(listener: () => void) {
		this.listeners.add(listener);
		return () => {
			this.listeners.delete(listener);
		};
	}
}

const views = new WeakMap<Talk, View>();

export function viewOf(talk: Talk): View {
	let view = views.get(talk);
	if (!view) {
		view = new View();
		views.set(talk, view);
	}
	return view;
}
