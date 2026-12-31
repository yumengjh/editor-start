/** The skills there are: those of the user, and those that came with a tool. */
import { pageTools } from "@yumg/yueditor/edit";
import type { Settings, Skill } from "./settings";

export type ToolSkill = NonNullable<
	ReturnType<typeof pageTools>[number]["tool"]["skill"]
>;

export interface OfferedSkill {
	name: string;
	/** For the model. */
	description: string;
	/** The assistant may use it by itself. */
	auto: boolean;
	/** Of one that came with a tool, for the user: message keys. */
	brought?: { title: string; hint: string };
	/** Whether there can be files with it. */
	hasFiles: boolean;
	load(): Promise<Skill>;
}

/** Those of the plugins that are here. */
export const broughtSkills = (): ToolSkill[] =>
	pageTools().flatMap(({ tool }) => tool.skill ?? []);

/** By their names. One of the user with the same name counts in its place. */
export function skillsWith(
	settings: Settings,
	brought: readonly ToolSkill[],
): OfferedSkill[] {
	const own = settings.skills().map(
		(skill): OfferedSkill => ({
			name: skill.name,
			description: skill.description,
			auto: skill.auto,
			hasFiles: skill.files.length > 0,
			load: async () => skill,
		}),
	);
	const { off = [] } = settings.options();
	const others = brought
		.filter(({ name }) => !own.some((each) => each.name === name))
		.map(({ name, description, title, hint, load }): OfferedSkill => {
			const auto = !off.includes(name);
			return {
				name,
				description,
				auto,
				brought: { title, hint },
				hasFiles: true,
				load: async () => {
					const { body, files = [] } = await load();
					return { name, description, body, files, auto };
				},
			};
		});
	return [...own, ...others].sort((a, b) => (a.name < b.name ? -1 : 1));
}
