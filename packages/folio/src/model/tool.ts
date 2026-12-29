/**
 * What a kind of block lets agents do with it: said by whoever brings the
 * block, and offered by the assistant in the editor and by servers for other
 * agents. Neither of them knows the block, nor does the editor.
 */
import type { BlockProps } from "./types";

/** JSON Schema, as far as both sides check it. */
export interface ToolSchema {
	type: "object" | "array" | "string" | "integer" | "number" | "boolean";
	description?: string;
	properties?: Record<string, ToolSchema>;
	required?: string[];
	additionalProperties?: false;
	items?: ToolSchema;
	enum?: string[];
	minLength?: number;
	maxLength?: number;
	minItems?: number;
	maxItems?: number;
	minimum?: number;
	maximum?: number;
	default?: boolean | number | string;
}

/**
 * One tool: with `read` it tells something, with `change` it makes something of
 * a block. It runs where there is no page, too.
 *
 * The arguments that are the same for all are added to `fields`: which `block`,
 * `why` it is changed and, with `begins`, `new` and `after`.
 */
export interface BlockTool<P extends BlockProps = BlockProps> {
	/** In small letters, and of its own among all tools: "read_timetable". */
	name: string;
	/** For people, in English: other applications show it. */
	title: string;
	/**
	 * For the model, in English. Many see only the first sentence: what an
	 * argument looks like belongs there.
	 */
	about: string;
	fields: Record<string, ToolSchema>;
	required?: string[];
	/** What the assistant says it did, from the `messages` of the plugin: "timetable.wasRead". */
	said?: string;
	/** It can make a new block of this type. */
	begins?: boolean;
	/**
	 * What such a block says, as plain data. Text: what is wrong with the
	 * question. `args.today`: the date where the user is.
	 */
	read?(props: P, args: BlockProps): BlockProps | string;
	/**
	 * All props of what becomes of the block, or (`null`) of a new one. Text:
	 * what has to be put right; then nothing is changed.
	 */
	change?(props: P | null, args: BlockProps): P | string;
}
