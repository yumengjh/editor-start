import { iconButton, make, makeIcon, pressable, setOff } from "../editor";
import { icons } from "../icons";
import type { Command, MarkRef, Mention } from "../run/types";
import { drawSuggest } from "./suggest";
import type { ViewContext } from "./view";
import { viewOf } from "./view";
import { byNumber, mentionsIn, promptOf } from "./words";

export interface Asked {
	text: string;
	/** What a "/" command stands for: for the model in place of `text`. */
	prompt?: string;
	marks: string[];
	mentions: Mention[];
}

export interface AskOptions extends ViewContext {
	where: "card" | "side";
	/** What was not sent is kept under this name, for as long as the page is open. */
	draft(): string;
	placeholder(): string;
	/** Something is at work: an empty field stops it. */
	busy(): boolean;
	/** Those that would go along. Leave it out where there is one mark only. */
	marks?(): MarkRef[];
	/** Menus stay inside of it. Default: the window. */
	within?: HTMLElement;
	onSend(asked: Asked): void;
	onStop(): void;
}

interface Draft {
	text: string;
	mentions: Mention[];
	/** Marks that do not go along this time. */
	without: Set<string>;
}

const drafts = new Map<string, Draft>();

const draftOf = (name: string): Draft => {
	let draft = drafts.get(name);
	if (!draft) {
		draft = { text: "", mentions: [], without: new Set() };
		drafts.set(name, draft);
	}
	return draft;
};

/** An input method closes its list with the same key. */
const composes = (event: KeyboardEvent) =>
	event.isComposing || event.keyCode === 229;

/** Where one asks: "/" for commands, "@" for places, and as high as its words. */
export function drawAsk(element: HTMLElement, options: AskOptions) {
	const { t, talk, where } = options;
	const root = make("div", "ya-ask");
	root.dataset.where = where;
	const field = make("textarea", "ya-field");
	field.rows = 1;
	field.enterKeyHint = "send";
	field.setAttribute("aria-label", t("agent.chat.say"));
	const words = make("div", "ya-say ya-ask-words", field);
	const go = pressable(make("button", "ya-send"), () => press());
	const box = make("div", "ya-ask-box", words, go);
	const taken = make("div", "ya-taken");
	taken.setAttribute("role", "group");
	taken.setAttribute("aria-label", t("agent.chat.taken"));

	let name = options.draft();
	let draft = draftOf(name);
	const list = drawSuggest(field, {
		t,
		talk,
		where,
		write: (text, caret) => write(text, caret),
		onMention: (place) => draft.mentions.push(place),
		onCommand(command) {
			clear();
			runCommand(command);
		},
		onOpen: () => where === "side" && fit(),
	});
	root.append(list.element, taken, box);
	element.append(root);

	/* --------------------------------- words --------------------------------- */

	const grow = () => {
		words.dataset.words = field.value || field.placeholder;
	};
	const write = (text: string, caret = text.length) => {
		field.value = text;
		draft.text = text;
		grow();
		if (document.activeElement === field) field.setSelectionRange(caret, caret);
		drawButton();
	};
	const clear = () => {
		draft.mentions = [];
		draft.without.clear();
		write("");
		list.close();
	};

	/* ---------------------------------- list ---------------------------------- */

	/** Up to where there is room above the field. */
	const fit = () => {
		const top = options.within?.getBoundingClientRect().top ?? 0;
		const room = root.getBoundingClientRect().top - Math.max(top, 0) - 16;
		list.element.style.maxHeight = `${Math.round(Math.max(96, Math.min(room, 300)))}px`;
	};
	const runCommand = (command: Command) => {
		const view = viewOf(talk);
		if (command.opens === "model") view.openMenu?.();
		else if (command.opens) view.go({ at: command.opens });
		command.run?.(talk);
	};

	/* --------------------------------- marks --------------------------------- */

	let drawnMarks = "";
	const marksNow = () => byNumber(options.marks?.() ?? []);
	const goingAlong = () =>
		marksNow().filter((mark) => !draft.without.has(mark.id));

	const drawMarks = () => {
		const all = marksNow();
		const marks = all.filter((mark) => !draft.without.has(mark.id));
		const key = JSON.stringify([marks, all.length]);
		if (key === drawnMarks) return;
		drawnMarks = key;
		taken.hidden = !all.length;
		const chips: HTMLElement[] = marks.map((mark) => {
			const text = mark.note?.trim() || mark.quote;
			const show = pressable(
				make(
					"button",
					"ya-chip-text",
					make("span", "ya-no", String(mark.no)),
					make("span", "ya-chip-words", text),
				),
				() => talk.showMark(mark.id),
			);
			show.title = text;
			const leave = iconButton(
				icons.close,
				t("agent.chat.without", { no: mark.no }),
				() => {
					draft.without.add(mark.id);
					update();
				},
			);
			leave.classList.add("ya-chip-leave");
			return make("div", "ya-chip", show, leave);
		});
		const less = all.length - marks.length;
		if (less) {
			const back = pressable(
				make("button", "ya-chip ya-chip-back", `+${less}`),
				() => {
					draft.without.clear();
					update();
				},
			);
			back.title = t("agent.chat.withAll");
			back.setAttribute("aria-label", back.title);
			chips.push(back);
		}
		const { scrollTop } = taken;
		const had = taken.contains(document.activeElement);
		taken.replaceChildren(...chips);
		if (had) field.focus({ preventScroll: true });
		taken.scrollTop = scrollTop;
	};

	/* --------------------------------- button -------------------------------- */

	let drawnButton = "";
	const drawButton = () => {
		const count = goingAlong().length;
		const empty = !field.value.trim();
		const busy = options.busy();
		const look = !empty
			? "send"
			: busy
				? "stop"
				: count
					? `handle ${count}`
					: "off";
		if (look === drawnButton) return;
		drawnButton = look;
		const handles = look.startsWith("handle");
		go.dataset.look = handles ? "handle" : look;
		if (handles) go.replaceChildren(t("agent.chat.handle", { count }));
		else
			go.replaceChildren(makeIcon(look === "stop" ? icons.stop : icons.send));
		const label = handles
			? t("agent.chat.handle", { count })
			: t(look === "stop" ? "agent.chat.stop" : "agent.chat.send");
		go.setAttribute("aria-label", label);
		go.title = label;
		setOff(go, look === "off");
	};
	const press = () => {
		const text = field.value.trim();
		const marks = goingAlong();
		if (!text) {
			if (options.busy()) options.onStop();
			else if (marks.length) {
				clear();
				options.onSend({
					text,
					marks: marks.map(({ id }) => id),
					mentions: [],
				});
			}
			return;
		}
		const known = talk.commands(where);
		const now = known.find(
			(command) =>
				command.prompt === undefined &&
				text.replace(/^[/／]/, "/") === `/${command.name}`,
		);
		const mentions = mentionsIn(draft.mentions, text);
		clear();
		if (now) return runCommand(now);
		options.onSend({
			text,
			prompt: promptOf(known, text),
			marks: marks.map(({ id }) => id),
			mentions,
		});
	};

	/* ---------------------------------- keys --------------------------------- */

	field.addEventListener("input", () => {
		draft.text = field.value;
		grow();
		drawButton();
		list.open();
	});
	field.addEventListener("keydown", (event) => {
		if (composes(event)) return;
		if (list.onKey(event)) return;
		// ⌘↩ sends as well: that is what it does where Enter only keeps.
		if (event.key !== "Enter" || event.shiftKey || event.altKey) return;
		event.preventDefault();
		event.stopPropagation();
		if (field.value.trim() || !options.busy()) press();
	});
	// Beside the words, too, one means the field.
	box.addEventListener("mousedown", (event) => {
		if (event.target === field || go.contains(event.target as Node)) return;
		event.preventDefault();
		field.focus({ preventScroll: true });
	});

	const update = () => {
		const next = options.draft();
		if (next !== name) {
			name = next;
			draft = draftOf(next);
			list.close();
			write(draft.text);
		}
		const placeholder = options.placeholder();
		if (field.placeholder !== placeholder) {
			field.placeholder = placeholder;
			grow();
		}
		drawMarks();
		drawButton();
	};
	write(draft.text);
	update();

	return {
		element: root,
		update,
		focus() {
			field.focus({ preventScroll: true });
			const { length } = field.value;
			field.setSelectionRange(length, length);
		},
		/** Puts words into the field, for the user to go on with. */
		write(text: string) {
			field.focus({ preventScroll: true });
			write(text);
		},
		destroy() {
			list.destroy();
			root.remove();
		},
	};
}
