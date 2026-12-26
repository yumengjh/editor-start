/** What tools and models have to do with each other, and with the document. */
import type { ReviewChange } from "@yumg/yueditor/review";
import type { DocBlock, Mark, Place } from "../types";
import type { Failure } from "./fetch";
import type { Message } from "./log";
import type { Connection, Thinking } from "./types";

/** What a tool works on: the document as it is now, and as far as this run may go. */
export interface Desk {
	/** With what this run proposed so far: a second edit goes on from the first. */
	blocks(): DocBlock[];
	/** Where it may change something. */
	places: readonly Place[] | "all";
	/** Blocks that another run is at work on. */
	held(): ReadonlySet<string>;
	marks(): readonly Mark[];
	/** Adds a mark of the assistant; null: there is nothing to mark. */
	mark(places: Place[], note: string): Mark | null;
	/**
	 * Takes over the document as it would be. Nothing is shown before the run is
	 * done with the place. `marks`: ids of those it was done for.
	 */
	propose(next: DocBlock[], about: Proposal): void;
	/** Shows a question and waits. Rejects when the run is stopped. */
	ask(text: string, options?: string[]): Promise<string>;
	/** Asks whether these blocks may be changed as well; then they are of `places`. */
	askFor(
		text: string,
		blocks: string[],
	): Promise<{ answer: string; allowed: boolean }>;
}

export interface Proposal {
	why: string;
	/** By the id of a block, where that is not `why`. */
	reasons: Record<string, string>;
	/** By the id of a block: those with the same word are decided on as one. */
	together: Record<string, string>;
	/** Blocks that were moved, the last one last. */
	moved: string[];
	/** Several versions of one block: the changes are given, with their `option`. */
	versions?: ReviewChange[];
	marks: string[];
}

/** For people: what a step was. The view says it in their language. */
export interface Said {
	/** A text of this package, `agent.step.<key>`. */
	key: string;
	vars?: Record<string, string | number>;
	/** To be opened: what it read or changed. */
	detail?: string;
}

export interface Tool {
	name: string;
	description: string;
	/** JSON Schema of an object. */
	parameters: Record<string, unknown>;
	/** Shown while it runs, of arguments that may not be complete. */
	begins(args: Record<string, unknown>): Said;
	/** `wrong`: what the model has to put right. It does not throw for that. */
	run(
		args: Record<string, unknown>,
		signal: AbortSignal,
	): Promise<{ text: string; said: Said; wrong?: boolean }>;
}

export type Event =
	| { kind: "thinks"; delta: string }
	/** Of a piece of thinking, also for a model that does not tell what. */
	| { kind: "thought" }
	| { kind: "says"; delta: string }
	/** This piece of text is complete. */
	| { kind: "said" }
	| { kind: "does"; id: string; tool: string; said: Said }
	| { kind: "did"; id: string; said: Said; wrong: boolean }
	/** What was added is with the model now. */
	| { kind: "heard"; text: string }
	| { kind: "used"; read: number; wrote: number };

export interface Job {
	connection: Connection;
	thinking: Thinking;
	system: string;
	/** What was before; the last one is what is asked for now. */
	messages: Message[];
	tools: Tool[];
	signal: AbortSignal;
	onEvent(event: Event): void;
}

/** One run of a model with tools, until it has nothing more to do. */
export interface Working {
	/** Rejects never: `null` when it is done, or what went wrong. */
	done: Promise<{ failure: Failure; detail?: string } | null>;
	/** Says something before its next step. */
	add(text: string): void;
}
