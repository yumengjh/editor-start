import { iconButton, make, pressable, setText } from "../editor";
import { icons } from "../icons";
import { type ViewContext, viewOf } from "./view";
import { whenOf } from "./words";

/** The row with the way back that the other pages begin with. */
export function drawTitle(
	{ t }: ViewContext,
	title: string,
	back: (() => void) | null,
) {
	const name = make("h2", "ya-page-title", title);
	const row = make("div", "ya-page-top", name);
	if (back) row.prepend(iconButton(icons.back, t("agent.chat.back"), back));
	return row;
}

export function drawHistory(element: HTMLElement, context: ViewContext) {
	const { t, talk, locale } = context;
	const view = viewOf(talk);
	const back = () => view.go({ at: "chat" });
	const list = make("div", "ya-list");
	const none = make("p", "ya-soft ya-none", t("agent.chat.noHistory"));
	const root = make(
		"section",
		"ya-page",
		drawTitle(context, t("agent.chat.history"), back),
		list,
		none,
	);
	element.append(root);
	let drawn = "";
	const update = () => {
		const chats = talk.chats();
		const now = talk.chat();
		const key = JSON.stringify([chats, now]);
		if (key === drawn) return;
		drawn = key;
		none.hidden = chats.length > 0;
		list.hidden = !chats.length;
		list.replaceChildren(
			...chats.map(({ id, title, at }) => {
				const when = make("time", "ya-row-more", whenOf(at, locale));
				when.dateTime = new Date(at).toISOString();
				const name = make("span", "ya-row-name");
				setText(name, title || t("agent.chat.untitled"));
				const row = pressable(make("button", "ya-row", name, when), () => {
					if (id !== talk.chat()) talk.openChat(id);
					back();
				});
				if (id === now) row.setAttribute("aria-current", "true");
				return row;
			}),
		);
	};
	update();
	return {
		update,
		focus: () => root.querySelector("button")?.focus({ preventScroll: true }),
		destroy: () => root.remove(),
	};
}
