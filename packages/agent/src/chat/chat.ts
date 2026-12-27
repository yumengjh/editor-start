import { make, makeIcon, pressable, setText } from "../editor";
import { icons } from "../icons";
import type { Run } from "../run/types";
import { type Asked, beginDraft, drawAsk } from "./ask";
import { drawConnect } from "./connect";
import { drawFollowing } from "./follow";
import { drawHistory } from "./history";
import { plainOf } from "./markdown";
import { drawRun } from "./run";
import { drawSettings } from "./settings";
import { type ViewContext, viewOf } from "./view";
import {
	answerOf,
	groupRuns,
	isOver,
	lineOf,
	nameOf,
	questionOf,
} from "./words";

interface Row {
	element: HTMLElement;
	/** All of it, or only what has to do with this run. */
	update(run?: Run): void;
	destroy(): void;
}

interface PageView {
	element?: HTMLElement;
	update(run?: string): void;
	focus(): void;
	destroy(): void;
}

/** How many examples there are before anything was said. */
const EXAMPLES = 4;

export function drawChat(element: HTMLElement, context: ViewContext) {
	const { talk } = context;
	const view = viewOf(talk);
	const root = make("div", "ya-chat");
	element.append(root);
	let page: PageView | null = null;
	let drawn = "";

	const draw = () => {
		const connection = talk.connection();
		const { page: wanted } = view;
		const at = !connection && wanted.at === "chat" ? "connect" : wanted.at;
		const edit = wanted.at === "connect" ? wanted.edit : undefined;
		const key = JSON.stringify({ ...wanted, at, edit: edit?.id, from: 0 });
		if (key === drawn) return;
		const had = root.contains(document.activeElement);
		const isFirst = !drawn;
		drawn = key;
		page?.destroy();
		page =
			at === "history"
				? drawHistory(root, context)
				: at === "connect"
					? drawConnect(
							root,
							context,
							wanted.at === "connect" ? wanted : { at },
						)
					: wanted.at === "chat"
						? drawTalk(root, context)
						: drawSettings(
								root,
								context,
								wanted as Parameters<typeof drawSettings>[2],
							);
		if (had && !isFirst) page.focus();
	};
	draw();
	const stops = [
		view.subscribe(draw),
		talk.subscribe((run) => {
			if (run === undefined) draw();
			page?.update(run);
		}),
	];
	return {
		focus: () => page?.focus(),
		destroy() {
			for (const stop of stops) stop();
			page?.destroy();
			page = null;
			view.page = { at: "chat" };
			root.remove();
		},
	};
}

/** What was said, what goes along, and the field. */
function drawTalk(root: HTMLElement, context: ViewContext): PageView {
	const { t, talk } = context;
	const latest = drawFollowing(
		"ya-talk",
		t("agent.chat.latest"),
		() => talk.runs().length > 0,
	);
	const { inside } = latest;
	const empty = drawEmpty(context, (words) => ask.write(words));
	/** Only what is finished is read aloud, not every word as it comes. */
	const aloud = make("div", "ya-hidden");
	aloud.setAttribute("aria-live", "polite");
	const page = make("section", "ya-page ya-page-talk", latest.element, aloud);
	page.setAttribute("aria-label", t("agent.chat.title"));
	inside.append(empty);
	root.append(page);

	const atWork = () =>
		talk.runs().find((run) => run.where === "side" && !isOver(run));
	const asked = () => {
		const run = atWork();
		const question = run && questionOf(run);
		return run && question ? { run, question } : null;
	};
	/**
	 * With the caret in it, a paragraph is shown as it is and not with what is
	 * proposed for it: who sends something wants to see what becomes of it.
	 */
	const leaveText = () => {
		const active = document.activeElement;
		if (!(active instanceof HTMLElement) || root.contains(active)) return;
		if (matchMedia("(pointer: coarse)").matches) active.blur();
		else ask.focus();
	};
	/** What was said, while it is written anew; what came after it goes with it. */
	let editing: Run | null = null;
	const notice = make(
		"div",
		"ya-editing",
		makeIcon(icons.edit),
		make("span", "", t("agent.chat.editing")),
		pressable(make("button", "ya-text-button", t("agent.chat.editNo")), () => {
			editNo();
			ask.update();
			ask.focus();
		}),
	);
	notice.hidden = true;
	const markEdited = () => {
		notice.hidden = !editing;
		let after = false;
		for (const { id } of groupRuns(talk.runs())) {
			const element = rows.get(id)?.element;
			element?.toggleAttribute("data-editing", id === editing?.id);
			element?.toggleAttribute("data-goes", after);
			after ||= id === editing?.id;
		}
	};
	function editNo() {
		if (!editing) return;
		editing = null;
		markEdited();
	}
	const edit = (run: Run) => {
		editing = run;
		beginDraft(`instead of ${run.id}`, run.ask, run.persists);
		markEdited();
		ask.update();
		ask.focus();
	};
	page.append(notice);
	const ask = drawAsk(page, {
		...context,
		where: "side",
		persists: true,
		draft: () => (editing ? `instead of ${editing.id}` : `side ${talk.chat()}`),
		within: page,
		busy: () => Boolean(atWork()),
		placeholder: () =>
			t(
				asked()
					? "agent.chat.placeAnswer"
					: atWork()
						? "agent.chat.placeMore"
						: "agent.chat.place",
			),
		marks: () => {
			const at = atWork();
			const taken = new Set(at?.marks.map(({ id }) => id));
			return talk.marks().filter(({ id }) => !taken.has(id));
		},
		onSend(said: Asked) {
			latest.toEnd();
			leaveText();
			const instead = editing?.id;
			editNo();
			const waits = asked();
			if (instead) talk.send({ ...said, instead });
			else if (waits) talk.answer(waits.run.id, waits.question.id, said.text);
			else talk.send(said);
		},
		onStop: () => talk.stop(atWork()?.id),
	});

	let chat = talk.chat();
	let rows = new Map<string, Row>();
	const states = new Map<string, Run["state"]>();

	const clear = () => {
		for (const row of rows.values()) row.destroy();
		rows = new Map();
		states.clear();
		setText(aloud, "");
	};
	const listen = (run: Run) => {
		const before = states.get(run.id);
		states.set(run.id, run.state);
		if (before === run.state || !before || !isOver(run)) return;
		if (run.where === "side")
			setText(aloud, plainOf(answerOf(run)) || lineOf(run, talk.tally(run), t));
	};
	const drawAll = () => {
		if (talk.chat() !== chat) {
			chat = talk.chat();
			clear();
			latest.toEnd();
		}
		const runs = talk.runs();
		if (editing && !runs.includes(editing)) editing = null;
		const groups = groupRuns(runs);
		const ids = new Set(groups.map(({ id }) => id));
		for (const [id, row] of rows)
			if (!ids.has(id)) {
				row.destroy();
				rows.delete(id);
			}
		empty.hidden = runs.length > 0;
		let before: Element = empty;
		for (const group of groups) {
			let row = rows.get(group.id);
			if (!row) {
				row =
					group.kind === "side"
						? drawSide(inside, group.run, context, edit)
						: drawCards(inside, group.id, context);
				rows.set(group.id, row);
			} else row.update();
			if (before.nextElementSibling !== row.element) before.after(row.element);
			before = row.element;
		}
		markEdited();
		runs.forEach(listen);
	};
	page.addEventListener("keydown", (event) => {
		if (event.key !== "Escape" || !editing || event.isComposing) return;
		event.preventDefault();
		event.stopPropagation();
		editNo();
		ask.update();
	});
	drawAll();

	return {
		update(id) {
			const run =
				id === undefined ? undefined : talk.runs().find((one) => one.id === id);
			// One that just began also ends what can be done with the one before.
			if (!run || !states.has(run.id)) drawAll();
			else {
				if (run.where === "side") rows.get(run.id)?.update(run);
				else for (const row of rows.values()) row.update(run);
				listen(run);
			}
			ask.update();
		},
		focus: () => ask.focus(),
		destroy() {
			clear();
			ask.destroy();
			latest.destroy();
			page.remove();
		},
	};
}

function drawSide(
	parent: HTMLElement,
	run: Run,
	context: ViewContext,
	edit: (run: Run) => void,
): Row {
	const drawn = drawRun(parent, run, context, { edit });
	return {
		element: parent.lastElementChild as HTMLElement,
		update(only) {
			if (!only || only === run) drawn.update();
		},
		destroy: drawn.destroy,
	};
}

/** What was done beside the text: a line for each, and a press leads there. */
function drawCards(parent: HTMLElement, id: string, context: ViewContext): Row {
	const { t, talk } = context;
	const element = make("div", "ya-cards");
	element.setAttribute("role", "group");
	element.setAttribute("aria-label", t("agent.chat.inText"));
	parent.append(element);
	const lines = new Map<string, { button: HTMLElement; draw(): void }>();

	const drawLine = (run: Run) => {
		const name = make("span", "ya-card-name");
		const state = make("span", "ya-card-state");
		const button = pressable(
			make(
				"button",
				"ya-card-line",
				...run.marks
					.slice(0, 3)
					.map((mark) => make("span", "ya-no", String(mark.no))),
				name,
				state,
				makeIcon(icons.next),
			),
			() => {
				const [mark] = run.marks;
				// What was accepted has no mark any more.
				if (!mark || !talk.showMark(mark.id)) talk.show(run);
			},
		);
		const draw = () => {
			button.dataset.state = run.state;
			setText(name, nameOf(run, t));
			setText(state, lineOf(run, talk.tally(run), t));
		};
		return { button, draw };
	};
	const update = (only?: Run) => {
		if (only) return lines.get(only.id)?.draw();
		const group = groupRuns(talk.runs()).find((one) => one.id === id);
		if (group?.kind !== "cards") return;
		const ids = new Set(group.runs.map((run) => run.id));
		for (const [run, line] of lines)
			if (!ids.has(run)) {
				line.button.remove();
				lines.delete(run);
			}
		group.runs.forEach((run, i) => {
			let line = lines.get(run.id);
			if (!line) {
				line = drawLine(run);
				lines.set(run.id, line);
			}
			if (element.children[i] !== line.button)
				element.insertBefore(line.button, element.children[i] ?? null);
			line.draw();
		});
	};
	update();
	return { element, update, destroy: () => element.remove() };
}

/** Before anything was said. */
function drawEmpty({ t, talk }: ViewContext, use: (words: string) => void) {
	const examples = talk
		.commands("side")
		.filter((command) => command.prompt !== undefined)
		.slice(0, EXAMPLES)
		.map((command) =>
			pressable(
				make(
					"button",
					"ya-example",
					make("span", "ya-example-name", command.name),
					make("span", "ya-example-hint", command.hint),
				),
				() => use(`/${command.name} `),
			),
		);
	return make(
		"div",
		"ya-empty",
		make("p", "ya-empty-title", t("agent.chat.emptyTitle")),
		make("p", "ya-soft", t("agent.chat.emptyText")),
		make("div", "ya-examples", ...examples),
	);
}
