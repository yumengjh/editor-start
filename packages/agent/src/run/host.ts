/** What tools and models have to do with each other, and with the document. */
import type { Cut, MeasureOptions, PageLayout } from "@yumg/yueditor/edit";
import type { ReviewChange } from "@yumg/yueditor/review";
import type { EditorVersion } from "../editor";
import type { DocBlock, Mark, Place } from "../types";
import type { Failure } from "./fetch";
import type { Message } from "./log";
import type { Shape } from "./pictures";
import type { Stickers } from "./stickers";
import type { Connection, Thinking, Usage } from "./types";

/** What a tool works on: the document as it is now, and as far as this run may go. */
export interface Desk {
	/** With what this run proposed so far: a second edit goes on from the first. */
	blocks(): DocBlock[];
	/** Without what is only proposed: the marks are in this one. */
	document(): DocBlock[];
	/** Where it may change something. */
	places: readonly Place[] | "all";
	/** Blocks that another run is at work on. */
	held(): ReadonlySet<string>;
	marks(): readonly Mark[];
	/** Adds a mark of the assistant; null: there is nothing to mark. */
	mark(places: Place[], note: string): Mark | null;
	/** Why nobody is to touch this one now, or null. */
	taken(mark: Mark): "work" | "writing" | null;
	/** Another note, or another place. The user sees it, and can take it back. */
	remark(id: string, to: { note?: string; places?: Place[] }): void;
	/**
	 * The user sees it, and can take them back. Says which stay until the run is
	 * over, as it is at work there.
	 */
	unmark(ids: string[]): string[];
	/** Puts an answer on the card of a mark. */
	answer(id: string, text: string): void;
	/** What was last said at a mark. */
	answerAt(id: string): string;
	/** Whether it is one of those this run is about, and may change nothing else. */
	isBound(id: string): boolean;
	/** What was proposed in this document, and how the user decided. */
	changes(): Asked[];
	/** Takes back what waits at these blocks, with what belongs to it. Says where. */
	withdraw(blocks: string[]): string[];
	/**
	 * Takes over the document as it would be. Nothing is shown before the run is
	 * done with the place. `marks`: ids of those it was done for.
	 */
	propose(next: DocBlock[], about: Proposal): void;
	/** Shows a question and waits. Rejects when the run is stopped. */
	ask(text: string, choices?: string[], many?: boolean): Promise<string>;
	/** Asks whether these blocks may be changed as well; then they are of `places`. */
	askFor(
		text: string,
		blocks: string[],
	): Promise<{ answer: string; allowed: boolean }>;
	/** Earlier versions of the document, where the editor keeps some. */
	versions?: Versions;
	/** Whether the model can look at pictures. */
	sees: boolean;
	/** A part of a picture; or what is wrong. Only where the editor can do it. */
	crop?(src: string, cut: Cut, signal: AbortSignal): Promise<Picture | string>;
	/** Where words are on the page. Without it nothing is put beside them. */
	measure?(
		options: MeasureOptions & { blocks: DocBlock[] },
	): Promise<PageLayout>;
	/** Those of the user, where the application has some. */
	stickers?: Stickers;
	/** Has a picture made; only where the user has a model for that. */
	paint?(
		what: { prompt: string; shape: Shape; from?: Picture },
		signal: AbortSignal,
	): Promise<Made | string>;
	/** The day where the user is, "2026-12-26". */
	today(): string;
}

/** A picture, or where it is: the page may show that one, and not read it. */
export type Made = Picture | { url: string };

export interface Versions {
	/** The newest first. */
	list(): Promise<EditorVersion[]>;
	/** What it was then; null: there is no such version. */
	blocks(id: string): Promise<DocBlock[] | null>;
	/** The document without what is only proposed. Says its id. */
	save(name: string, note?: string): Promise<string>;
}

/** A change on its way to the user, or past them. */
export interface Asked {
	change: ReviewChange;
	state: "waiting" | "accepted" | "rejected";
	/** Of this run, or made for the mark it is at. */
	own: boolean;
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
	/** A text of this package, `agent.step.<key>`; with a dot in it one of a plugin, all of its name. */
	key: string;
	vars?: Record<string, string | number>;
	/** To be opened: what it read or changed. */
	detail?: string;
}

/** For the model to look at. */
export interface Picture {
	mime: string;
	base64: string;
}

export interface Tool {
	name: string;
	description: string;
	/** JSON Schema of an object. */
	parameters: Record<string, unknown>;
	/** Of a tool that a plugin of the editor brought: what it does with the note. */
	does?: "reads" | "writes";
	/** Shown while it runs, of arguments that may not be complete. */
	begins(args: Record<string, unknown>): Said;
	/** `wrong`: what the model has to put right. It does not throw for that. */
	run(
		args: Record<string, unknown>,
		signal: AbortSignal,
	): Promise<{
		text: string;
		said: Said;
		wrong?: boolean;
		pictures?: Picture[];
		/** That was all: the model is not asked again. */
		ends?: boolean;
	}>;
}

export type Event =
	| { kind: "thinks"; delta: string }
	/** Of a piece of thinking, also for a model that does not tell what. */
	| { kind: "thought" }
	| { kind: "says"; delta: string }
	/** This piece of text is complete. */
	| { kind: "said" }
	/** It writes a call, which can take long: so many letters of it are there. */
	| { kind: "writes"; tool: string; letters: number }
	/** `input`: what it was called with, as it was given. */
	| { kind: "does"; id: string; tool: string; said: Said; input?: string }
	/** `output`: what the model was told. */
	| { kind: "did"; id: string; said: Said; wrong: boolean; output?: string }
	/** The connection broke off, or it is too busy: it is asked the same once more. */
	| { kind: "again" }
	/** What was added is with the model now. */
	| { kind: "heard"; text: string }
	/** Of one request. Without `cost`. */
	| { kind: "used"; usage: Usage };

export interface Job {
	connection: Connection;
	thinking: Thinking;
	system: string;
	/** What was before; the last one is what is asked for now. */
	messages: Message[];
	tools: Tool[];
	signal: AbortSignal;
	onEvent(event: Event): void;
	/** Requests at most. Default 40. */
	turns?: number;
	/** It would stop here. Says what it is told to go on with, or null. */
	goesOn?(): Promise<string | null>;
}

/** One run of a model with tools, until it has nothing more to do. */
export interface Working {
	/** Rejects never: `null` when it is done, or what went wrong. */
	done: Promise<{ failure: Failure; detail?: string } | null>;
	/** Says something before its next step. */
	add(text: string): void;
}
