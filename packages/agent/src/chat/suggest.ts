import type { AgentEditor } from "../editor";
import type { Command, Mention, Talk } from "../run/types";
import { drawChoices } from "./menu";
import { atOf, findCommands, findMentions, slashOf } from "./words";

export interface SuggestOptions {
	t: AgentEditor["t"];
	talk: Talk;
	where: "card" | "side";
	/** Words were put into the field; the caret is after `caret` of them. */
	write(text: string, caret: number): void;
	/** One that is done at once was chosen. */
	onCommand(command: Command): void;
	onMention?(place: Mention): void;
	/** Something is shown, and may have to fit. */
	onOpen?(): void;
}

/** What "/" and "@" offer in a field, wherever that is. */
export function drawSuggest(
	field: HTMLTextAreaElement,
	{ t, talk, where, write, onCommand, onMention, onOpen }: SuggestOptions,
) {
	let commands: Command[] = [];
	let found: Command[] = [];
	let places: Mention[] = [];
	let menu: "/" | "@" | null = null;
	/** The list was put away: until what is typed is something else. */
	let away: string | null = null;
	let typed: string | null = null;

	const list = drawChoices(field, {
		label: t("agent.chat.choices"),
		choose: (index) => {
			if (menu === "/") chooseCommand(found[index]);
			else choosePlace(places[index]);
		},
	});

	const close = () => {
		menu = null;
		list.close();
	};
	const open = () => {
		const { value, selectionStart: caret, selectionEnd } = field;
		if (caret !== selectionEnd) return close();
		const slash = slashOf(value, caret);
		const at = slash === null ? atOf(value, caret) : null;
		typed = slash === null ? at && `@${at.from} ${at.typed}` : `/${slash}`;
		if (typed === null || typed === away) {
			if (typed === null) away = null;
			return close();
		}
		away = null;
		if (slash !== null) {
			if (menu !== "/") commands = talk.commands(where);
			menu = "/";
			found = findCommands(commands, slash);
			list.show(
				found.map(({ name, hint }) => ({ id: name, label: name, hint })),
			);
		} else if (at) {
			menu = "@";
			places = findMentions(talk.mentions(), at.typed);
			list.show(
				places.map((place) => ({
					id: place.id,
					label: place.label,
					hint:
						place.kind === "all" || place.kind === "other"
							? undefined
							: t(`agent.chat.kind.${place.kind}`),
				})),
			);
		}
		if (!list.isOpen) menu = null;
		else onOpen?.();
	};
	const chooseCommand = (command: Command | undefined) => {
		if (!command) return;
		if (command.prompt !== undefined) {
			const more = field.value.slice(field.selectionStart).trimStart();
			const start = `/${command.name} `;
			write(start + more, start.length);
			return close();
		}
		close();
		onCommand(command);
	};
	const choosePlace = (place: Mention | undefined) => {
		const at = atOf(field.value, field.selectionStart);
		if (!place || !at) return;
		const start = `${field.value.slice(0, at.from)}@${place.label} `;
		onMention?.(place);
		write(
			start + field.value.slice(field.selectionStart).trimStart(),
			start.length,
		);
		close();
	};

	const off = new AbortController();
	const { signal } = off;
	const moved = () => {
		if (document.activeElement === field && menu) open();
	};
	field.addEventListener("click", moved, { signal });
	field.addEventListener(
		"keyup",
		(event) => {
			if (/^(Arrow(Left|Right)|Home|End)$/.test(event.key)) moved();
		},
		{ signal },
	);
	field.addEventListener("blur", close, { signal });

	return {
		element: list.element,
		/** After something was typed. */
		open,
		close,
		/** Whether the key was for the list. */
		onKey(event: KeyboardEvent): boolean {
			if (list.onKey(event)) return true;
			if (event.key !== "Escape" || !list.isOpen) return false;
			event.preventDefault();
			event.stopPropagation();
			away = typed;
			close();
			return true;
		},
		destroy() {
			off.abort();
			list.destroy();
		},
	};
}
