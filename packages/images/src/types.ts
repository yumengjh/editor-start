/** What a place for pictures has to say and do. It knows nothing of the editor. */

/** A text by language, "en" at least; or the same for all. */
export type Text = string | ({ en: string } & Record<string, string>);

export interface Field {
	key: string;
	label: Text;
	/** Kept apart, never in a file that did not ask for it, and not shown again. */
	secret?: boolean;
	/** It works without. */
	optional?: boolean;
	/** Below the field; a link in it is `[words](https://…)`. */
	hint?: Text;
	placeholder?: string;
	/** What is in it at first. */
	value?: string;
	/** To put in with one press. */
	offers?: { label: string; value: string }[];
}

export type Settings = Readonly<Record<string, string>>;

export interface Picture {
	/** "3f/9a….webp", from what is in it: the same picture has the same name. */
	name: string;
	type: string;
	bytes: Uint8Array<ArrayBuffer>;
}

export interface ImageProvider {
	/** Unique, and it stays: what the user filled in is kept by it. */
	id: string;
	name: string;
	fields: Field[];
	/**
	 * Tidies what was typed, such as a whole address instead of a name. Throws a
	 * `HostingError` where it cannot be right.
	 */
	tidy?(settings: Settings): Settings;
	/** Before it is kept: rejects with a `HostingError` that says what is wrong. */
	check?(settings: Settings, signal: AbortSignal): Promise<void>;
	/**
	 * Resolves to the public address. A picture of this name that is there
	 * already is the same one. Never called twice at the same time.
	 */
	put(
		picture: Picture,
		settings: Settings,
		signal: AbortSignal,
	): Promise<string>;
}

export type Problem =
	/** Something is not filled in, or cannot be right. */
	| "field"
	/** The key is wrong, or over. */
	| "key"
	/** The key may not write there. */
	| "access"
	/** There is no such repository or bucket, or the key does not see it. */
	| "missing"
	/** Others could not see the pictures. */
	| "private"
	/** The page does not get through: no network, or it is not let in. */
	| "network"
	/** Not let in from a page, as far as one can tell. */
	| "cors"
	/** Too much at once; later it goes on. */
	| "busy"
	| "tooLarge"
	/** Stored, but its address does not show it. */
	| "unreadable"
	/** The page is not on https, where a browser does not sign. */
	| "insecure"
	| "other";

/** What went wrong, for the user; `detail` in the words of the service. */
export class HostingError extends Error {
	readonly problem: Problem;
	readonly detail: string;
	constructor(problem: Problem, detail = "") {
		super(detail ? `${problem}: ${detail}` : problem);
		this.name = "HostingError";
		this.problem = problem;
		this.detail = detail;
	}
}
