/** The timetable as a block of the editor. */

import { icons } from "./icons";
import { messages, type Translate } from "./locale";
import { type Timetable, toTimetable } from "./model";
import { TYPE, timetableSchema } from "./schema";
import { createTimetable, type TimetableOptions } from "./view";

/** The parts of the editor that are used here; neither depends on the other. */
export interface TimetableBlockContext {
	block: { id: string; props: Record<string, unknown> };
	readOnly: boolean;
	editor: { readonly locale: string; t: Translate };
	update(props: Record<string, unknown>): void;
}

export type TimetablePluginOptions = Pick<
	TimetableOptions,
	"now" | "onOpen" | "onClose"
>;

const OPTIONAL = ["name", "start", "group", "lost"] as const;

/** What is not in the table any more is taken out of the block, too. */
export const propsOf = (table: Timetable): Record<string, unknown> => ({
	...Object.fromEntries(OPTIONAL.map((name) => [name, undefined])),
	...table,
});

export type TimetablePlugin = ReturnType<typeof timetablePlugin>;

/**
 * ```ts
 * createEditor("#editor", { plugins: [timetablePlugin()] });
 * ```
 */
export function timetablePlugin(options: TimetablePluginOptions = {}) {
	return {
		name: TYPE,
		messages,
		blocks: [
			{
				type: TYPE,
				defaults: timetableSchema.defaults,
				schema: timetableSchema,
				render(el: HTMLElement, first: TimetableBlockContext) {
					let ctx = first;
					let table = toTimetable(ctx.block.props);
					const view = createTimetable(el, {
						...options,
						table,
						readOnly: ctx.readOnly,
						locale: ctx.editor.locale,
						translate: (key, vars) => ctx.editor.t(key, vars),
						onChange(next) {
							table = next;
							ctx.update(propsOf(next));
						},
					});
					return {
						update(next: TimetableBlockContext) {
							const same = next.block.props === ctx.block.props;
							ctx = next;
							if (!same) {
								const read = toTimetable(ctx.block.props);
								// Its own change comes back as another object.
								const own = toTimetable({ ...table });
								if (JSON.stringify(read) !== JSON.stringify(own)) table = read;
							}
							view.update({
								table,
								readOnly: ctx.readOnly,
								locale: ctx.editor.locale,
							});
						},
						destroy: view.destroy,
					};
				},
				slash: {
					label: "timetable.name",
					icon: icons.table,
					keywords: [
						...messages.zh.timetable.keywords.split(" "),
						...messages.en.timetable.keywords.split(" "),
					],
					group: "advanced" as const,
				},
			},
		],
	};
}
