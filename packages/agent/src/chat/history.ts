import { iconButton, make, pressable } from "../editor";
import { icons } from "../icons";
import type { Chat } from "../run/types";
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

/** So many are seen at once: to look for one is faster with more. */
const MANY = 6;

export function drawHistory(element: HTMLElement, context: ViewContext) {
	const { t, talk, locale } = context;
	const view = viewOf(talk);
	const back = () => view.go({ at: "chat" });
	const field = make("input", "ya-input ya-find");
	field.type = "search";
	field.placeholder = t("agent.chat.findChat");
	field.setAttribute("aria-label", t("agent.chat.findChat"));
	field.enterKeyHint = "search";
	field.autocomplete = "off";
	const list = make("div", "ya-list");
	const none = make("p", "ya-soft ya-none");
	const root = make(
		"section",
		"ya-page",
		drawTitle(context, t("agent.chat.history"), back),
		field,
		list,
		none,
	);
	element.append(root);
	/** They stay where they were until one leaves, so that they can come back. */
	const gone = new Map<string, { chat: Chat; back(): void }>();
	let drawn = "";

	const remove = (chat: Chat) => {
		gone.set(chat.id, { chat, back: talk.removeChat(chat.id) });
		update();
		list
			.querySelector<HTMLElement>(`[data-gone="${CSS.escape(chat.id)}"] button`)
			?.focus({ preventScroll: true });
	};
	const drawGone = (chat: Chat) => {
		const row = make(
			"div",
			"ya-past",
			make("span", "ya-row-name", t("agent.chat.chatRemoved")),
			pressable(
				make("button", "ya-soft-button", t("agent.chat.chatBack")),
				() => {
					gone.get(chat.id)?.back();
					gone.delete(chat.id);
					update();
					list
						.querySelector<HTMLElement>(
							`[data-chat="${CSS.escape(chat.id)}"] button`,
						)
						?.focus({ preventScroll: true });
				},
			),
		);
		row.dataset.gone = chat.id;
		row.setAttribute("role", "group");
		return row;
	};
	const drawOne = (chat: Chat, now: string) => {
		const { id, title, at, found } = chat;
		const when = make("time", "ya-row-more", whenOf(at, locale));
		when.dateTime = new Date(at).toISOString();
		const name = title || t("agent.chat.untitled");
		const words = make("span", "ya-row-name", name);
		if (found) words.append(make("small", "ya-found", found));
		const button = pressable(make("button", "ya-row", words, when), () => {
			if (id !== talk.chat()) talk.openChat(id);
			back();
		});
		if (id === now) button.setAttribute("aria-current", "true");
		const row = make("div", "ya-past", button);
		row.dataset.chat = id;
		if (talk.canRemove)
			row.append(
				iconButton(icons.trash, t("agent.chat.removeChat", { name }), () =>
					remove(chat),
				),
			);
		return row;
	};

	const update = () => {
		const all = talk.chats();
		const words = field.value.trim();
		const now = talk.chat();
		const chats = words ? talk.chats(words) : all;
		const key = JSON.stringify([chats, now, [...gone.keys()], words]);
		if (key === drawn) return;
		drawn = key;
		field.hidden = !words && all.length + gone.size <= MANY;
		const rows = [
			...chats.map((chat) => ({ at: chat.at, row: drawOne(chat, now) })),
			...(words ? [] : [...gone.values()]).map(({ chat }) => ({
				at: chat.at,
				row: drawGone(chat),
			})),
		].sort((a, b) => b.at - a.at);
		none.hidden = rows.length > 0;
		none.textContent = t(
			words ? "agent.chat.noneFound" : "agent.chat.noHistory",
		);
		list.hidden = !rows.length;
		list.replaceChildren(...rows.map(({ row }) => row));
	};
	field.addEventListener("input", update);
	update();
	return {
		update,
		focus: () => root.querySelector("button")?.focus({ preventScroll: true }),
		destroy: () => root.remove(),
	};
}
