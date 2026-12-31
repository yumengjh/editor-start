/**
 * The to-dos of `@yumg/yuetodo` for what `script.rs` runs: their dates and
 * stars in Markdown, and the lists of them. It runs after the core, and only
 * for an application whose editor has that plugin.
 */
import { readMarks, writeMarks } from "../../todo/src/markdown.ts";
import { taskRules } from "../../todo/src/rules.ts";
import { collectTasks, compareTasks, isInView } from "../../todo/src/tasks.ts";

const core = globalThis.yueditor;
core.installPlugin({
	name: "todo",
	extend: {
		todo: {
			toMarkdown: writeMarks,
			fromMarkdown: readMarks,
			toHtml: writeMarks,
			tasks: taskRules,
		},
	},
});

// What lies over the text is not between a to-do and its steps.
core.tasks = (blocks) =>
	collectTasks(blocks.filter((block) => !core.floats(block)));

/** The places of those that are in a list, in its order. */
core.tasksIn = ([tasks, view, today]) =>
	tasks
		.map((task, place) => ({ task, place }))
		.filter(({ task }) => isInView(task, view, today))
		.sort((a, b) => compareTasks(a.task, b.task))
		.map(({ place }) => place);
