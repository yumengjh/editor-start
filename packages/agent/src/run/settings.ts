/**
 * What the user set for the assistant, for all documents: what it is to keep
 * to, what it remembers, skills, outside tools and how it looks things up.
 *
 * All of it is records of one form, so that a host can keep them anywhere: in
 * this browser as here, or on several devices. Of two with the same kind and
 * id the later one counts (`later`), also when it says that it was removed.
 */

import {
	CONTEXT_LIMITS,
	FEEDBACK_KINDS,
	type FeedbackKind,
	type MemoryKind,
} from "@yumg/yueditor/edit";
import type { Clock } from "./clock";
import type { Spent } from "./spent";
import type { Tried } from "./tried";

/** A file of a skill. Only text is kept: nothing here could use the rest. */
export interface SkillFile {
	path: string;
	text: string;
}

/** A package in the format of https://agentskills.io/specification. */
export interface Skill {
	name: string;
	description: string;
	license?: string;
	compatibility?: string;
	metadata?: Record<string, string>;
	allowedTools?: string;
	/** Of SKILL.md, below its fields. */
	body: string;
	files: SkillFile[];
	/** The assistant may use it by itself. By its command it can be used always. */
	auto: boolean;
}

/** An agent outside, by the key it came with. */
export interface Outsider {
	id: string;
	/** What the user calls it. */
	name: string;
}

export interface Memory {
	text: string;
	/** Since when it is known like this. */
	since: number;
	/** Without it, of an earlier version: "user". */
	kind?: MemoryKind;
	/** The last day it is true, "2027-01-04". */
	until?: string;
	/** Only for this document. */
	doc?: string;
	/** Who wrote it: the user, or an agent outside. Else: the assistant. */
	by?: "me" | Outsider;
	/** What the user said, letter by letter. */
	words?: string;
	/** The user has not agreed yet: no model is told of it. */
	waits?: boolean;
	/** While it waits: the one it is to take the place of. */
	replaces?: string;
	/** When it was last looked for and found. */
	used?: number;
	/** How often the user said so, where it was more than once. */
	times?: number;
	/** It was suggested for the instructions once: not again. */
	raised?: boolean;
}

/** What somebody wants to have changed that only the user may change. */
export type Suggestion = {
	why: string;
	/** Else: the assistant. */
	by?: Outsider;
	at: number;
} & (
	| {
			what: "instructions";
			/** The words there now; without them it is added at the end. */
			old?: string;
			new: string;
			/** Memories that say the same, and are not needed any more then. */
			memories?: string[];
	  }
	| { what: "skill"; name: string; description: string; instructions: string }
);

/** What an agent said of the tools, for whoever makes them. */
export interface Feedback {
	kind: FeedbackKind;
	/** The one it is about. */
	tool?: string;
	text: string;
	/** What would have helped. */
	better?: string;
	/** Else: the assistant, with this model. */
	by?: Outsider;
	model?: string;
	at: number;
}

/** What was done with the memories in the background, to be taken back. */
export interface Tidied {
	at: number;
	/** "learned" from a conversation, or "tidied" all of them. */
	what: "learned" | "tidied";
	model: string;
	/** Tokens. */
	read: number;
	wrote: number;
	changes: { id: string; before: Memory | null; after: Memory | null }[];
	undone?: boolean;
}

/** A tool as a server tells of it. */
export interface ServerTool {
	name: string;
	description: string;
	schema: Record<string, unknown>;
	off?: boolean;
}

/** Outside tools, by the Model Context Protocol. */
export interface Server {
	name: string;
	url: string;
	on: boolean;
	/** When the user is asked before something is sent there. */
	asks: "always" | "first" | "never";
	/** As they were when it was last asked. */
	tools: ServerTool[];
}

export const SEARCHES = [
	"auto",
	"model",
	"free",
	"exa",
	"bocha",
	"serper",
	"firecrawl",
	"off",
] as const;
/** Who looks things up on the web. */
export type Search = (typeof SEARCHES)[number];

export interface Options {
	search: Search;
	/** Whether it reads pages. */
	reads: boolean;
	remembers: boolean;
	/** Memories out of a conversation once it is over. */
	learns: boolean;
	/** Goes through all memories from time to time. */
	tidies: boolean;
	/** The page goes to what it changes, one after the other. */
	follows: boolean;
	/** Counts how well the tools go, and agents may say how they find them. */
	feedback: boolean;
	/** The connection that does both. Else: the one for the conversation. */
	mind?: string;
	/** Skills that came with a tool, and are used only by their command. */
	off?: string[];
}
export const DEFAULTS: Options = {
	search: "auto",
	reads: true,
	remembers: true,
	learns: true,
	tidies: true,
	follows: true,
	feedback: true,
};

/** What there is of each kind. */
export interface SettingValues {
	/** "agents": what it is to keep to, always, as in an AGENTS.md. */
	guide: string;
	memory: Memory;
	skill: Skill;
	suggestion: Suggestion;
	/** "memory": what matters most of it, for when there is too much to tell. */
	summary: string;
	tidied: Tidied;
	/** By a conversation: when the last was said that memories were made of. */
	learned: number;
	/** By day, device, purpose and model: a counter. See spent.ts. */
	spent: Spent;
	/** By day and device: a counter. See tried.ts. */
	tried: Tried;
	feedback: Feedback;
	/** "clock": where the user is. See clock.ts. */
	clock: Clock;
	server: Server;
	/** "options" */
	options: Partial<Options>;
	/**
	 * A key: "search <service>", or "server <id>". A host that synchronizes
	 * leaves these out, unless nobody on the way can read them.
	 */
	secret: string;
}
export type Kind = keyof SettingValues;

export interface Item<K extends Kind = Kind> {
	kind: K;
	id: string;
	/** When it was changed. */
	at: number;
	/** null: it was removed. */
	value: SettingValues[K] | null;
}

/** Where they are kept. */
export interface SettingStore {
	load(): Item[] | Promise<Item[]>;
	/** Throws or rejects where there is no room for it. */
	put(item: Item): void | Promise<void>;
	/** Told of what was changed elsewhere, such as on another device. */
	subscribe?(listener: (items: Item[]) => void): () => void;
}

/** Which of two with the same kind and id counts: the same one everywhere. */
export function later(a: Item, b: Item): Item {
	if (a.at !== b.at) return a.at > b.at ? a : b;
	return JSON.stringify(a.value) >= JSON.stringify(b.value) ? a : b;
}

export const GUIDE_LIMIT = CONTEXT_LIMITS.instructions;
export const MEMORY_LIMIT = CONTEXT_LIMITS.memory;
export const MOST_MEMORIES = CONTEXT_LIMITS.memories;

const text = (value: unknown): value is string => typeof value === "string";
const object = (value: unknown): value is Record<string, unknown> =>
	Boolean(value) && typeof value === "object" && !Array.isArray(value);

const count = (value: unknown) =>
	typeof value === "number" && Number.isFinite(value) && value >= 0;
const counts = (value: Record<string, unknown>, ...names: string[]) =>
	names.every((name) => value[name] === undefined || count(value[name]));
/** They are summed: one that is no number would spoil all of them. */
const isUsage = (value: unknown) =>
	object(value) &&
	count(value.read) &&
	count(value.wrote) &&
	counts(value, "cached", "stored", "thought", "asks", "first", "ms") &&
	(value.cost === undefined ||
		(object(value.cost) &&
			text(value.cost.currency) &&
			["total", "read", "cached", "stored", "wrote"].every((name) =>
				count((value.cost as Record<string, unknown>)[name]),
			)));

const checks: { [K in Kind]: (value: unknown) => boolean } = {
	guide: text,
	summary: text,
	secret: text,
	options: object,
	memory: (value) => object(value) && text(value.text),
	learned: (value) => typeof value === "number",
	tidied: (value) => object(value) && Array.isArray(value.changes),
	spent: (value) =>
		object(value) &&
		text(value.day) &&
		/^\d{4}-\d\d-\d\d$/.test(value.day) &&
		text(value.service) &&
		text(value.name) &&
		text(value.model) &&
		text(value.purpose) &&
		isUsage(value.usage),
	tried: (value) =>
		object(value) &&
		text(value.day) &&
		/^\d{4}-\d\d-\d\d$/.test(value.day) &&
		object(value.tools) &&
		Object.values(value.tools).every(
			(use) =>
				object(use) &&
				["calls", "failed", "again", "most", "ms", "slowest"].every((name) =>
					count(use[name]),
				) &&
				object(use.why) &&
				Object.values(use.why).every(count),
		),
	feedback: (value) =>
		object(value) &&
		text(value.text) &&
		typeof value.at === "number" &&
		FEEDBACK_KINDS.some((kind) => kind === value.kind) &&
		(value.tool === undefined || text(value.tool)) &&
		(value.better === undefined || text(value.better)),
	clock: (value) =>
		object(value) && text(value.zone) && typeof value.offset === "number",
	suggestion: (value) =>
		object(value) &&
		text(value.why) &&
		(value.what === "instructions"
			? text(value.new)
			: value.what === "skill" &&
				text(value.name) &&
				text(value.description) &&
				text(value.instructions)),
	skill: (value) =>
		object(value) &&
		text(value.name) &&
		text(value.description) &&
		text(value.body) &&
		Array.isArray(value.files) &&
		value.files.every(
			(file) => object(file) && text(file.path) && text(file.text),
		),
	server: (value) =>
		object(value) &&
		text(value.name) &&
		text(value.url) &&
		Array.isArray(value.tools) &&
		value.tools.every((tool) => object(tool) && text(tool.name)),
};
/** What is stored can be of another version, or broken. */
export function isItem(value: unknown): value is Item {
	if (!object(value) || !text(value.kind) || !text(value.id)) return false;
	if (!Object.hasOwn(checks, value.kind) || typeof value.at !== "number")
		return false;
	return value.value === null || checks[value.kind as Kind](value.value);
}

/**
 * Who listens in this page: a browser tells only the others of a change, but
 * two documents can be open in one, each with its own settings.
 */
const nearby = new Set<{ name: string; tell(item: Item): void }>();

/** In this browser, a record each: two pages do not overwrite each other. */
export function browserSettings(
	name = "yueditor.agent.settings",
): SettingStore {
	const start = `${name}/`;
	const parsed = (text: string | null): Item | null => {
		try {
			const found = JSON.parse(text ?? "null");
			return isItem(found) ? found : null;
		} catch {
			return null;
		}
	};
	const read = (key: string): Item | null => {
		try {
			return parsed(localStorage.getItem(key));
		} catch {
			return null;
		}
	};
	/** Those of this store: they know what is put here. */
	const own = new Set<unknown>();
	return {
		load() {
			try {
				return Object.keys(localStorage)
					.filter((key) => key.startsWith(start))
					.flatMap((key) => read(key) ?? []);
			} catch {
				return [];
			}
		},
		put(item) {
			const key = `${start}${item.kind}/${item.id}`;
			// Nobody else has it: there is no need to know that it was there.
			if (item.value === null) localStorage.removeItem(key);
			else localStorage.setItem(key, JSON.stringify(item));
			for (const each of [...nearby])
				if (each.name === name && !own.has(each)) each.tell(item);
		},
		subscribe(listener) {
			const onStorage = ({ key, oldValue, newValue }: StorageEvent) => {
				if (!key?.startsWith(start)) return;
				const [kind, ...id] = key.slice(start.length).split("/");
				const item =
					newValue === null
						? {
								kind,
								id: id.join("/"),
								// Later than what it was, also after a clock that was ahead.
								at: Math.max(Date.now(), (parsed(oldValue)?.at ?? 0) + 1),
								value: null,
							}
						: read(key);
				if (isItem(item)) listener([item]);
			};
			const here = { name, tell: (item: Item) => listener([item]) };
			own.add(here);
			nearby.add(here);
			globalThis.addEventListener?.("storage", onStorage);
			return () => {
				own.delete(here);
				nearby.delete(here);
				globalThis.removeEventListener?.("storage", onStorage);
			};
		},
	};
}

export type Settings = ReturnType<typeof createSettings>;

/** The records at hand, for the views and for what the model is told. */
export function createSettings(store?: SettingStore, isLocal = false) {
	const items = new Map<string, Item>();
	const listeners = new Set<() => void>();
	const keyOf = (kind: Kind, id: string) => `${kind}/${id}`;
	const tell = () => {
		for (const listener of [...listeners]) listener();
	};
	const take = (found: readonly Item[]) => {
		for (const item of found) {
			if (!isItem(item)) continue;
			const key = keyOf(item.kind, item.id);
			const old = items.get(key);
			items.set(key, old ? later(old, item) : item);
		}
		tell();
	};
	let ready: Promise<void> | null = null;
	const loaded = store?.load();
	if (Array.isArray(loaded)) take(loaded);
	else if (loaded)
		ready = loaded
			.then(take, (error) => console.error("[yueagent]", error))
			.finally(() => {
				ready = null;
			});
	const stop = store?.subscribe?.(take);

	const get = <K extends Kind>(kind: K, id: string) =>
		(items.get(keyOf(kind, id)) as Item<K> | undefined)?.value ?? null;
	const all = <K extends Kind>(kind: K) =>
		[...items.values()].flatMap((item) =>
			item.kind === kind && item.value !== null
				? [{ id: item.id, value: item.value as SettingValues[K] }]
				: [],
		);
	/** False: there was no room for it, and all is as before. */
	async function set<K extends Kind>(
		kind: K,
		id: string,
		value: SettingValues[K] | null,
	): Promise<boolean> {
		const key = keyOf(kind, id);
		const old = items.get(key);
		// Also after a clock that was ahead.
		const at = Math.max(Date.now(), (old?.at ?? 0) + 1);
		const item: Item<K> = { kind, id, at, value };
		items.set(key, item);
		tell();
		try {
			await store?.put(item);
			return true;
		} catch (error) {
			console.error("[yueagent]", error);
			if (items.get(key) === item) {
				if (old) items.set(key, old);
				else items.delete(key);
				tell();
			}
			return false;
		}
	}

	return {
		/** They are only in this browser. */
		isLocal,
		/** Until those that are kept elsewhere are there; null: they are. */
		ready: () => ready,
		subscribe(listener: () => void) {
			listeners.add(listener);
			return () => {
				listeners.delete(listener);
			};
		},
		get,
		set,
		options: (): Options => ({ ...DEFAULTS, ...get("options", "options") }),
		setOptions: (next: Partial<Options>) =>
			set("options", "options", { ...get("options", "options"), ...next }),
		guide: () => get("guide", "agents") ?? "",
		skills: () =>
			all("skill")
				.map(({ value }) => value)
				.sort((a, b) => (a.name < b.name ? -1 : 1)),
		/** The oldest first: what was told of them before stays as it was. */
		memories: () =>
			all("memory")
				.map(({ id, value }) => ({ id, ...value }))
				.sort((a, b) => a.since - b.since || (a.id < b.id ? -1 : 1)),
		suggestions: () =>
			all("suggestion")
				.map(({ id, value }) => ({ id, ...value }))
				.sort((a, b) => a.at - b.at),
		/** The newest first. */
		tidied: () =>
			all("tidied")
				.map(({ id, value }) => ({ id, ...value }))
				.sort((a, b) => b.at - a.at),
		/** Conversations that memories were made of, with what was last said in it. */
		learned: () => all("learned").map(({ id, value }) => ({ id, when: value })),
		/** In no order. */
		spent: () => all("spent").map(({ id, value }) => ({ id, ...value })),
		tried: () => all("tried").map(({ id, value }) => ({ id, ...value })),
		/** The newest first. */
		feedback: () =>
			all("feedback")
				.map(({ id, value }) => ({ id, ...value }))
				.sort((a, b) => b.at - a.at),
		servers: () =>
			all("server")
				.map(({ id, value }) => ({ id, ...value }))
				.sort((a, b) => a.name.localeCompare(b.name)),
		end() {
			stop?.();
			listeners.clear();
		},
	};
}
