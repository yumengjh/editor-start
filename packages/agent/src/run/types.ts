/** What is said and done in a conversation. Plain data: it is stored as it is. */
import type { Place } from "../types";
import type { Failure } from "./fetch";
import type { Service } from "./services";

/** How much a model thinks before it speaks. */
export type Thinking = "off" | "some" | "much";

/** A service, a key for it and one of its models. */
export interface Connection {
	id: string;
	/** Of `services`, or "custom". */
	service: string;
	/** What the user calls it; at first the name of the service. */
	name: string;
	format: Service["format"];
	url: string;
	key: string;
	model: string;
	/** Not kept when the page is closed. */
	forget?: boolean;
}

/** Where connections are kept: never in a document, never synchronized. */
export interface KeyStore {
	read(): Connection[] | Promise<Connection[]>;
	write(connections: Connection[]): void | Promise<void>;
}

/** In the order they came. */
export type Step =
	/** `text` is empty for a model that does not tell what it thinks. */
	| { kind: "thought"; text: string; ms: number; done: boolean }
	/** Markdown. The last one is the answer. */
	| { kind: "said"; text: string; done: boolean }
	| {
			kind: "did";
			/** Of the call. */
			id: string;
			tool: string;
			/** For people: "read 3 sections". Already in their language. */
			label: string;
			/** What it asked for, or was told: to be opened. */
			detail?: string;
			state: "doing" | "done" | "failed";
	  }
	/** It waits for the user. */
	| {
			kind: "asked";
			id: string;
			text: string;
			options?: string[];
			/** More than one of them can be the answer. */
			many?: boolean;
			/** What it wants to change as well, as it begins: it is asked for that. */
			quotes?: string[];
			answer?: string;
	  }
	/** What the user said while it was at work. */
	| { kind: "added"; text: string };

/** Changes that were proposed, which the review of the editor shows. */
export interface Proposed {
	/** The id of the `ReviewSet`. */
	set: string;
	/** Of the changes in it. */
	changes: string[];
	/** The first block it is about, to go there. */
	block: string;
	/** In a few words, for the model later. */
	about: string;
}

export interface MarkRef {
	id: string;
	no: number;
	/** What was marked, cut short, and what was said about it: then. */
	quote: string;
	note?: string;
}

/** One time that something was asked for, and all that came of it. */
export interface Run {
	id: string;
	/** The conversation it belongs to. */
	chat: string;
	at: number;
	/** Beside the text, at one mark; or in the conversation. */
	where: "card" | "side";
	marks: MarkRef[];
	ask: string;
	steps: Step[];
	state: "waiting" | "running" | "done" | "stopped" | "failed";
	/** While it waits for another one at the same block: the number of that mark. */
	after?: number;
	failure?: Failure;
	changes: Proposed[];
	/** Name of the model. */
	model: string;
	usage?: { read: number; wrote: number };
}

/** How the user decided about what a run proposed. */
export interface Tally {
	left: number;
	accepted: number;
	rejected: number;
	/** Taken back by the assistant before the user had decided. */
	withdrawn: number;
}

export interface Command {
	/** What is typed after "/". */
	name: string;
	/** Also found by these: "shorter" for "精简". */
	also?: string[];
	hint: string;
	/** Put into the field to be sent as usual, */
	prompt?: string;
	/** or done at once, */
	run?(talk: Talk): void;
	/** or a part of the conversation's own view, opened at once. */
	opens?: "model" | "history" | "connect";
	/** Default: both. */
	in?: "card" | "side";
}

/** What "@" offers. */
export interface Mention {
	id: string;
	/** "2", "Heading", … */
	label: string;
	kind: "all" | "section" | "mark" | "other";
	places: Place[] | "all";
}

/** What the views work with. They know nothing of models, tools or keys. */
export interface Talk {
	/** Those of the open conversation, the oldest first. The same objects, changed in place. */
	runs(): readonly Run[];
	/** Told which run has changed; without one, anything else has. At most once a frame for one that streams. */
	subscribe(listener: (run?: string) => void): () => void;

	/**
	 * Speaks. In the conversation, while a run of it is at work: it is told before its next step.
	 * Without `text`: work through the marks; with it they are only what it can see.
	 */
	send(ask: {
		text: string;
		/**
		 * The id of a mark: it is said there, and is about that place only. While
		 * something is at work there, it is told that. Without `text`: do what is best.
		 */
		at?: string;
		/** What a "/" command stands for, with the words after it: for the model in place of `text`. */
		prompt?: string;
		marks?: string[];
		mentions?: Mention[];
	}): void;
	/** What was proposed stays. Without an id: the one in the conversation. */
	stop(run?: string): void;
	/** The same once more, for one that failed or was stopped. */
	again(run: string): void;
	/** To a step with `asked`. */
	answer(run: string, step: string, text: string): void;

	/** Those of the document that can be taken along, by their numbers. */
	marks(): MarkRef[];

	/** What was said and done at a mark, the oldest first. */
	at(mark: string): readonly Run[];
	/** The one that is at work on a mark, or waits to be; also from the conversation. */
	worksOn(mark: string): Run | null;
	/** Blocks that were changed because of a mark and wait to be decided on. */
	waitsFor(mark: string): readonly string[];

	tally(run: Run): Tally;
	/** Goes to what it proposed in the text. */
	show(run: Run): void;
	/** Goes to a mark in the text and opens its card; false: it is not there any more. */
	showMark(id: string): boolean;
	/** Proposes words of an answer for the end of the document, or after the caret. */
	insert(markdown: string): void;

	connections(): readonly Connection[];
	/** The one in use; null: a key is needed first. */
	connection(): Connection | null;
	use(id: string): void;
	forget(id: string): void;
	/** Names of models, or what is wrong. */
	models(draft: Connection): Promise<string[] | Failure>;
	/** Really asks once, with a tool. Null: it works, and is in use now. */
	connect(draft: Connection): Promise<Failure | null>;
	thinking(): Thinking;
	setThinking(thinking: Thinking): void;

	chat(): string;
	/** The newest first. `title`: the first words of it. */
	chats(): { id: string; title: string; at: number }[];
	newChat(): void;
	openChat(id: string): void;

	commands(where: "card" | "side"): Command[];
	mentions(): Mention[];
}
