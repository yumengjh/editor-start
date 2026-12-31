/** What is said and done in a conversation. Plain data: it is stored as it is. */

import type { Place } from "../types";
import type { Failure } from "./fetch";
import type { Mind } from "./mind";
import type { OfferedSkill } from "./offered";
import type { Predict } from "./predict";
import type { Service } from "./services";
import type { ServerTool, Settings } from "./settings";
import type { ToolUse } from "./tried";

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
	/**
	 * Not for talking: it makes pictures, looks after the memories, or says what
	 * could come next.
	 */
	use?: "pictures" | "memory" | "predict";
	/** What follows is as the service has it, where it is not said. */
	/** Tokens of one answer, at most. */
	maxTokens?: number;
	/** Tokens that the model takes in, with its answer. */
	context?: number;
	/** 0 to 2. */
	temperature?: number;
	/** Seconds without a word, until it is given up. */
	timeout?: number;
	/** Whether it can look at pictures. Else it is guessed from its name. */
	sees?: boolean;
	/** What it costs, where the user says so. Else as it is listed for the model. */
	price?: Price;
}

/** For a million tokens. */
export interface Price {
	/** "USD", "CNY", … */
	currency: string;
	read: number;
	wrote: number;
	/** Read from what the service has kept, and put there. Default: as `read`. */
	cached?: number;
	stored?: number;
}

/** What it came to, by our own reckoning: the service may count otherwise. */
export interface Cost {
	currency: string;
	/** All of it. */
	total: number;
	/** The parts of it. */
	read: number;
	cached: number;
	stored: number;
	wrote: number;
}

/** Tokens of one request, or of several together. */
export interface Usage {
	/** All that went in, also what was `cached` and `stored`. */
	read: number;
	/** All that came out, with what was `thought`. */
	wrote: number;
	cached?: number;
	stored?: number;
	/** Only where the service tells it. */
	thought?: number;
	/** How many requests. */
	asks?: number;
	/** Milliseconds until the first word of the first request. */
	first?: number;
	/** Milliseconds the model took, without the tools and the user. */
	ms?: number;
	/** Undefined: nobody knows what the model costs. */
	cost?: Cost;
}

/** One thing to do, of a plan. */
export interface Task {
	text: string;
	state: "todo" | "doing" | "done" | "dropped";
	/** How it was checked, or why it was dropped. */
	note?: string;
}

/** How a word is to be written, everywhere. */
export interface Word {
	from: string;
	to: string;
}

/** A part of a long note, that is done by itself. */
export interface Part {
	/** Its first and its last block. */
	from: string;
	to: string;
	/** The heading it is under. */
	title: string;
	tokens: number;
	/** What its text was: a short print of it. */
	was: string;
	state: "todo" | "doing" | "done" | "failed";
	/** So many changes came of it. */
	changed?: number;
	/** Why it did not work: a failure, "gone" or "long". */
	why?: string;
}

/** Where connections are kept: never in a document, never synchronized. */
export interface KeyStore {
	read(): Connection[] | Promise<Connection[]>;
	write(connections: Connection[]): void | Promise<void>;
	/** Told when they changed elsewhere, not of what is written here. */
	subscribe?(listener: () => void): () => void;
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
			/** The call as it was made, and what the model was told. */
			input?: string;
			output?: string;
			/** How long it took. */
			ms?: number;
	  }
	/** What it wants to do, as it stands now: there is one of them in a run. */
	| { kind: "plan"; tasks: Task[] }
	/** Somebody else has compared it with what was asked for. */
	| {
			kind: "checked";
			/** From 1. */
			round: number;
			state: "doing" | "met" | "open" | "failed";
			/** What is still wrong. */
			gaps: string[];
	  }
	/** A long note, done part by part. There is one of them for each time. */
	| {
			kind: "parts";
			/** Of the call. */
			id: string;
			task: string;
			words: Word[];
			parts: Part[];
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
	usage?: Usage;
	/** When it was over. */
	ended?: number;
	/**
	 * In the conversation: the one it comes after; null: it is the first. Several
	 * with the same one are versions of each other, and one of them is shown.
	 * Beside the text: the last one of the conversation then. Undefined, as it was
	 * stored before: the one before it in time.
	 */
	parent?: string | null;
	/** It goes on until what was asked for is met. */
	persists?: boolean;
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
	/** and it goes on until that is met; */
	persists?: boolean;
	/** or done at once, */
	run?(talk: Talk): void;
	/** or a part of the conversation's own view, opened at once. */
	opens?: "model" | "history" | "connect" | "settings";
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
export interface Chat {
	id: string;
	/** The first words of it. */
	title: string;
	at: number;
	/** Where the words are that were looked for, if not in the title. */
	found?: string;
}

/** It writes the call of a tool: that can take longer than what the tool does. */
/** In place of a tool: it is asked the same once more. */
export const AGAIN = "again";

export interface Doing {
	tool: string;
	letters: number;
}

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
		/**
		 * In the conversation: a run that this is said instead of. That one, and all
		 * that came after it, stays as another version.
		 */
		instead?: string;
		/** It goes on until all is done, and somebody else has looked at it. */
		persists?: boolean;
	}): void;
	/** What was proposed stays. Without an id: the one in the conversation. */
	stop(run?: string): void;
	/** The same once more, for one that failed or was stopped. */
	again(run: string): void;
	/** One more answer to the same. In the conversation it is another version. */
	another(run: string): void;
	/** Takes up what was stopped, or was too long. */
	goOn(run: string): void;
	/** Of a run of the conversation: which version it is, from 0, and of how many. */
	version(run: string): { at: number; of: number };
	/** Opens the version before it, or the one after. */
	turn(run: string, by: -1 | 1): void;
	/** A conversation of its own, with all up to this one; it is open then. */
	fork(run: string): void;
	/** What it does that is no step yet. */
	doing(run: string): Doing | null;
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

	/** Those to talk to. */
	connections(): readonly Connection[];
	/** The one in use; null: a key is needed first. */
	connection(): Connection | null;
	use(id: string): void;
	forget(id: string): void;
	/** The one that makes pictures. */
	painter(): Connection | null;
	/** Names of models, or what is wrong. */
	models(draft: Connection): Promise<string[] | Failure>;
	/**
	 * Really asks once, with a tool. Null: it works, and is in use now. One for
	 * pictures is only kept: to try it would cost a picture.
	 */
	connect(draft: Connection): Promise<Failure | null>;
	thinking(): Thinking;
	setThinking(thinking: Thinking): void;

	/** The document it is about. */
	readonly doc: string;
	/** What the user set, for all documents. */
	readonly settings: Settings;
	/** How well the tools went here in the last 30 days, the worst first. */
	uses(): ToolUse[];
	clearUses(): void;
	/** The same of agents outside, where the host knows. */
	outsideUses?(): Promise<readonly ToolUse[]>;
	/** Looks after the memories while nobody waits for it. */
	readonly mind: Mind;
	/** Offers words while one writes. */
	readonly predict: Predict;
	/** All models but those for pictures: the memories and the suggestions can have one of their own. */
	minds(): readonly Connection[];
	/** The tools of an address, or what is wrong. */
	outside(address: {
		url: string;
		key?: string;
	}): Promise<{ name: string; tools: ServerTool[] } | Failure>;

	chat(): string;
	/** The newest first; with `words`, only those where all of them were said. */
	chats(words?: string): Chat[];
	newChat(): void;
	openChat(id: string): void;
	/** Whether the host can remove what it keeps. */
	readonly canRemove: boolean;
	/** With what was said at marks in it; what it proposed stays. Returns how it comes back. */
	removeChat(id: string): () => void;

	commands(where: "card" | "side"): Command[];
	/** Those of the user, and those that came with a tool. */
	skills(): OfferedSkill[];
	mentions(): Mention[];
}
