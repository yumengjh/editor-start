import { iconButton, make, makeIcon, pressable, setOff } from "../editor";
import { icons } from "../icons";
import type { Command, MarkRef, Mention } from "../run/types";
import { drawSuggest } from "./suggest";
import { attachTyping, drawTyped, showsAs } from "./typing";
import type { ViewContext } from "./view";
import { viewOf } from "./view";
import { byNumber, commandOf, mentionsIn, promptOf } from "./words";

export interface Asked {
	text: string;
	/** What a "/" command stands for: for the model in place of `text`. */
	prompt?: string;
	marks: string[];
	mentions: Mention[];
	persists?: boolean;
}

export interface AskOptions extends ViewContext {
	where: "card" | "side";
	/** What was not sent is kept under this name, for as long as the page is open. */
	draft(): string;
	placeholder(): string;
	/** It can be told to go on until all is done. */
	persists?: boolean;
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
	persists?: boolean;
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

/** What a field that is not there yet begins with. */
export function beginDraft(name: string, text: string, persists = false) {
	drafts.set(name, { text, mentions: [], without: new Set(), persists });
}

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
	/** What is typed, in colours, right behind the field. */
	const behind = make("div", "ya-behind");
	behind.setAttribute("aria-hidden", "true");
	const words = make("div", "ya-say ya-ask-words", behind, field);
	const go = pressable(make("button", "ya-send"), () => press());
	const lasting = pressable(
		make(
			"button",
			"ya-lasting",
			makeIcon(icons.persist),
			make("span", "", t("agent.chat.persist")),
		),
		() => {
			draft.persists = !draft.persists;
			field.focus({ preventScroll: true });
			update();
		},
	);
	lasting.title = t("agent.chat.persistHint");
	// Its words are only seen while it is on.
	lasting.setAttribute("aria-label", t("agent.chat.persist"));
	lasting.hidden = !options.persists;
	const box = make("div", "ya-ask-box", lasting, words, go);
	const taken = make("div", "ya-taken");
	taken.setAttribute("role", "group");
	taken.setAttribute("aria-label", t("agent.chat.taken"));

	let name = options.draft();
	let draft = draftOf(name);
	// Before the list and what is below: a key that it uses does not get to them.
	const untype = attachTyping(field, () => {
		draft.text = field.value;
		grow();
		drawButton();
	});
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

	let composing = false;
	const grow = () => {
		words.dataset.words = field.value || field.placeholder;
		colour();
	};
	/** Only where there is something to tell apart, and never while an input method writes. */
	const colour = () => {
		const text = field.value;
		const looks = !composing && (/^[/／]|[@＠]/.test(text) || showsAs(text));
		words.toggleAttribute("data-typed", looks);
		if (!looks) {
			behind.replaceChildren();
			return;
		}
		// A last line without words has no height of its own.
		behind.replaceChildren(
			drawTyped(
				text,
				draft.mentions.map(({ label }) => label),
			),
			"\u200b",
		);
		follow();
	};
	/** As wide as the words are in the field, also where that has a bar to scroll. */
	const follow = () => {
		const { clientWidth, offsetWidth } = field;
		behind.style.width = clientWidth < offsetWidth ? `${clientWidth}px` : "";
		behind.scrollTop = field.scrollTop;
	};
	field.addEventListener("scroll", follow, { passive: true });
	field.addEventListener("compositionstart", () => {
		composing = true;
		colour();
	});
	field.addEventListener("compositionend", () => {
		composing = false;
		colour();
	});
	const write = (text: string, caret = text.length) => {
		field.value = text;
		draft.text = text;
		grow();
		if (document.activeElement === field) field.setSelectionRange(caret, caret);
		drawButton();
	};
	const clear = () => {
		draft.mentions = [];
		// It costs more: said for each thing it is wanted for.
		draft.persists = false;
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
	/** On a phone the sheet with the keyboard covers the text, where it now goes on. */
	const putAway = () => {
		if (
			root.closest('.fo-side[data-look="sheet"]') &&
			window.matchMedia("(pointer: coarse)").matches
		)
			field.blur();
	};
	const press = () => {
		const text = field.value.trim();
		const marks = goingAlong();
		if (!text) {
			if (options.busy()) options.onStop();
			else if (marks.length) {
				const lasts = options.persists && draft.persists;
				clear();
				options.onSend({
					text,
					marks: marks.map(({ id }) => id),
					mentions: [],
					...(lasts && { persists: true }),
				});
				update();
				putAway();
			}
			return;
		}
		const known = talk.commands(where);
		const lasts =
			options.persists &&
			(draft.persists || commandOf(known, text)?.persists === true);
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
			...(lasts && { persists: true }),
		});
		update();
		putAway();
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
		const at = event.target as Node;
		if (at === field || go.contains(at) || lasting.contains(at)) return;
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
		const persists = Boolean(options.persists && draft.persists);
		lasting.setAttribute("aria-pressed", String(persists));
		const placeholder = persists
			? t("agent.chat.placePersist")
			: options.placeholder();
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
		/** The same, after what is written there already. */
		add(text: string) {
			const now = field.value.trim();
			field.focus({ preventScroll: true });
			if (now !== text) write(now ? `${now}\n${text}` : text);
		},
		destroy() {
			untype();
			list.destroy();
			root.remove();
		},
	};
}
