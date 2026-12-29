import {
	iconButton,
	make,
	pressable,
	type Side,
	type SidePanel,
	setText,
} from "./editor";
import { isLost } from "./follow";
import { icons } from "./icons";
import { quoteOf } from "./places";
import type { Session } from "./plugin";
import type { Mark } from "./types";

/** The panel with all marks of a document. */
export const MARKS = "agent-marks";

const KINDS = {
	all: () => true,
	mine: (mark: Mark) => mark.by === "me",
	ai: (mark: Mark) => mark.by === "ai",
	/** Their words are gone from the text. */
	lost: isLost,
};
type Kind = keyof typeof KINDS;
const names = Object.keys(KINDS) as Kind[];

/** Taken off here, and still to be brought back. */
interface Gone {
	marks: Mark[];
	back(): void;
	/** It cannot be brought back any more. */
	forget(): void;
}

/** `back`: to the conversation, when one came from there. */
export function marksPanel(session: Session, back?: () => void): SidePanel {
	const { t } = session.editor;
	return {
		name: MARKS,
		title: "agent.marks.title",
		header(element) {
			const row = make(
				"div",
				"ya-top ya-page-top ya-all-top",
				make("h2", "ya-page-title", t("agent.marks.title")),
			);
			if (back) row.prepend(iconButton(icons.back, t("agent.chat.back"), back));
			element.append(row);
			return () => row.remove();
		},
		render: (element, side) => drawMarks(session, element, side),
	};
}

function drawMarks(session: Session, element: HTMLElement, side: Side) {
	const { t } = session.editor;
	let kind: Kind = "all";
	let gone: Gone | null = null;
	let drawn = "";
	const kinds = make("div", "ya-levels ya-kinds");
	kinds.setAttribute("role", "group");
	kinds.setAttribute("aria-label", t("agent.marks.which"));
	const back = make("div", "ya-past ya-gone");
	const list = make("div", "ya-list ya-marks");
	list.setAttribute("role", "list");
	const none = make("p", "ya-soft ya-none");
	const clear = pressable(
		make("button", "ya-text-button ya-remove ya-clear"),
		() => takeOff(shown()),
	);
	const root = make(
		"div",
		"ya-chat",
		make("section", "ya-page", kinds, back, list, none, clear),
	);
	element.append(root);

	const all = () => session.inOrder();
	const shown = () => all().filter(KINDS[kind]);
	const forget = () => {
		gone?.forget();
		gone = null;
	};
	const takeOff = (marks: Mark[]) => {
		if (!marks.length || session.editor.isReadOnly()) return;
		forget();
		gone = { marks, ...session.takeOff(marks.map(({ id }) => id)) };
		draw();
		// The focus stays here, on the way back.
		back.querySelector("button")?.focus({ preventScroll: true });
	};

	const row = (mark: Mark, canEdit: boolean) => {
		const number = make("span", "ya-no", String(mark.no));
		number.setAttribute("aria-hidden", "true");
		const lost = isLost(mark);
		const quote = quoteOf(mark.parts).replace(/\s*\n\s*/g, " ");
		const note = mark.note?.trim();
		const status = session.chat?.stateOf(mark.id).status;
		const words = make("span", "ya-mark-words");
		if (note) words.append(make("span", "ya-mark-note", note));
		if (quote) words.append(make("span", "ya-mark-quote", quote));
		const more = [
			mark.by === "ai" && t("agent.marks.byAi"),
			lost && t("agent.lost"),
			status,
		].filter(Boolean);
		if (more.length)
			words.append(
				make("span", "ya-mark-more", more.join(t("agent.chat.dot"))),
			);
		const open = pressable(make("button", "ya-row", number, words), () => {
			// It would lie over the place that one wants to see.
			if (side.look === "sheet") side.close();
			session.visit(mark.id);
		});
		open.setAttribute("aria-label", session.titleOf(mark));
		if (session.open?.id === mark.id) open.setAttribute("aria-current", "true");
		const line = make("div", "ya-past", open);
		line.setAttribute("role", "listitem");
		line.toggleAttribute("data-lost", lost);
		if (canEdit)
			line.append(
				iconButton(icons.trash, t("agent.marks.remove", { no: mark.no }), () =>
					takeOff([mark]),
				),
			);
		return line;
	};

	const draw = () => {
		const marks = all();
		const counts = names.map((name) => marks.filter(KINDS[name]).length);
		if (!counts[names.indexOf(kind)]) kind = "all";
		const canEdit = !session.editor.isReadOnly();
		const rows = shown();
		const key = JSON.stringify([
			kind,
			canEdit,
			session.open?.id,
			gone?.marks.map(({ id }) => id),
			rows.map(({ id, no, note, by, parts }) => [
				id,
				no,
				note,
				by,
				quoteOf(parts),
				parts.every(({ lost }) => lost),
				session.chat?.stateOf(id).status,
			]),
			counts,
		]);
		// Or a button is another one by the time that a press is over.
		if (key === drawn) return;
		drawn = key;

		const had = root.contains(document.activeElement);
		// With only one kind there is nothing to choose.
		const some = names.filter((name, i) => name === "all" || counts[i]);
		kinds.hidden = !some.some((name) => {
			const count = counts[names.indexOf(name)];
			return count && count < marks.length;
		});
		kinds.replaceChildren(
			...some.map((name) => {
				const button = pressable(
					make(
						"button",
						"",
						t(`agent.marks.${name}`, { count: counts[names.indexOf(name)] }),
					),
					() => {
						kind = name;
						draw();
						kinds
							.querySelector<HTMLElement>('[aria-pressed="true"]')
							?.focus({ preventScroll: true });
					},
				);
				button.setAttribute("aria-pressed", String(name === kind));
				return button;
			}),
		);
		back.hidden = !gone;
		if (gone) {
			const [first, ...others] = gone.marks;
			const words = make(
				"span",
				"ya-row-name",
				others.length
					? t("agent.marks.removed", { count: others.length + 1 })
					: t("agent.removed", { no: first.no }),
			);
			words.setAttribute("role", "status");
			back.replaceChildren(
				words,
				pressable(make("button", "ya-soft-button", t("agent.undo")), () => {
					gone?.back();
					gone = null;
					draw();
				}),
			);
		}
		list.hidden = !rows.length;
		list.replaceChildren(...rows.map((mark) => row(mark, canEdit)));
		none.hidden = rows.length > 0;
		setText(none, t(gone ? "agent.marks.noneLeft" : "agent.marks.none"));
		clear.hidden = !canEdit || rows.length < 2;
		setText(
			clear,
			kind === "all"
				? t("agent.marks.clear", { count: rows.length })
				: t("agent.marks.clearThese", { count: rows.length }),
		);
		if (had && !root.contains(document.activeElement))
			root
				.querySelector<HTMLElement>("button:not([hidden])")
				?.focus({ preventScroll: true });
	};
	draw();
	session.drawList = draw;
	return () => {
		if (session.drawList === draw) session.drawList = undefined;
		forget();
		root.remove();
	};
}
