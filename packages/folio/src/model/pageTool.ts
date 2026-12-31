/**
 * A tool of a block that lies over the text (`BlockSchema.floats`): it needs the
 * page, to put something beside words. Only the assistant in an editor has one;
 * a server, which has none, does not offer these tools.
 */

import type { AtWords } from "../layout/follow";
import type { Box, Fit, Near, PageLayout, Where } from "../layout/map";
import type { ToolSchema } from "./tool";
import type { BlockProps } from "./types";

/** A block of the type, as it is now. */
export interface PageBlock<P extends BlockProps = BlockProps> {
	id: string;
	props: P;
}

export interface ToolPage {
	/** All is in percent of the width of the text, downwards as well. */
	layout: PageLayout;
	/** So wide is the text, in pixels at a text size of 16. */
	width: number;
	/**
	 * Where something of this size goes beside these words, or beside a box that
	 * is known: free here and at the other usual width. Text: what is wrong.
	 */
	place(
		size: { w: number; h: number },
		near: Near | Box,
		more?: {
			/** On which side of it, or at which corner. */
			side?: Where;
			/** Ids that make room: what is about to move itself. */
			except?: readonly string[];
			/** What is about to be there. */
			also?: readonly Box[];
			/** The block it stays at, where it cannot go to the one it is beside. */
			anchor?: string;
			/** Right there, whatever is under it: the place was said as numbers. */
			exact?: boolean;
		},
	): Fit | string;
	/** The block with text at this height. */
	at(y: number): string;
	/** The height that a new block is drawn from which is kept beside this one. */
	line(block: string): number;
	/**
	 * Which words something is at, for `follow`: these, or those next to a box.
	 * `kept`: the block with text that a new one is beside, or the one it is in.
	 */
	words(kept: string, near: Near | Box): AtWords;
}

/** `parts`: the ids of those in it to tell of one by one; none: of all as one. */
export interface PageMade<P extends BlockProps = BlockProps> {
	/** Blocks to put in, each at the one that it is kept at (`Fit.block`). */
	added?: { beside: string; props: P; parts: string[] }[];
	/** What others become; `null`: nothing is left. `beside`: it moves there. */
	changed?: {
		block: string;
		props: P | null;
		beside?: string;
		parts: string[];
	}[];
	/** The ids of what the call has a name for. */
	names?: Record<string, string>;
}

/**
 * How something is done well, for a model to read before it begins: too long to
 * be told each time. The assistant has it among its skills.
 */
export interface ToolSkill {
	/** a–z, 0–9 and single hyphens. */
	name: string;
	/** For the user: a message key, or text. */
	title: string;
	hint: string;
	/** For the model: what it is for, and when to read it. */
	description: string;
	/** Markdown. Called when it is read. */
	load(): Promise<{ body: string; files?: { path: string; text: string }[] }>;
}

export interface PageTool<P extends BlockProps = BlockProps> {
	/** As in `BlockTool`, like the next five. */
	name: string;
	title: string;
	about: string;
	fields: Record<string, ToolSchema>;
	required?: string[];
	said?: string;
	skill?: ToolSkill;
	/** The blocks whose surroundings are needed. */
	around(args: BlockProps, mine: readonly PageBlock<P>[]): string[];
	/** Text: what has to be put right; then nothing is changed. */
	run(
		args: BlockProps,
		page: ToolPage,
		mine: readonly PageBlock<P>[],
	): PageMade<P> | string;
}
