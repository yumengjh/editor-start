import { today } from "./dates";
import {
	make,
	makeIcon,
	type PanelContext,
	type SlotContext,
	type TodoEditor,
} from "./editor";
import { finishedLists, type List } from "./finished";
import { icons } from "./icons";
import { messages } from "./locale";
import { readMarks, writeMarks } from "./markdown";
import { datePanel, labelOf } from "./panel";
import { taskRules } from "./rules";
import { showFacts } from "./still";
import {
	dueGroup,
	dueOf,
	isDone,
	isImportant,
	isTodo,
	stepsOf,
	type TodoBlock,
	timeOf,
} from "./tasks";

const NAME = "todo";
const PANEL = "todoDue";
export interface TodoPluginOptions {
	/** Keep finished to-dos out of view from the start. Default false. */
	hideFinished?: boolean;
	/**
	 * How long a to-do that was just ticked stays in its place before it is put
	 * away with the finished ones, in milliseconds. Default: until the document
	 * is opened again, so that nothing moves under the finger and a wrong tick
	 * is easily taken back.
	 */
	stay?: number;
	/** First column of the month: 0 for Sunday, 1 for Monday. Default: by language. */
	weekStart?: 0 | 1;
	/** Offer the date and the star on the toolbars and in the block's menu. Default true. */
	buttons?: boolean;
	/**
	 * A time was chosen by hand. Only the host can remind of it: the moment to
	 * ask for what it needs, such as leave to send notifications.
	 */
	onRemind?(): void;
}

/** What one editor shows of its finished to-dos. */
interface State {
	hide: boolean;
	/** Finished to-dos of lists that were opened again. */
	open: Set<string>;
	/** What is put away: out of view, unless its list was opened. */
	away: ReadonlySet<string>;
	/** By the block they come after. */
	rows: ReadonlyMap<string, List>;
	timer?: ReturnType<typeof setTimeout>;
}

export type TodoPlugin = ReturnType<typeof todoPlugin>;

/**
 * Due dates, importance, steps and finished to-dos for the to-do block. The
 * block stays the one it was: without the plugin its text just ends in
 * "📅 2026-12-30 ⏫".
 */
export function todoPlugin(options: TodoPluginOptions = {}) {
	const {
		hideFinished = false,
		stay = Number.POSITIVE_INFINITY,
		weekStart,
		buttons = true,
		onRemind,
	} = options;
	/** By their store: the editor a host holds is not the object plugins get. */
	const states = new WeakMap<object, State>();
	const stateOf = (editor: TodoEditor) => {
		let state = states.get(editor.store);
		if (!state) {
			state = {
				hide: hideFinished,
				open: new Set(),
				away: new Set(),
				rows: new Map(),
			};
			states.set(editor.store, state);
		}
		return state;
	};

	/** `all`: also what is still in its place since it was ticked. */
	const arrange = (editor: TodoEditor, all = false) => {
		const state = stateOf(editor);
		clearTimeout(state.timer);
		const blocks = state.hide
			? editor.getBlocks().filter((block) => !editor.floats?.(block))
			: [];
		const { away } = state;
		let staying = false;
		const lists = finishedLists(blocks, (id) => {
			const stays = !all && !away.has(id);
			staying ||= stays;
			return stays;
		});
		if (staying && Number.isFinite(stay))
			state.timer = setTimeout(() => arrange(editor, true), stay);
		state.away = new Set(lists.flatMap((list) => list.blocks));
		state.rows = new Map(lists.map((list) => [list.last, list]));
		editor.setHidden(
			NAME,
			lists.flatMap((list) => (isOpen(state, list) ? [] : list.blocks)),
		);
		editor.refresh();
	};

	const setHideFinished = (editor: TodoEditor, hide: boolean) => {
		const state = stateOf(editor);
		if (state.hide === hide) return;
		state.hide = hide;
		state.open.clear();
		arrange(editor, true);
	};

	const todosOf = (editor: TodoEditor) => editor.getTargets().filter(isTodo);
	const allImportant = (editor: TodoEditor) =>
		todosOf(editor).every(isImportant);

	/** Under the text: steps, date and star, each only when there is one. */
	const facts = {
		watch(editor: TodoEditor, block: TodoBlock) {
			const { done, total } = progress(editor, block);
			return `${total ? `${done}/${total}` : ""} ${dueOf(block) ? today() : ""}`;
		},
		render(host: HTMLElement, first: SlotContext) {
			const draw = ({ block, editor, readOnly, openPanel }: SlotContext) => {
				const { t } = editor;
				const due = dueOf(block);
				const time = timeOf(block);
				const { done, total } = progress(editor, block);
				const parts: HTMLElement[] = [];
				if (total) {
					const steps = make("span", "yt-steps", `${done}/${total}`);
					steps.setAttribute("role", "img");
					steps.setAttribute("aria-label", t("todo.steps", { done, total }));
					parts.push(steps);
				}
				if (due) {
					const date = make(
						"button",
						"yt-due",
						makeIcon(time ? icons.bell : icons.calendar),
						time ? `${labelOf(editor, due)} ${time}` : labelOf(editor, due),
					);
					const group = dueGroup(due);
					if (!isDone(block)) date.dataset.when = group;
					if (group === "overdue" && !isDone(block))
						date.title = t("todo.overdue");
					date.setAttribute("aria-haspopup", "dialog");
					date.disabled = readOnly;
					date.onclick = () => openPanel(PANEL, date);
					parts.push(date);
				}
				if (isImportant(block)) {
					const star = make("span", "yt-star", makeIcon(icons.star));
					star.setAttribute("role", "img");
					star.setAttribute("aria-label", t("todo.important"));
					parts.push(star);
				}
				host.classList.toggle("yt-facts", parts.length > 0);
				host.replaceChildren(...parts);
			};
			draw(first);
			return { update: draw };
		},
	};

	/** After a list: how many are finished, to see them again and put them away. */
	const finished = {
		watch(editor: TodoEditor, block: TodoBlock) {
			const state = stateOf(editor);
			const row = state.rows.get(block.id);
			return row && `${row.done.length} ${isOpen(state, row)}`;
		},
		render(host: HTMLElement, first: SlotContext) {
			const draw = ({ block, editor }: SlotContext) => {
				const state = stateOf(editor);
				const row = state.rows.get(block.id);
				if (!row) return host.replaceChildren();
				const open = isOpen(state, row);
				const button = make(
					"button",
					"yt-finished",
					makeIcon(icons.forward),
					editor.t("todo.finished", { count: row.done.length }),
				);
				button.setAttribute("aria-expanded", String(open));
				button.onclick = () => {
					// It may have been a while: the list as it is now.
					const list = stateOf(editor).rows.get(block.id);
					for (const id of list?.done ?? [])
						if (open) state.open.delete(id);
						else state.open.add(id);
					arrange(editor);
				};
				host.replaceChildren(button);
			};
			draw(first);
			return { update: draw };
		},
	};

	const visible = (editor: TodoEditor) => todosOf(editor).length > 0;
	const places = (after: string) => ({
		keyboard: { after, contexts: ["list" as const, "block" as const] },
		toolbar: { after },
		menu: true,
	});

	return {
		name: NAME,
		messages,
		extend: {
			todo: {
				toMarkdown: writeMarks,
				fromMarkdown: readMarks,
				toHtml: writeMarks,
				toView: showFacts,
				tasks: taskRules,
				className: (block: TodoBlock) =>
					isImportant(block) ? "yt-important" : "",
				slots: { below: facts, after: finished },
			},
		},
		buttons: buttons
			? [
					{
						key: "todoDue",
						title: "todo.due",
						icon: icons.calendar,
						panel: PANEL,
						visible,
						active: (editor: TodoEditor) => todosOf(editor).some(dueOf),
						in: places("todo"),
					},
					{
						key: "todoImportant",
						title: "todo.important",
						icon: icons.star,
						visible,
						active: allImportant,
						onClick(editor: TodoEditor) {
							const important = allImportant(editor) ? undefined : true;
							editor.updateBlocks(
								todosOf(editor).map((block) => block.id),
								{ props: { important } },
							);
						},
						in: places("todoDue"),
					},
				]
			: [],
		panels: {
			[PANEL]: { title: "todo.due", render: datePanel(weekStart, onRemind) },
		} as Record<
			string,
			{
				title: string;
				render(
					el: HTMLElement,
					ctx: PanelContext,
				): { update(ctx: PanelContext): void; destroy(): void };
			}
		>,
		transformPasted: <B extends TodoBlock>(blocks: B[]): B[] => {
			const read = blocks.map(readMarks);
			return read.some((block, i) => block !== blocks[i]) ? read : blocks;
		},
		onChange(change: { origin: string }, editor: TodoEditor) {
			// Another document: nothing of it was ticked here.
			if (stateOf(editor).hide) arrange(editor, change.origin === "load");
		},
		setup(editor: TodoEditor) {
			if (stateOf(editor).hide) arrange(editor, true);
			// "Tomorrow" is "today" when the day is over; a phone sleeps till then.
			let day = today();
			const look = () => {
				if (day === today()) return;
				day = today();
				editor.refresh();
			};
			const clock = setInterval(look, 60_000);
			document.addEventListener("visibilitychange", look);
			return () => {
				clearInterval(clock);
				document.removeEventListener("visibilitychange", look);
				clearTimeout(states.get(editor.store)?.timer);
				states.delete(editor.store);
			};
		},

		/** Keep an editor's finished to-dos out of view, or show them again. */
		setHideFinished,
		isHidingFinished: (editor: TodoEditor) => stateOf(editor).hide,
	};
}

const isOpen = (state: State, { done }: List) =>
	done.some((id) => state.open.has(id));

/** The steps of a block that is in the document; of an old version none. */
function progress(editor: TodoEditor, block: TodoBlock) {
	const blocks = editor.getBlocks();
	const index = editor.store.indexOf(block.id);
	return blocks[index] === block
		? stepsOf(blocks, index, editor.floats)
		: { done: 0, total: 0 };
}
