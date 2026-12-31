/**
 * The to-dos of a document as data: for lists across documents, reminders,
 * counts. No editor and no page needed.
 */
import { daysBetween, isDay, isTime, today } from "./dates";

export {
	addDays,
	dayLabel,
	daysBetween,
	fromDay,
	isDay,
	isTime,
	monthDays,
	nextMonday,
	timeNow,
	toDay,
	today,
} from "./dates";

/** A block of the editor, as far as it matters here. */
export interface TodoBlock {
	id: string;
	type: string;
	props: Record<string, unknown>;
	content?: { text: string }[];
}

export interface Task {
	/** Id of its block. */
	id: string;
	text: string;
	checked: boolean;
	/** "2026-12-30" */
	due?: string;
	/** "09:30" on that day, to be reminded at. Never without a day. */
	time?: string;
	important?: boolean;
	/** The to-dos right beneath it, if it has any. */
	steps?: { done: number; total: number };
	/** Id of the to-do it is a step of. */
	parent?: string;
}

export const isTodo = (block?: TodoBlock) => block?.type === "todo";
export const isDone = (block: TodoBlock) => Boolean(block.props.checked);
export const levelOf = (block: TodoBlock) => Number(block.props.indent) || 0;
export const dueOf = (block: TodoBlock) =>
	isDay(block.props.due) ? block.props.due : undefined;
/** A time belongs to a day: without one there is none. */
export const timeOf = (block: TodoBlock) =>
	dueOf(block) && isTime(block.props.time) ? block.props.time : undefined;
export const isImportant = (block: TodoBlock) => block.props.important === true;

/**
 * The index after the last block that is indented beneath the one at `index`.
 * What `floats` lies over the text: it ends nothing.
 */
export function endOf(
	blocks: readonly TodoBlock[],
	index: number,
	floats?: (block: TodoBlock) => boolean,
): number {
	const level = levelOf(blocks[index]);
	let end = index + 1;
	for (let i = end; i < blocks.length; i++) {
		if (floats?.(blocks[i])) continue;
		if (levelOf(blocks[i]) <= level) break;
		end = i + 1;
	}
	return end;
}

/** How many of the to-dos right beneath a to-do are done; not of those beneath them. */
export function stepsOf(
	blocks: readonly TodoBlock[],
	index: number,
	floats?: (block: TodoBlock) => boolean,
) {
	const end = endOf(blocks, index, floats);
	const steps = { done: 0, total: 0 };
	// The level of the last step: what is deeper belongs to it.
	let level = Number.POSITIVE_INFINITY;
	for (let i = index + 1; i < end; i++) {
		const block = blocks[i];
		if (levelOf(block) > level || !isTodo(block)) continue;
		level = levelOf(block);
		steps.total++;
		if (isDone(block)) steps.done++;
	}
	return steps;
}

/** Every to-do of a document, in its order. Empty ones are left out. */
export function collectTasks(blocks: readonly TodoBlock[]): Task[] {
	const tasks: Task[] = [];
	/** The to-dos the current one may be beneath, outermost first. */
	const above: { id: string; level: number }[] = [];
	for (const [index, block] of blocks.entries()) {
		const level = levelOf(block);
		while (above.length && above[above.length - 1].level >= level) above.pop();
		if (!isTodo(block)) continue;
		const text = (block.content ?? [])
			.map((run) => run.text)
			.join("")
			.replace(/\s+/g, " ")
			.trim();
		// Nor is an empty one a parent, or what is beneath it would be nowhere.
		if (!text) continue;
		const parent = above[above.length - 1]?.id;
		above.push({ id: block.id, level });
		const due = dueOf(block);
		const time = timeOf(block);
		const steps = stepsOf(blocks, index);
		tasks.push({
			id: block.id,
			text,
			checked: isDone(block),
			...(due && { due }),
			...(time && { time }),
			...(isImportant(block) && { important: true }),
			...(steps.total && { steps }),
			...(parent && { parent }),
		});
	}
	return tasks;
}

/** When something is due, seen from today. */
export type DueGroup = "overdue" | "today" | "tomorrow" | "week" | "later";

export function dueGroup(due: string, now = today()): DueGroup {
	const days = daysBetween(now, due);
	if (days < 0) return "overdue";
	if (days === 0) return "today";
	if (days === 1) return "tomorrow";
	return days < 7 ? "week" : "later";
}

/** The usual lists over all tasks: "today" also has what should have been done. */
export type TaskView = "today" | "important" | "planned" | "all";

/**
 * Whether a task is in a list. A step only is where its own date or star puts
 * it; otherwise it is seen with the task it belongs to.
 */
export function isInView(task: Task, view: TaskView, now = today()): boolean {
	if (view === "important") return Boolean(task.important);
	if (view === "planned") return Boolean(task.due);
	if (view === "today")
		return task.due !== undefined && daysBetween(now, task.due) <= 0;
	return !task.parent;
}

/** By date; of a day the important ones first, then by time. Without a date last. */
export function compareTasks(a: Task, b: Task): number {
	return (
		(a.due ?? "9999").localeCompare(b.due ?? "9999") ||
		Number(b.important ?? false) - Number(a.important ?? false) ||
		(a.time ?? "99").localeCompare(b.time ?? "99")
	);
}
