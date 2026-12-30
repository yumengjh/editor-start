/**
 * What a page needs that only shows documents: `installPlugin(timetableReader)`
 * from `@yumg/yueditor/core`, and `style.css`. No view, and no document either:
 * for servers too.
 */
import { shownSchema } from "./still";

export { timetableHtml } from "./still";

export const timetableReader = {
	name: shownSchema.type,
	blocks: [
		{
			type: shownSchema.type,
			defaults: shownSchema.defaults,
			schema: shownSchema,
		},
	],
};
