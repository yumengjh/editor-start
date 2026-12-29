/** The to-dos of a document, for agents (`BlockSchema.tasks` of the editor). */
import { isDay, isTime } from "./dates";
import {
	collectTasks,
	compareTasks,
	isInView,
	type TaskView,
	type TodoBlock,
} from "./tasks";

export const taskRules = {
	list(
		blocks: readonly TodoBlock[],
		asked: { view: string; done: boolean; today: string },
	) {
		const view = asked.view as TaskView;
		const tasks = collectTasks(blocks).filter(
			({ checked }) => checked === asked.done,
		);
		const chosen =
			view === "all"
				? tasks
				: tasks
						.filter((task) => isInView(task, view, asked.today))
						.sort(compareTasks);
		return chosen.map(({ id, ...task }) => ({ todo: id, ...task }));
	},

	props(said: Record<string, unknown>): Record<string, unknown> | string {
		const props: Record<string, unknown> = {};
		if (said.checked !== undefined) props.checked = said.checked;
		if (said.important !== undefined) props.important = said.important || null;
		for (const [name, is, like] of [
			["due", isDay, "a date like 2026-12-30"],
			["time", isTime, "a time like 09:30"],
		] as const) {
			const value = said[name];
			if (!value) continue;
			if (value !== "none" && !(typeof value === "string" && is(value)))
				return `\`${name}\` has to be ${like}.`;
			props[name] = value === "none" ? null : value;
		}
		return props;
	},
};
