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
export { type Found, readSchool, tellWeek, withFound } from "./import";
export * from "./lessons";
export { readTimetable, writeTimetable } from "./markdown";
export {
	propsOf,
	type TimetablePlugin,
	type TimetablePluginOptions,
	timetablePlugin,
} from "./plugin";
export { timetableSchema } from "./schema";
export {
	createTimetable,
	type TimetableOptions,
	type TimetableView,
} from "./view";
export { shortPlace } from "./words";
