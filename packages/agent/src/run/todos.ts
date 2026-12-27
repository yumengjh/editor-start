/** The to-dos of a document, for a model: as `packages/mcp-rs` has them. */
import { partsOf } from "@yumg/yueditor/edit";
import {
	collectTasks,
	compareTasks,
	isDay,
	isInView,
	isTime,
	type TaskView,
} from "@yumg/yuetodo/tasks";
import type { DocBlock } from "../types";

/**
 * Whether to-dos have dates here: with `@yumg/yuetodo` they are written with
 * them, and without it a date would be lost.
 */
export function hasDates(): boolean {
	const due = "2026-12-30";
	const props = { checked: false, indent: 0, due };
	const todo = { id: "a", type: "todo", props, content: [{ text: "a" }] };
	return partsOf([todo])[0].includes(due);
}

export function tasksIn(
	blocks: DocBlock[],
	view: TaskView,
	done: boolean,
	today: string,
) {
	const tasks = collectTasks(blocks).filter(({ checked }) => checked === done);
	const chosen =
		view === "all"
			? tasks
			: tasks.filter((task) => isInView(task, view, today)).sort(compareTasks);
	return chosen.map(({ id, ...task }) => ({ todo: id, ...task }));
}

export interface TodoArgs {
	todo?: string;
	text?: string;
	checked?: boolean;
	due?: string;
	time?: string;
	important?: boolean;
}

/** What is said about a to-do as its properties: `null` takes one away. */
export function todoProps({
	checked,
	important,
	...when
}: TodoArgs): Record<string, unknown> | string {
	const props: Record<string, unknown> = {};
	if (checked !== undefined) props.checked = checked;
	if (important !== undefined) props.important = important || null;
	for (const [name, is, like] of [
		["due", isDay, "a date like 2026-12-30"],
		["time", isTime, "a time like 09:30"],
	] as const) {
		const value = when[name];
		if (!value) continue;
		if (value !== "none" && !is(value)) return `\`${name}\` has to be ${like}.`;
		props[name] = value === "none" ? null : value;
	}
	return props;
}
