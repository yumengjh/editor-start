/**
 * What a page needs that only shows documents: `installPlugin(todoReader)` from
 * `@yumg/yueditor/core`, and `style.css`. For servers too.
 */
import { readMarks } from "./markdown";
import { showFacts } from "./still";

export { factsHtml } from "./still";

export const todoReader = {
	name: "todo",
	extend: { todo: { fromMarkdown: readMarks, toView: showFacts } },
};
