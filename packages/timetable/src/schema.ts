/**
 * The timetable as a document has it: in Markdown, in HTML and as text. It has
 * nothing of the view, for it also runs where there is no page (the MCP server
 * runs it in QuickJS).
 */

import { readTimetable, writeTimetable } from "./markdown";
import { emptyTimetable, lessonsOf, toTimetable } from "./model";
import { timetableTools } from "./tools";
import { escapeHtml, spanOf } from "./words";

type Block = { props: Record<string, unknown> };
export const TYPE = "timetable";
const DAY_NAMES = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

const fence = /^(`{3,}|~{3,})\s*timetable\s*$/;

export const timetableSchema = {
	type: TYPE,
	content: false,
	defaults: (): Record<string, unknown> => ({ ...emptyTimetable() }),
	toMarkdown: ({ props }: Block) =>
		`\`\`\`${TYPE}\n${writeTimetable(toTimetable(props))}\n\`\`\``,
	tools: timetableTools,
	/** Rows of lessons: readable wherever it is pasted, without a stylesheet. */
	toHtml({ props }: Block) {
		const table = toTimetable(props);
		// An export has no language of its own: that of what is written in it.
		const chinese = table.courses.some(({ name }) =>
			/\p{Script=Han}/u.test(name),
		);
		const day = (n: number) =>
			chinese ? `周${"一二三四五六日"[n - 1]}` : DAY_NAMES[n - 1];
		const weekly = ({ weeks = "", odd }: { weeks?: string; odd?: string }) =>
			chinese
				? `${weeks && `${weeks} `}${odd ? (odd === "odd" ? "单" : "双") : ""}${weeks || odd ? "周" : ""}`
				: [weeks && `weeks ${weeks}`, odd].filter(Boolean).join(" ");
		const rows = [
			...lessonsOf(table).map(({ course, slot }) => [
				day(slot.day),
				`${slot.from}${slot.to > slot.from ? `–${slot.to}` : ""}`,
				spanOf(table, slot),
				course.name,
				slot.place ?? "",
				course.teacher ?? "",
				weekly(slot),
			]),
			...table.courses
				.filter((course) => !course.times.length)
				.map((course) => [
					"",
					"",
					"",
					course.name,
					"",
					course.teacher ?? "",
					weekly(course),
				]),
		];
		return `<table data-block="${TYPE}"><tbody>${rows
			.map(
				(cells) =>
					`<tr>${cells.map((cell) => `<td>${escapeHtml(cell)}</td>`).join("")}</tr>`,
			)
			.join("")}</tbody></table>`;
	},
	/** Courses, rooms and teachers can be searched for. */
	plainText: ({ props }: Block) =>
		toTimetable(props)
			.courses.map(({ name, teacher, times }) =>
				[name, teacher, ...new Set(times.map((slot) => slot.place))]
					.filter(Boolean)
					.join(" "),
			)
			.join("\n"),
	parsers: [
		{
			// Before that of code: to that one it would be a language.
			priority: 900,
			interruptsParagraph: true,
			parse(
				lines: string[],
				index: number,
				ctx: {
					// biome-ignore lint/suspicious/noExplicitAny: whatever a block is to the editor
					createBlock(type: string, props?: Record<string, unknown>): any;
				},
			) {
				const open = lines[index].match(fence);
				if (!open) return null;
				let end = index + 1;
				while (end < lines.length && lines[end].trim() !== open[1]) end++;
				const table = readTimetable(lines.slice(index + 1, end).join("\n"));
				return {
					blocks: [ctx.createBlock(TYPE, { ...table })],
					next: Math.min(end + 1, lines.length),
				};
			},
		},
	],
};
