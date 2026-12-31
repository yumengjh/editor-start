/**
 * A timetable for Yueditor:
 *
 * ```ts
 * import { createEditor } from "@yumg/yueditor";
 * import { timetablePlugin } from "@yumg/yuetimetable";
 * import "@yumg/yuetimetable/style.css";
 *
 * createEditor("#editor", { plugins: [timetablePlugin()] });
 * ```
 *
 * `createTimetable` draws one without an editor.
 */
export { type Compared, compareTimetables } from "./compare";
export { type Found, readSchool, tellWeek, withFound } from "./import";
export * from "./lessons";
export { readTimetable, writeTimetable } from "./markdown";
export {
	askFor,
	propsOf,
	type TimetableAsk,
	type TimetablePlugin,
	type TimetablePluginOptions,
	timetablePlugin,
} from "./plugin";
export { timetableSchema } from "./schema";
export { timetableTools } from "./tools";
export {
	createTimetable,
	type TimetableMenu,
	type TimetableOptions,
	type TimetableView,
} from "./view";
export { shortPlace } from "./words";
