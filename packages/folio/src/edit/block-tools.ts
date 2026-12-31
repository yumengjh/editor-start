/**
 * The tools that blocks bring along (`BlockSchema.tools`), for whoever offers
 * tools to agents. What they do is the plugin's; here they are only found, and
 * given the arguments that are the same for all.
 */
import { allSchemas, type Block, getSchema } from "../core";
import type { PageTool } from "../model/pageTool";
import type { TaskRules } from "../model/schema";
import { styleTools } from "../model/textStyles";
import { isLimit } from "../model/tidy";
import type { BlockTool } from "../model/tool";
import { Wrong, wrong } from "./look";
import { DOCUMENT_TOOLS, type DocumentTool, type ToolSchema } from "./tools";

type Props = Block["props"];

/** As plain data: a server has it from the script that knows the blocks. */
export interface OfferedTool extends DocumentTool {
	name: string;
	title: string;
	/** Of which blocks. */
	type: string;
	/** It changes them. Else it only tells. */
	writes: boolean;
	said?: string;
}

const known = () =>
	allSchemas().flatMap(({ type, tools = [] }) =>
		tools
			// Those of the document itself come first.
			.filter(({ name }) => !(name in DOCUMENT_TOOLS))
			.map((tool) => ({ type, tool: tool as BlockTool })),
	);

const id = (description: string): ToolSchema => ({
	type: "string",
	maxLength: 128,
	description,
});

/** What plugins have for words, as arguments of an item of `format_blocks`. */
export const styleFields = (): Record<string, ToolSchema> =>
	Object.fromEntries(styleTools().map(({ name, schema }) => [name, schema]));

/** What the plugins here have for agents. */
export const blockTools = (): OfferedTool[] =>
	known().map(({ type, tool }) => {
		const { name, title, about, said, required = [], change, begins } = tool;
		const writes = Boolean(change);
		return {
			name,
			title,
			about,
			type,
			writes,
			...(said && { said }),
			fields: {
				block: id(
					`The id of a ${type}. Without it: ${writes ? "the only one there" : "all there are"}.`,
				),
				...(begins && {
					new: {
						type: "boolean",
						default: false,
						description: "Begin another one, where there is one already.",
					} as ToolSchema,
					after: id(
						"Of a new one: the id of the block it comes after. Without it: at the end.",
					),
				}),
				...tool.fields,
				...(writes && { why: DOCUMENT_TOOLS.update_blocks.fields.why }),
			},
			required: [...required, ...(writes ? ["why"] : [])],
		};
	});

/** Those for which there has to be a page, and of which blocks they are. */
export const pageTools = (): { type: string; tool: PageTool }[] =>
	allSchemas().flatMap(({ type, pageTools = [] }) =>
		pageTools
			.filter(({ name }) => !(name in DOCUMENT_TOOLS))
			.map((tool) => ({ type, tool: tool as PageTool })),
	);

/** For the tools about all to-dos of a document; none where nobody knows their dates. */
export const taskRules = (): TaskRules | undefined => getSchema("todo")?.tasks;

export function blockTool(name: string) {
	const found = known().find(({ tool }) => tool.name === name);
	return found ?? wrong(`There is no tool \`${name}\` here.`);
}

/** The one that is meant; null: there is none. */
export function meantBy(
	blocks: readonly Block[],
	type: string,
	id?: string,
): Block | null {
	const all = blocks.filter((block) => block.type === type);
	if (id !== undefined)
		return (
			all.find((block) => block.id === id) ??
			wrong(`There is no ${type} ${id} here.`)
		);
	if (all.length > 1)
		wrong(
			`There are ${all.length} here: say which one, in \`block\`: ${all.map((block) => block.id).join(", ")}.`,
		);
	return all[0] ?? null;
}

export type Told =
	/** `block`: its id. */
	{ told: ({ block: string } & Props)[] } | { wrong: string };

/** What a tool that reads has to say of all its blocks, or of the one with this id. */
export function askBlocks(
	blocks: readonly Block[],
	name: string,
	args: Props,
	id?: string,
): Told {
	try {
		const { type, tool } = blockTool(name);
		const { read } = tool;
		if (!read) return wrong(`\`${name}\` does not read.`);
		const chosen =
			id === undefined
				? blocks.filter((block) => block.type === type)
				: [meantBy(blocks, type, id) as Block];
		return {
			told: chosen.map((block) => {
				const said = read(block.props, args);
				return typeof said === "string"
					? wrong(said)
					: { ...said, block: block.id };
			}),
		};
	} catch (error) {
		if (isLimit(error)) throw error;
		if (error instanceof Wrong) return { wrong: error.message };
		throw error;
	}
}
