import { blockIdOf } from "@yumg/yueditor/review";
import { promptOf, shortCount } from "../chat/words";
import type { AgentEditor } from "../editor";
import { partsOf } from "../places";
import { foundPlaces } from "../state";
import { textOf } from "../text";
import type { DocBlock, Mark, Place } from "../types";
import { lineOfRuns, parentOf, versionsOf as siblingsOf } from "./branches";
import { ANSWER, fitting, limitsOf, tokensOf } from "./budget";
import { chatsOf } from "./chats";
import { keepClock } from "./clock";
import { listModels, shortModel } from "./connect";
import {
	askMessage,
	changedSince,
	documentMessage,
	NOTE_LIMIT,
	systemPrompt,
} from "./context";
import type { Failure } from "./fetch";
import { seesPictures } from "./files";
import type {
	Desk,
	Event,
	Job,
	Proposal,
	Said,
	Tool,
	Versions,
	Working,
} from "./host";
import { append, type Entry, type Log, toMessages } from "./log";
import { holding, toTell } from "./memory";
import { createMind } from "./mind";
import { broughtSkills, skillsWith } from "./offered";
import { ownTools } from "./own";
import { isLeft, leftOf, PART, PARTS, partsTool, type Work } from "./parts";
import {
	checkPrompt,
	createGoal,
	type Goal,
	MOST_TURNS,
	PLAN,
	REPORT,
	reportTool,
	type Verdict,
} from "./persist";
import { cropPicture, makePicture, smaller } from "./pictures";
import { createPredict } from "./predict";
import { addUsage, costOf, money, priceOf } from "./prices";
import { Proposals } from "./proposals";
import { createSchedule } from "./schedule";
import { browserSettings, createSettings, type SettingStore } from "./settings";
import { placesIn } from "./shown";
import { createSpent, type Purpose } from "./spent";
import { stickersOf } from "./stickers";
import { makeTools } from "./tools";
import { createTried, type ToolUse } from "./tried";
import {
	AGAIN,
	type Command,
	type Connection,
	type Doing,
	type KeyStore,
	type MarkRef,
	type Mention,
	type Price,
	type Run,
	type Step,
	type Talk,
	type Thinking,
	type Usage,
} from "./types";
import { WebError } from "./web";

/** Where conversations are kept. Without one they are only in memory. */
export interface RunStore {
	load(doc: string): Run[] | Promise<Run[]>;
	/** Once for each, when it is over: it does not change any more. */
	put(doc: string, run: Run): void | Promise<void>;
	/** Without it nobody can remove a conversation. */
	remove?(doc: string, runs: string[]): void | Promise<void>;
	/** Told of what came or went elsewhere, not of what is done here. */
	subscribe?(doc: string, listener: (changes: RunChange[]) => void): () => void;
}
export interface RunChange {
	id: string;
	/** Null: it is gone. */
	run: Run | null;
}

/** The marks, as far as a conversation has to do with them. */
export interface Marks {
	all(): readonly Mark[];
	add(places: Place[], note: string): Mark | null;
	/** By the assistant: the user sees it, and can take it back. */
	change(id: string, to: { note?: string; places?: Place[] }): void;
	remove(ids: readonly string[]): void;
	/** The user has begun to write at it. */
	isWriting(id: string): boolean;
	/** Its changes were accepted; returns what puts it back. */
	settle(id: string): (() => void) | null;
	open(id: string): void;
}

/** The part that knows Pi. It is fetched when something is sent. */
export interface Engine {
	work(job: Job): Working;
	probe(
		connection: Connection,
	): Promise<{ failure: Failure; detail?: string } | null>;
}

export interface TalkOptions {
	editor: AgentEditor;
	doc: string;
	marks: Marks;
	keys: KeyStore;
	runs?: RunStore;
	/** Default: in this browser. */
	settings?: SettingStore;
	/** They are in this browser, and nowhere else. Default: without `settings`. */
	isLocal?: boolean;
	commands?: Command[];
	tools?(editor: AgentEditor): Tool[];
	/** Of agents outside, for the settings. */
	toolUse?(): Promise<readonly ToolUse[]>;
	engine(): Promise<Engine>;
	/** Before it goes to a place in the text. */
	onGo?(): void;
	/** What was asked for at a mark is there to be seen. */
	onShown?(mark: string): void;
	/** Other words were asked for, on the phone's toolbar. */
	onAnother?(): void;
}

type Ask = Parameters<Talk["send"]>[0];

/** What was changed is shown when it was left alone for so long, in ms. */
const SHOWN_AFTER = 1500;

interface Active {
	run: Run;
	working?: Working;
	/** What was said before the model was there. */
	early: string[];
	/** The mark it is about, where it was said beside the text. */
	at?: string;
	/** It works through its marks, and only through them. */
	handles: boolean;
	/** What others have done meanwhile: said with the next result of a tool. */
	news: string[];
	/** Where it may change something. */
	places: Place[] | "all";
	/** Of these, what the user let it change as well. */
	widened: Place[];
	/** Marks that go when it is done, as it is at work there. */
	leaves: Set<string>;
	answers: Map<
		string,
		{ resolve(text: string): void; reject(reason: unknown): void }
	>;
	over: boolean;
	/** When the current piece of thinking began. */
	began: number;
	/** So many steps are of answers that were complete. */
	kept: number;
	/** When a tool began, by its call. */
	calls: Map<string, number>;
	/** How often a tool has failed since it last worked. */
	misses: Map<string, number>;
	doing: Doing | null;
	/** Until what it changed last is shown. */
	showing?: ReturnType<typeof setTimeout>;
	goal?: Goal;
	connection?: Connection;
	/** Null: nobody knows. */
	price?: Price | null;
}

/** Characters of thinking that are kept of one run. */
const MOST_THOUGHT = 20_000;
const CHOICE = "yueditor.agent.use";
const HANDLE =
	"Work through the marks below, as one piece of work. Do what the note of each asks for; where the note is a question, use answer_mark; where it asks for other ways to say it, use offer_versions; where there is none, improve the words. Say with `mark` which mark a change is for.";

const beside = (no: number, empty: boolean) =>
	`${empty ? "Improve these words.\n" : ""}This is said at mark ${no}. Change only what is marked, by whole sentences. To change other blocks as well, first use ask_user with their ids in \`blocks\`. If other ways to say it are asked for, offer them with offer_versions: they are shown right there. If it is a question, only answer it: what you say is shown at this mark. Do not add another mark here.`;

const newId = (): string =>
	globalThis.crypto?.randomUUID?.() ??
	`${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;

const isOver = ({ state }: Run) => state !== "waiting" && state !== "running";
const isSaid = (step: Step): step is Extract<Step, { kind: "said" }> =>
	step.kind === "said";
const answerOf = ({ steps }: Run) => {
	const said = steps.filter(isSaid);
	return said[said.length - 1]?.text.trim() ?? "";
};
const short = (text: string, most: number) =>
	text.length > most ? `${text.slice(0, most)}…` : text;

/** Where the user is, not in UTC. */
const today = () => {
	const now = new Date();
	const two = (n: number) => String(n).padStart(2, "0");
	return `${now.getFullYear()}-${two(now.getMonth() + 1)}-${two(now.getDate())}`;
};

type Crop = NonNullable<AgentEditor["cropImage"]>;

function versionsOf(editor: AgentEditor): Versions | undefined {
	if (!editor.hasVersions) return;
	return {
		list: async () => (await editor.listVersions?.()) ?? [],
		blocks: async (id) => (await editor.getVersion?.(id)) ?? null,
		async save(name, note) {
			const made = await editor.saveVersion?.(name);
			if (!made) throw new Error("The version was not saved.");
			if (note) await editor.updateVersion?.(made.id, { note });
			return made.id;
		},
	};
}

/** A store may refuse: then it is there until the page closes. */
const store = (write: () => unknown) =>
	void (async () => write())().catch((error) =>
		console.error("[yueagent]", error),
	);

export type TalkHost = ReturnType<typeof createTalk>;

/** The conversation about one document: what was said, what runs, what came of it. */
export function createTalk(options: TalkOptions) {
	const { editor, doc, marks, keys } = options;
	const t = (key: string, vars?: Record<string, string | number>) =>
		editor.t(`agent.${key}`, vars);
	const listeners = new Set<(run?: string) => void>();
	const settings = createSettings(
		options.settings ?? browserSettings(),
		options.isLocal ?? !options.settings,
	);
	const device = editor.storage?.device;
	/** Of tools that need the page: nothing without them. */
	const brought = () => (editor.measure ? broughtSkills() : []);
	const schedule = createSchedule();
	const active = new Map<string, Active>();
	const asked = new Map<string, Ask>();
	/** Whether a mark was settled by changes that were accepted, and how it comes back. */
	const settled = new Map<string, () => void>();
	/** What was decided and the model was not told of. */
	const untold = { accepted: new Set<string>(), rejected: new Set<string>() };

	const spent = createSpent(settings, today, device);
	const tried = createTried(settings, today, device);
	void keepClock(settings);
	const runs: Run[] = [];
	/** By conversation, and there by the one it comes after: the open version. */
	const versions = new Map<string, Map<string, string>>();
	/** The open conversation as it is shown, until something is different. */
	let line: readonly Run[] | null = null;
	/** In the order they were done, so that what a model has read stays as it was. */
	let logs = new Map<string, Log>();
	let chat = newId();
	/** The document as a conversation began with it. */
	const begun = new Map<string, DocBlock[]>();
	/** What was found outside in a conversation: addresses in it may be read. */
	const found = new Map<string, string[]>();
	/** Outside tools that may be used without being asked for, in a conversation. */
	const allowed = new Set<string>();
	let connections: Connection[] = [];
	let { id: using, thinking = "some" } = (device?.get(CHOICE) ?? {}) as {
		id?: string;
		thinking?: Thinking;
	};
	/** What was said before there was a connection. */
	let pending: Ask | null = null;
	let ended = false;

	/* --------------------------------- told -------------------------------- */

	const changed = new Set<string>();
	let frame = 0;
	const flush = () => {
		cancelAnimationFrame(frame);
		frame = 0;
		const ids = [...changed];
		changed.clear();
		for (const id of ids) for (const listener of [...listeners]) listener(id);
	};
	/** Letters come faster than one sees; a hidden page draws no frames. */
	const tell = (run?: string) => {
		if (ended) return;
		if (run === undefined) {
			line = null;
			for (const listener of [...listeners]) listener();
			return;
		}
		changed.add(run);
		if (document.hidden) flush();
		else if (!frame) frame = requestAnimationFrame(flush);
	};

	/* ------------------------------- changes ------------------------------- */

	const proposals = new Proposals(
		editor,
		({ set, changes, accepted }) => {
			const run = runs.find(({ id }) => id === set);
			if (run) {
				const number = numberOf(run);
				for (const id of changes) {
					const words = t("model.change", { no: number, block: id });
					untold.accepted.delete(words);
					untold.rejected.delete(words);
					if (accepted !== null)
						untold[accepted ? "accepted" : "rejected"].add(words);
				}
			}
			for (const { mark, done } of proposals.marksOf(set)) {
				const back = settled.get(mark);
				if (done && !back) {
					const undo = marks.settle(mark);
					if (undo) settled.set(mark, undo);
				} else if (!done && back) {
					settled.delete(mark);
					back();
				}
			}
			tell();
		},
		(id) => {
			const run = runs.find((each) => each.id === id);
			if (run?.where === "card" && run.marks[0] && !ended)
				options.onShown?.(run.marks[0].id);
		},
	);

	/** What a run is called when a model is told of it. */
	const numberOf = (run: Run) =>
		runs.filter((each) => each.chat === run.chat).indexOf(run) + 1;

	function entryOf(run: Run): Entry {
		const { id, at, where, steps, changes, state } = run;
		return {
			id,
			at,
			where,
			marks: run.marks.map(({ no }) => no),
			ask: run.ask || t("model.handled"),
			steps: steps.flatMap((step) => (step.kind === "did" ? step.label : [])),
			changes: changes.map(({ about }) => ({ id: `${numberOf(run)}`, about })),
			answer: answerOf(run),
			state: state === "failed" || state === "stopped" ? state : "done",
		};
	}

	/* ------------------------------- versions ------------------------------ */

	const runsOf = (id: string) => runs.filter((run) => run.chat === id);
	const lineOf = (id: string) => lineOfRuns(runsOf(id), versions.get(id));
	const isSide = ({ where }: Run) => where === "side";

	function choose(run: Run) {
		const own = versions.get(run.chat) ?? new Map<string, string>();
		versions.set(run.chat, own);
		own.set(parentOf(runsOf(run.chat), run.id) ?? "", run.id);
	}
	/** What is proposed in a version that is not open is not in the text. */
	function setAside() {
		const shown = new Set(
			[...new Set(runs.map((run) => run.chat))]
				.flatMap(lineOf)
				.map(({ id }) => id),
		);
		proposals.setAside(
			new Set(runs.flatMap(({ id }) => (shown.has(id) ? [] : id))),
		);
	}

	/* --------------------------------- runs -------------------------------- */

	const labelOf = ({ key, vars }: Said) =>
		key.includes(".") ? editor.t(key, vars) : t(`step.${key}`, vars);

	function onEvent(work: Active, event: Event) {
		const { run } = work;
		if (work.over) return;
		const { steps } = run;
		const open = (kind: "thought" | "said") => {
			for (let i = steps.length - 1; i >= 0; i--) {
				const step = steps[i];
				if (step.kind === kind) return step.done ? undefined : step;
			}
		};
		switch (event.kind) {
			case "writes":
				work.doing = { tool: event.tool, letters: event.letters };
				break;
			case "thinks": {
				work.doing = null;
				const step = open("thought");
				const last = steps[steps.length - 1];
				if (step?.kind === "thought") {
					step.text += event.delta;
					step.ms = Date.now() - work.began;
				} else if (last?.kind === "thought") {
					// Between the two it only saw to its plan, which has a place of its own.
					work.began = Date.now() - last.ms;
					last.done = false;
					last.text += `\n\n${event.delta}`;
				} else {
					work.began = Date.now();
					steps.push({
						kind: "thought",
						text: event.delta,
						ms: 0,
						done: false,
					});
				}
				break;
			}
			case "thought": {
				const step = open("thought");
				if (step?.kind !== "thought") return;
				step.ms = Date.now() - work.began;
				step.done = true;
				// Nothing was thought: some services only say that they begin.
				if (!step.text && step.ms < 400) steps.splice(steps.indexOf(step), 1);
				break;
			}
			case "says": {
				work.doing = null;
				const step = open("said");
				if (step?.kind === "said") step.text += event.delta;
				else steps.push({ kind: "said", text: event.delta, done: false });
				break;
			}
			case "said": {
				const step = open("said");
				if (step) step.done = true;
				break;
			}
			case "does":
				work.doing = null;
				work.calls.set(event.id, Date.now());
				// The plan itself is there to be seen.
				if (event.tool === PLAN) break;
				steps.push({
					kind: "did",
					id: event.id,
					tool: event.tool,
					label: labelOf(event.said),
					detail: event.said.detail,
					input: event.input,
					state: "doing",
				});
				break;
			case "did": {
				const step = steps.find(
					(each) => each.kind === "did" && each.id === event.id,
				);
				if (step?.kind !== "did") return;
				step.label = labelOf(event.said);
				step.detail = event.said.detail;
				step.state = event.wrong ? "failed" : "done";
				step.output = event.output;
				step.ms = Date.now() - (work.calls.get(event.id) ?? Date.now());
				const misses = work.misses.get(step.tool) ?? 0;
				work.misses.set(step.tool, event.wrong ? misses + 1 : 0);
				tried.add(step.tool, {
					ms: step.ms,
					misses,
					...(event.wrong && { wrong: event.output ?? "" }),
				});
				work.kept = steps.length;
				break;
			}
			case "used":
				spend(work, event.usage, run.where === "card" ? "card" : "chat");
				if (work.doing?.tool !== AGAIN) work.kept = steps.length;
				break;
			case "heard":
				return;
			case "again":
				// What it had begun to say it says anew.
				while (
					steps.length > work.kept &&
					steps[steps.length - 1].kind === "said"
				)
					steps.pop();
				work.doing = { tool: AGAIN, letters: 0 };
				break;
		}
		tell(run.id);
	}

	/** One run has one connection: all of it costs the same. */
	function spend(
		{ run, connection, price }: Active,
		usage: Usage,
		purpose: Purpose,
	) {
		// One by one: where long requests cost more, two short ones do not.
		const used = price ? { ...usage, cost: costOf(usage, price) } : usage;
		run.usage = addUsage(run.usage, used);
		if (connection) spent.add({ connection, purpose, usage: used });
		return used;
	}

	/** All that is left open is closed, and nothing more comes. */
	function finish(
		work: Active,
		result: { failure: Failure; detail?: string } | null,
	) {
		if (work.over) return;
		work.over = true;
		clearTimeout(work.showing);
		const { run } = work;
		active.delete(run.id);
		for (const each of work.answers.values()) each.reject(new Error("over"));
		let left = MOST_THOUGHT;
		for (const step of run.steps) {
			if (step.kind === "thought") {
				if (!step.done) step.ms = Date.now() - work.began;
				if (step.text.length > left) {
					const half = Math.floor(left / 2);
					step.text = `${step.text.slice(0, half)}\n…\n${step.text.slice(step.text.length - half)}`;
				}
				left = Math.max(0, left - step.text.length);
			}
			if (step.kind === "thought" || step.kind === "said") step.done = true;
			else if (
				(step.kind === "did" || step.kind === "checked") &&
				step.state === "doing"
			)
				step.state = "failed";
			else if (step.kind === "parts")
				for (const part of step.parts)
					if (part.state === "doing") part.state = "todo";
		}
		work.doing = null;
		run.ended = Date.now();
		run.state = !result
			? "done"
			: result.failure === "stopped"
				? "stopped"
				: "failed";
		if (run.state === "failed") run.failure = result?.failure;
		const proposed = proposals.finish(run.id, work.at !== undefined);
		if (proposed) {
			run.changes = [proposed];
			for (const other of active.values())
				if (other.run.state === "running")
					other.news.push(
						t("model.done", {
							no: run.marks.map(({ no }) => no).join("、") || "–",
							about: proposed.about,
						}),
					);
		}
		hold();
		keep(run);
		tell(run.id);
		tell();
		if (!ended) minding.moved(run.chat);
		if (!result && !ended && work.leaves.size) marks.remove([...work.leaves]);
	}

	/** What the user said themselves. */
	const saidBy = ({ ask, steps }: Run) => [
		ask,
		...steps.flatMap((step) =>
			step.kind === "added"
				? step.text
				: step.kind === "asked"
					? (step.answer ?? "")
					: [],
		),
	];
	const saidIn = (id: string) =>
		runs.filter((each) => each.chat === id).flatMap(saidBy);

	const keep = (run: Run) => {
		logs.set(run.chat, append(logs.get(run.chat) ?? [], entryOf(run)));
		if (!ended) store(() => options.runs?.put(doc, run));
	};

	/**
	 * An answer at a mark is something said there, on its card; it is not only
	 * told of in the conversation it was asked for in.
	 */
	function answerAt(work: Active, id: string, text: string) {
		if (work.over) return;
		if (work.at === id) {
			work.run.steps.push({ kind: "said", text, done: true });
			return tell(work.run.id);
		}
		const mark = marks.all().find((each) => each.id === id);
		if (!mark) return;
		const run: Run = {
			id: newId(),
			chat: work.run.chat,
			at: Date.now(),
			where: "card",
			marks: [refOf(mark)],
			ask: "",
			steps: [],
			state: "running",
			changes: [],
			model: work.run.model,
			parent: isSide(work.run) ? work.run.id : work.run.parent,
		};
		runs.push(run);
		// First as one that is at work: when that is over, there is news.
		tell();
		run.steps.push({ kind: "said", text, done: true });
		run.state = "done";
		keep(run);
		tell(run.id);
		tell();
	}

	/** The marks that go along, where they are in what a model reads now. */
	const marksOf = (ids: readonly string[] = []) => {
		const before = editor.getBlocks();
		const now = proposals.blocks();
		return marks
			.all()
			.filter((mark) => ids.includes(mark.id))
			.map((mark) => {
				if (now === before) return { mark, places: foundPlaces(mark) };
				const places = placesIn(
					foundPlaces(mark),
					before,
					now,
					proposals.blocksOf(mark.id),
				);
				const parts = partsOf(now, places);
				return { mark: parts.length ? { ...mark, parts } : mark, places };
			});
	};

	/** What is asked for once more is not to be accepted as it was. */
	const hold = () =>
		proposals.hold([
			...new Set(
				[...active.values()].flatMap(({ at, places }) =>
					at === undefined || places === "all"
						? []
						: places.map(({ block }) => block),
				),
			),
		]);

	/** What is told of the user each time. */
	function remembered() {
		const all = holding(settings.memories(), { today: today(), doc });
		const { told, left } = toTell(all);
		const summary = settings.get("summary", "memory");
		return { told, left, ...(left && summary && { summary }) };
	}

	async function carryOut(work: Active, ask: Ask, signal: AbortSignal) {
		const { run, at, handles } = work;
		const connection = current();
		const waits = settings.ready();
		if (waits) await waits;
		if (work.over) return;
		const along = marksOf(at === undefined ? ask.marks : [at]);
		if (handles) work.places = along.flatMap(({ places }) => places);
		const readOnly = editor.isReadOnly();
		run.state = "running";
		run.after = undefined;
		tell(run.id);
		signal.addEventListener("abort", () => finish(work, stopped), {
			once: true,
		});
		if (!connection) return finish(work, { failure: "key" });
		work.connection = connection;

		const now = editor.getBlocks();
		const focus = [
			...along.flatMap(({ places }) => places.map(({ block }) => block)),
			...(ask.mentions ?? []).flatMap(({ places }) =>
				places === "all" ? [] : places.map(({ block }) => block),
			),
			...(editor.getRange()?.places.map(({ block }) => block) ?? []),
		];
		let first = begun.get(run.chat);
		let news = first ? changedSince(first, now) : "";
		// So much is new that it is better read as a whole.
		if (!first || news.length > 12_000) {
			first = now;
			news = "";
			begun.set(run.chat, now);
		}
		const others = [...active.values()].flatMap((other) =>
			other === work || other.run.state !== "running" || !other.run.marks.length
				? []
				: other.run.marks.map(({ no, quote }) => `${no} ${short(quote, 40)}`),
		);
		const said = [
			at === undefined && handles ? HANDLE : (ask.prompt ?? ask.text),
			...(at === undefined
				? []
				: [beside(run.marks[0]?.no ?? 0, !ask.text.trim())]),
			...(ask.mentions ?? []).flatMap(({ label, places }) =>
				places === "all"
					? []
					: `@${label}: ${places.map(({ block }) => `[${block}]`).join(" ")}`,
			),
		]
			.filter(Boolean)
			.join("\n");
		const painter = readOnly ? null : painting();
		const { search, reads, remembers } = settings.options();
		const system = systemPrompt({
			language: editor.locale,
			readOnly,
			today: today(),
			guide: settings.guide(),
			memories: remembers ? remembered() : undefined,
			skills: skillsWith(settings, readOnly ? [] : brought()).filter(
				({ auto }) => auto,
			),
			web: search !== "off" || reads,
			paints: Boolean(painter),
			sees: seesPictures(connection),
			persists: Boolean(run.persists) && !readOnly,
		});
		const { context, maxTokens = 0 } = limitsOf(connection);
		// Half of it is for what comes while it works, and for the answer.
		const room = Math.max(
			context / 5,
			context / 2 - maxTokens / 2 - tokensOf(system),
		);
		const whole = documentMessage(first, { focus });
		const before = new Set(lineOf(run.chat).map(({ id }) => id));
		/** Of it, as much as there is room for. */
		const share = (room * 0.7) / Math.max(1, tokensOf(whole));
		const text =
			tokensOf(whole) > room * 0.7
				? documentMessage(first, {
						focus,
						limit: Math.min(
							NOTE_LIMIT,
							Math.max(1500, Math.floor(whole.length * share)),
						),
					})
				: whole;
		const { messages, left } = fitting(
			// Only what is said in this version of it.
			toMessages((logs.get(run.chat) ?? []).filter(({ id }) => before.has(id))),
			room - tokensOf(text),
		);
		messages.push({
			role: "user",
			content: askMessage({
				text: said,
				marks: along.map(({ mark }) =>
					// What is said there is what was said just now.
					at === undefined ? mark : { ...mark, note: undefined },
				),
				changed: news,
				decided: {
					accepted: [...untold.accepted],
					rejected: [...untold.rejected],
				},
				waiting: proposals.waiting().map(({ set, blocks }) => {
					const from = runs.find(({ id }) => id === set);
					return t("model.waiting", {
						no: from ? numberOf(from) : "–",
						blocks: blocks.map((id) => `[${id}]`).join(" "),
					});
				}),
				others,
			}),
		});
		const unfinished = at === undefined && !readOnly && workLeft(run.chat);
		if (unfinished)
			messages[messages.length - 1].content += `\n\n${leftOf(unfinished)}`;
		untold.accepted.clear();
		untold.rejected.clear();
		messages[0] = {
			...messages[0],
			content: `${text}${left ? `\n\n[${t("model.left", { count: left })}]` : ""}\n\n${messages[0].content}`,
		};

		const desk: Desk = {
			blocks: () => proposals.blocks(),
			get places() {
				return work.places;
			},
			held: () => schedule.held(run.id),
			marks: marks.all,
			document: () => editor.getBlocks(),
			mark: (places, note) => (work.over ? null : marks.add(places, note)),
			taken: ({ id }) =>
				marks.isWriting(id)
					? "writing"
					: [...active.values()].some(
								(other) =>
									other !== work &&
									other.handles &&
									other.run.marks.some((mark) => mark.id === id),
							)
						? "work"
						: null,
			remark: (id, to) => {
				if (!work.over) marks.change(id, to);
			},
			unmark(ids) {
				if (work.over) return [];
				const later = ids.filter((id) => id === work.at);
				for (const id of later) work.leaves.add(id);
				const now = ids.filter((id) => id !== work.at);
				if (now.length) marks.remove(now);
				return later;
			},
			answer: (id, text) => answerAt(work, id, text),
			answerAt(id) {
				const said = talk.at(id).filter(isOver).map(answerOf).filter(Boolean);
				return said[said.length - 1] ?? "";
			},
			isBound: (id) => handles && run.marks.some((mark) => mark.id === id),
			changes() {
				const here = new Set(at === undefined ? [] : proposals.blocksOf(at));
				return proposals.all().map(({ run: by, change, state }) => ({
					change,
					state,
					own: by === run.id || here.has(blockIdOf(change)),
				}));
			},
			withdraw(blocks) {
				if (work.over) return [];
				const gone = proposals.withdraw(blocks);
				// Its places were in the text with what is gone now.
				if (work.places !== "all")
					work.places = [
						...marksOf(run.marks.map(({ id }) => id)).flatMap(
							({ places }) => places,
						),
						...work.widened,
					];
				hold();
				tell();
				return gone;
			},
			propose: (next: DocBlock[], about: Proposal) => {
				if (work.over) return;
				const all =
					at === undefined ? about.marks : [...new Set([...about.marks, at])];
				proposals.propose(
					run.id,
					shortModel(connection.model),
					next,
					{ ...about, marks: all },
					at !== undefined,
				);
				hold();
				// At a mark one waits for the one place, and it may try a few versions.
				// Here one wants to see how it goes on, also while it reads and thinks.
				if (at !== undefined) return;
				clearTimeout(work.showing);
				work.showing = setTimeout(() => {
					if (!work.over) proposals.settle(run.id);
				}, SHOWN_AFTER);
			},
			ask: (text, choices, many) =>
				question(work, { text, options: choices, ...(many && { many }) }),
			versions: versionsOf(editor),
			sees: seesPictures(connection),
			stickers: stickersOf(editor),
			...(editor.measure && {
				measure: (options) =>
					(editor.measure as NonNullable<AgentEditor["measure"]>)(options),
			}),
			...(editor.cropImage && {
				crop: (src, cut, signal) =>
					cropPicture(
						(src, cut) => (editor.cropImage as Crop)(src, cut),
						src,
						cut,
						signal,
					),
			}),
			...(painter && {
				async paint(what, signal) {
					try {
						const made = await makePicture(painter, what, signal);
						// What a picture costs is told by nobody.
						spent.add({
							connection: painter,
							purpose: "pictures",
							usage: { read: 0, wrote: 0, asks: 1 },
						});
						return "url" in made ? made : await smaller(made);
					} catch (error) {
						signal.throwIfAborted();
						if (!(error instanceof WebError)) throw error;
						return `The picture was not made (${error.failure}). ${t(
							`chat.fail.${error.failure}`,
							{ service: error.by, model: painter.model },
						)}`;
					}
				},
			}),
			today,
			async askFor(text, blocks) {
				const yes = t("chat.allow");
				const answer = await question(work, {
					text,
					options: [yes, t("chat.leave")],
					quotes: proposals
						.blocks()
						.filter(({ id }) => blocks.includes(id))
						.map((block) => short(textOf(block).trim(), 60))
						.filter(Boolean),
				});
				const allowed = answer === yes;
				if (allowed && work.places !== "all") {
					const more = blocks.map((block): Place => ({ kind: "block", block }));
					work.widened.push(...more);
					work.places = [...work.places, ...more];
					schedule.widen(run.id, blocks);
					hold();
				}
				return { answer, allowed };
			},
		};
		const tools = makeTools(desk).filter(
			({ name, does }) => !readOnly || !(WRITES.has(name) || does === "writes"),
		);

		let engine: Engine;
		try {
			[engine, work.price] = await Promise.all([
				options.engine(),
				priceOf(connection),
			]);
		} catch {
			return finish(work, { failure: "offline" });
		}
		if (work.over) return;
		if (run.persists)
			work.goal = createGoal({
				writes: new Set([
					...CHANGES,
					...tools.filter(({ does }) => does === "writes").map((it) => it.name),
				]),
				reads: SEES,
				onPlan(tasks) {
					const step = run.steps.find((each) => each.kind === "plan");
					if (step?.kind === "plan") step.tasks = tasks;
					else run.steps.push({ kind: "plan", tasks });
					tell(run.id);
				},
				check: (round) =>
					compare(work, engine, tools, {
						round,
						system: checkPrompt(editor.locale),
						// Without what the other one says of itself: it is to be seen.
						asked: [...lineOf(run.chat).filter(isSide).flatMap(saidBy)]
							.filter(Boolean)
							.join("\n\n"),
						guide: settings.guide(),
						limit: Math.floor(room),
						signal,
					}),
				onChecked(round, verdict) {
					const step = run.steps.find(
						(each) => each.kind === "checked" && each.round === round,
					);
					if (step?.kind !== "checked") return;
					step.gaps = verdict?.gaps ?? [];
					step.state = !verdict
						? "failed"
						: verdict.met
							? "met"
							: verdict.gaps.length
								? "open"
								: "failed";
					tell(run.id);
				},
			});
		const working = engine.work({
			connection,
			thinking,
			system,
			messages,
			turns: run.persists ? MOST_TURNS : undefined,
			goesOn: work.goal && (() => work.goal?.goesOn() ?? Promise.resolve(null)),
			tools: [
				...tools.map((tool) => told(work, tool)),
				// Beside the text it is about one place.
				...(at === undefined && !handles && !readOnly
					? [told(work, inParts(work, desk, engine, signal))]
					: []),
				...(work.goal ? [work.goal.tool] : []),
				...ownTools({
					settings,
					brought: brought(),
					connection,
					doc,
					today,
					said: () => saidIn(run.chat),
					sources: () => [
						...saidIn(run.chat),
						JSON.stringify(editor.getBlocks()),
						...(found.get(run.chat) ?? []),
					],
					found(words) {
						found.set(run.chat, [...(found.get(run.chat) ?? []), words]);
					},
					async agrees(what, { why = "", name = "" }, quotes) {
						const yes = t("chat.agree");
						const answer = await question(work, {
							text: [t(`chat.agrees.${what}`, { name }), why]
								.filter(Boolean)
								.join("\n"),
							options: [yes, t("chat.agreeNo")],
							quotes,
						});
						return answer === yes;
					},
					async may(server, name, args) {
						const key = JSON.stringify([run.chat, server.id, name]);
						if (server.asks === "never") return true;
						if (server.asks === "first" && allowed.has(key)) return true;
						const once = t("chat.sendOnce");
						const always = t("chat.sendChat");
						const answer = await question(work, {
							text: t("chat.sendAsk", { name: server.name, tool: name }),
							options: [
								once,
								...(server.asks === "first" ? [always] : []),
								t("chat.sendNo"),
							],
							// All of it: something could be hidden at the end.
							quotes: Object.entries(args).map(
								([field, value]) =>
									`${field}: ${typeof value === "string" ? value : JSON.stringify(value)}`,
							),
						});
						if (answer === always) allowed.add(key);
						return answer === once || answer === always;
					},
				}).map((tool) => told(work, tool)),
				...(options.tools?.(editor) ?? []),
			],
			signal,
			onEvent: (event) => onEvent(work, event),
		});
		work.working = working;
		for (const text of work.early) working.add(text);
		finish(work, await working.done);
	}

	/** What was cut into parts last in a conversation, if not all of it is done. */
	function workLeft(id: string): Work | null {
		const last = lineOf(id)
			.flatMap(({ steps }) => steps)
			.filter((step) => step.kind === "parts")
			.pop();
		return last && isLeft(last) ? last : null;
	}

	/** Has a long note done part by part, each by a model that sees only that. */
	function inParts(
		work: Active,
		desk: Desk,
		engine: Engine,
		whole: AbortSignal,
	): Tool {
		const { run } = work;
		const connection = work.connection as Connection;
		const { context, maxTokens = ANSWER } = limitsOf(connection);
		return partsTool({
			desk,
			language: editor.locale,
			guide: () => settings.guide(),
			size: Math.max(300, Math.min(PART, context * 0.15, maxTokens * 0.4)),
			left: () => workLeft(run.chat),
			onWork({ task, words, parts }) {
				if (work.over) return;
				const step = run.steps.find(
					(each) => each.kind === "parts" && each.parts === parts,
				);
				if (step?.kind === "parts") Object.assign(step, { task, words });
				else run.steps.push({ kind: "parts", id: newId(), task, words, parts });
				tell(run.id);
			},
			async work({ system, message, tools, turns, signal, onUsed }) {
				let answer = "";
				const ended = await engine.work({
					connection,
					thinking,
					system,
					messages: [{ role: "user", content: message }],
					tools,
					turns,
					signal: AbortSignal.any([signal, whole]),
					onEvent(event) {
						if (event.kind === "says") answer += event.delta;
						// What it said before it did something is not the answer.
						else if (event.kind === "does") answer = "";
						else if (event.kind === "used")
							onUsed(spend(work, event.usage, "chat"));
					},
				}).done;
				return ended ? { failure: ended.failure } : { answer };
			},
			async ask({ left, tokens, cost, ms }) {
				// It is asked about what is to be seen in the text.
				proposals.settle(run.id);
				const on = t("chat.partsOn", { count: left });
				const enough = t("chat.partsEnough");
				const answer = await question(work, {
					text: t(cost ? "chat.partsAskCost" : "chat.partsAsk", {
						count: left,
						tokens: shortCount(Math.round(tokens)),
						minutes: Math.max(1, Math.round(ms / 60_000)),
						...(cost && {
							cost: money(cost.total, cost.currency, editor.locale),
						}),
					}),
					options: [on, enough],
				});
				return answer === on
					? "on"
					: answer === enough
						? "enough"
						: { different: answer };
			},
		});
	}

	/** Somebody who has not seen the work looks at what came of it. */
	async function compare(
		work: Active,
		engine: Engine,
		tools: readonly Tool[],
		{
			round,
			system,
			asked,
			guide,
			limit,
			signal,
		}: {
			round: number;
			system: string;
			asked: string;
			guide: string;
			limit: number;
			signal: AbortSignal;
		},
	): Promise<Verdict | null> {
		const { run, connection } = work;
		if (!connection || work.over) return null;
		run.steps.push({ kind: "checked", round, state: "doing", gaps: [] });
		tell(run.id);
		const changes = proposals
			.all()
			.filter((each) => each.run === run.id)
			.map(({ change }) => {
				const [was, is] = [change.before, change.after].map((block) =>
					block ? short(textOf(block).trim(), 1200) : "",
				);
				return `[${blockIdOf(change)}]\nbefore: ${was || "(nothing)"}\nnow: ${is || "(removed)"}`;
			})
			.join("\n\n");
		let verdict: Verdict | null = null;
		const enough = new AbortController();
		const stop = () => enough.abort();
		signal.addEventListener("abort", stop, { once: true });
		try {
			await engine.work({
				connection,
				thinking,
				system,
				messages: [
					{
						role: "user",
						content: [
							`What the user asked for:\n<<<\n${asked}\n>>>`,
							guide.trim() &&
								`What they want kept to in all notes:\n<<<\n${guide.trim()}\n>>>`,
							changes && `What was changed:\n${short(changes, 24_000)}`,
							`What was answered:\n<<<\n${answerOf(run)}\n>>>`,
							`The note as it stands now:\n${documentMessage(proposals.blocks(), { limit: Math.max(1500, Math.min(NOTE_LIMIT, limit)) })}`,
						]
							.filter(Boolean)
							.join("\n\n"),
					},
				],
				tools: [
					...tools.filter(
						({ name, does }) => LOOKS.has(name) || does === "reads",
					),
					reportTool((found) => {
						verdict = found;
					}),
				],
				turns: 12,
				signal: enough.signal,
				onEvent(event) {
					if (event.kind === "used") spend(work, event.usage, "check");
					// It called something else along with its report. All was said.
					else if (verdict && event.kind !== "did") stop();
					else if (event.kind === "does" && event.tool !== REPORT) {
						work.doing = { tool: event.tool, letters: 0 };
						tell(run.id);
					}
				},
			}).done;
		} finally {
			signal.removeEventListener("abort", stop);
			work.doing = null;
		}
		return work.over ? null : verdict;
	}

	const question = (
		{ run, answers }: Active,
		step: {
			text: string;
			options?: string[];
			many?: boolean;
			quotes?: string[];
		},
	) =>
		new Promise<string>((resolve, reject) => {
			const id = newId();
			run.steps.push({ kind: "asked", id, ...step });
			answers.set(id, { resolve, reject });
			tell(run.id);
		});

	/** What others did is said by the way: nobody is asked once more for it. */
	const told = (work: Active, tool: Tool): Tool => ({
		...tool,
		async run(args, signal) {
			const result = await tool.run(args, signal);
			if (!result.wrong) work.goal?.did(tool.name);
			if (!work.news.length) return result;
			const news = work.news.splice(0).join("\n");
			return { ...result, text: `${result.text}\n\n[${news}]` };
		},
	});

	function begin(ask: Ask) {
		const { at } = ask;
		const along = marksOf(at === undefined ? ask.marks : [at]);
		if (at !== undefined && !along.length) return;
		const own = runsOf(chat);
		const instead =
			at === undefined && own.some(({ id }) => id === ask.instead)
				? ask.instead
				: undefined;
		// What comes after it is of another version then.
		if (instead) stop();
		const side = lineOf(chat).filter(isSide);
		const run: Run = {
			id: newId(),
			chat,
			at: Date.now(),
			where: at === undefined ? "side" : "card",
			marks: along.map(({ mark }) => refOf(mark)),
			ask: ask.text.trim(),
			steps: [],
			state: "waiting",
			changes: [],
			model: current()?.model ?? "",
			parent: instead
				? parentOf(own, instead)
				: (side[side.length - 1]?.id ?? null),
			...(ask.persists && at === undefined && { persists: true }),
		};
		runs.push(run);
		if (at === undefined) {
			choose(run);
			if (instead) setAside();
			proposals.follow(settings.options().follows);
		}
		asked.set(run.id, ask);
		const work: Active = {
			run,
			early: [],
			at,
			// Without words it is about the marks, and only about them.
			handles: at !== undefined || (!ask.text.trim() && along.length > 0),
			news: [],
			places: at === undefined ? "all" : along.flatMap(({ places }) => places),
			widened: [],
			leaves: new Set(),
			answers: new Map(),
			over: false,
			began: 0,
			calls: new Map(),
			misses: new Map(),
			kept: 0,
			doing: null,
		};
		active.set(run.id, work);
		hold();
		tell();
		schedule.add({
			id: run.id,
			blocks:
				work.places === "all"
					? "all"
					: [...new Set(work.places.map(({ block }) => block))],
			where: run.where,
			run: (signal) =>
				carryOut(work, ask, signal).catch((error) => {
					console.error("[yueagent]", error);
					finish(work, { failure: "other" });
				}),
		});
	}

	/** Who waits says for whom: the number of the mark it is at. */
	schedule.subscribe(() => {
		for (const state of schedule.states()) {
			const work = active.get(state.id);
			if (state.state !== "waiting" || !work) continue;
			const before = active.get(state.after ?? "")?.run;
			const after = before?.where === "card" ? before.marks[0]?.no : undefined;
			if (work.run.after === after) continue;
			work.run.after = after;
			tell(work.run.id);
		}
	});

	/** What was asked for, also after the page was closed meanwhile. */
	const askOf = (run: Run): Ask =>
		asked.get(run.id) ?? {
			text: run.ask,
			prompt: promptOf(talk.commands(run.where), run.ask),
			marks: run.marks.map((mark) => mark.id),
			persists: run.persists,
		};

	const at = (mark: string) =>
		runs.filter(
			({ where, marks: [first] }) => where === "card" && first?.id === mark,
		);
	const workAt = (mark: string) =>
		[...active.values()].find((work) => work.at === mark);

	/** The one of the open conversation that is at work. */
	const running = () =>
		[...active.values()].find(
			({ run }) => run.chat === chat && run.where === "side",
		);

	function stop(id = running()?.run.id) {
		const work = id ? active.get(id) : undefined;
		if (!work) return;
		schedule.stop(work.run.id);
		// One that had not begun is told of by nobody.
		finish(work, stopped);
	}

	const stopAll = () => {
		for (const { run } of [...active.values()]) stop(run.id);
	};

	/* ------------------------------ connections ----------------------------- */

	const talking = () => connections.filter(({ use }) => !use);
	const thinkers = () => connections.filter(({ use }) => use !== "pictures");
	const painting = () =>
		connections.find(({ use }) => use === "pictures") ?? null;
	const current = () =>
		talking().find(({ id }) => id === using) ?? talking()[0] ?? null;

	/** What is asked beside any run. */
	async function spendBeside(by: Connection, purpose: Purpose, usage: Usage) {
		const price = await priceOf(by);
		spent.add({
			connection: by,
			purpose,
			usage: price ? { ...usage, cost: costOf(usage, price) } : usage,
		});
	}

	const minding = createMind({
		settings,
		engine: options.engine,
		// One that is gone, or on another device: then as in the conversation.
		connection: () =>
			thinkers().find(({ id }) => id === settings.options().mind) ?? current(),
		doc,
		today,
		chats() {
			const busy = new Set([...active.values()].map(({ run }) => run.chat));
			const all = new Map<string, { at: number; text: string }[]>();
			for (const run of runs) {
				if (busy.has(run.chat)) continue;
				const said = all.get(run.chat) ?? [];
				all.set(run.chat, said);
				for (const text of saidBy(run))
					if (text) said.push({ at: run.at, text });
			}
			return [...all].map(([chat, said]) => ({ chat, said }));
		},
		tell: () => tell(),
		spend: (connection, usage) => void spendBeside(connection, "memory", usage),
	});
	const predicting = createPredict({
		editor,
		doc,
		device,
		engine: options.engine,
		connections: thinkers,
		current,
		today,
		spend: (connection, usage) =>
			void spendBeside(connection, "predict", usage),
		tell: () => tell(),
		another: options.onAnother,
	});

	const remember = () => device?.set(CHOICE, { id: using, thinking });
	function take(found: Connection[]) {
		if (ended) return;
		connections = found;
		const ask = pending;
		if (ask && current()) {
			pending = null;
			begin(ask);
		} else tell();
	}
	/** What is still read: the connections, and what was said before. */
	const reading: Promise<void>[] = [];
	const read = () => {
		const found = keys.read();
		if (Array.isArray(found)) take(found);
		else
			reading.push(
				found.then(take, () => {
					// As if there were none: a key can be given.
				}),
			);
	};

	/** How often they were changed here. */
	let writes = 0;
	const keepAll = (all: Connection[]) => {
		writes++;
		store(() => keys.write(all));
	};
	/** Changed in another tab or by an import; what is done here meanwhile stays. */
	const readAgain = async () => {
		let before: number;
		let found: Connection[];
		do {
			before = writes;
			found = await keys.read();
		} while (before !== writes);
		take(found);
	};

	/* ---------------------------------- it --------------------------------- */

	const logOf = (id: string) =>
		runs
			.filter((run) => run.chat === id && isOver(run))
			.reduce<Log>((log, run) => append(log, entryOf(run)), []);
	/** Another tab, another device or an import. The open conversation stays open. */
	function hear(changes: RunChange[]) {
		if (ended) return;
		const touched = new Set<string>();
		for (const { id, run } of changes) {
			if (active.has(id)) continue;
			const at = runs.findIndex((each) => each.id === id);
			if (at >= 0) touched.add(runs[at].chat);
			if (run) touched.add(run.chat);
			const next = run
				? [isOver(run) ? run : { ...run, state: "stopped" as const }]
				: [];
			if (at >= 0) runs.splice(at, 1, ...next);
			else runs.push(...next);
		}
		if (!touched.size) return;
		runs.sort((a, b) => a.at - b.at);
		for (const id of touched) {
			const log = logOf(id);
			if (log.length) logs.set(id, log);
			else logs.delete(id);
		}
		tell();
	}

	function takeRuns(found: Run[]) {
		if (ended) return;
		const here = new Set(runs.map(({ id }) => id));
		for (const run of found) {
			if (here.has(run.id)) continue;
			// The page was closed in the middle of it.
			runs.push(isOver(run) ? run : { ...run, state: "stopped" });
		}
		runs.sort((a, b) => a.at - b.at);
		logs = new Map();
		for (const run of runs)
			if (isOver(run))
				logs.set(run.chat, append(logs.get(run.chat) ?? [], entryOf(run)));
		const last = runs[runs.length - 1];
		if (last && !runs.some((run) => run.chat === chat)) chat = last.chat;
		tell();
		minding.catchUp();
	}

	const talk: Talk = {
		runs() {
			line ??= lineOf(chat);
			return line;
		},
		subscribe(listener) {
			listeners.add(listener);
			return () => {
				listeners.delete(listener);
			};
		},
		send(ask) {
			const text = ask.text.trim();
			if (!text && !ask.marks?.length && ask.at === undefined) return;
			if (!current()) {
				pending = ask;
				return tell();
			}
			const work = ask.at === undefined ? running() : workAt(ask.at);
			// To work through marks is something of its own, and comes after that; what
			// is said instead of something else ends it.
			if (!work || ask.instead || (!text && ask.at === undefined))
				return begin(ask);
			if (!text) return;
			// The marks it was given stay the only ones: this is about the same work.
			const said = ask.prompt ?? (text || t("model.handled"));
			work.run.steps.push({
				kind: "added",
				text: text || t("model.handled"),
			});
			if (work.working) work.working.add(said);
			else work.early.push(said);
			tell(work.run.id);
		},
		stop,
		again(id) {
			const run = runs.find((each) => each.id === id);
			const [first] = run?.marks ?? [];
			const beside = run?.where === "card" ? first?.id : undefined;
			if (!run || (beside === undefined ? running() : workAt(beside))) return;
			begin({ ...askOf(run), at: beside, instead: id });
		},
		another(id) {
			const run = runs.find((each) => each.id === id);
			const [first] = run?.marks ?? [];
			const beside = run?.where === "card" ? first?.id : undefined;
			if (!run || (beside === undefined ? running() : workAt(beside))) return;
			if (beside === undefined) return begin({ ...askOf(run), instead: id });
			// What it answered before is in what it is told of the conversation.
			begin({
				text: t("chat.another"),
				prompt: t("model.another"),
				at: beside,
				mentions: asked.get(id)?.mentions,
			});
		},
		goOn(id) {
			const run = runs.find((each) => each.id === id);
			const [first] = run?.marks ?? [];
			const beside = run?.where === "card" ? first?.id : undefined;
			if (!run || (beside === undefined ? running() : workAt(beside))) return;
			begin({
				text: t("chat.goOn"),
				prompt: t("model.goOn"),
				at: beside,
				marks: run.marks.map((mark) => mark.id),
				mentions: asked.get(id)?.mentions,
				persists: run.persists,
			});
		},
		version(id) {
			const all = siblingsOf(runsOf(chat), id);
			return { at: Math.max(0, all.indexOf(id)), of: Math.max(1, all.length) };
		},
		turn(id, by) {
			const own = runsOf(chat);
			const all = siblingsOf(own, id);
			const next = own.find((run) => run.id === all[all.indexOf(id) + by]);
			// What is at work is of the version that is open.
			if (!next || running()) return;
			choose(next);
			setAside();
			tell();
		},
		fork(id) {
			const all = lineOf(chat).filter(isSide);
			const end = all.findIndex((run) => run.id === id);
			if (end < 0) return;
			stopAll();
			minding.over(chat);
			const from = chat;
			const next = newId();
			let parent: string | null = null;
			const names = new Map<string, string>();
			for (const run of all.slice(0, end + 1)) {
				const copy: Run = {
					...structuredClone(run),
					id: newId(),
					chat: next,
					parent,
					// They are decided on where they were proposed.
					changes: [],
				};
				names.set(run.id, copy.id);
				parent = copy.id;
				runs.push(copy);
				if (!ended) store(() => options.runs?.put(doc, copy));
			}
			runs.sort((a, b) => a.at - b.at);
			logs.set(
				next,
				(logs.get(from) ?? []).reduce<Log>((log, entry) => {
					const own = names.get(entry.id);
					return own ? append(log, { ...entry, id: own }) : log;
				}, []),
			);
			const start = begun.get(from);
			if (start) begun.set(next, start);
			const words = found.get(from);
			if (words) found.set(next, [...words]);
			// What was learned from them was learned.
			const learned = settings.get("learned", from);
			if (learned) void settings.set("learned", next, learned);
			chat = next;
			tell();
		},
		doing: (id) => active.get(id)?.doing ?? null,
		answer(id, step, text) {
			const work = active.get(id);
			const waiting = work?.answers.get(step);
			const found = work?.run.steps.find(
				(each) => each.kind === "asked" && each.id === step,
			);
			if (!work || !waiting || found?.kind !== "asked") return;
			found.answer = text;
			work.answers.delete(step);
			waiting.resolve(text);
			tell(id);
		},

		// What waits to be decided on is not to be done once more; "@" has it.
		marks: () =>
			marks
				.all()
				.filter(
					(mark) =>
						isThere(mark) &&
						!proposals.waitsFor(mark.id).length &&
						!workAt(mark.id),
				)
				.map(refOf),
		at,
		worksOn: (mark) =>
			[...active.values()].find(
				({ run, handles }) =>
					handles &&
					run.marks.some(({ id }) => id === mark) &&
					// Of several, one after the other is done.
					(run.where === "card" || !proposals.waitsFor(mark).length),
			)?.run ?? null,
		waitsFor: (mark) => proposals.waitsFor(mark),
		tally: (run) => proposals.tally(run.id),
		show(run) {
			const block = proposals.firstOf(run.id) ?? run.changes[0]?.block;
			if (!block) return;
			options.onGo?.();
			editor.review.setOpen(true);
			// One that is only proposed is not in the document to scroll to.
			if (!editor.review.goTo(block, true))
				editor.scrollToBlock(block, "center");
		},
		showMark(id) {
			const mark = marks.all().find((each) => each.id === id);
			const at = mark?.parts.find((part) => !part.lost) ?? mark?.parts[0];
			if (!at) return false;
			options.onGo?.();
			editor.scrollToBlock(at.block, "center");
			marks.open(id);
			return true;
		},
		insert(markdown) {
			const places = editor.getRange()?.places;
			proposals.insert(
				newId(),
				shortModel(current()?.model ?? ""),
				markdown,
				places?.[places.length - 1]?.block ?? null,
			);
			tell();
		},

		connections: talking,
		connection: current,
		painter: painting,
		doc,
		settings,
		uses: tried.list,
		clearUses: tried.clear,
		...(options.toolUse && { outsideUses: options.toolUse }),
		mind: minding.mind,
		predict: predicting.predict,
		minds: thinkers,
		async outside(address) {
			return (await import("./mcp")).listTools(address);
		},
		use(id) {
			using = id;
			remember();
			tell();
		},
		forget(id) {
			connections = connections.filter((each) => each.id !== id);
			keepAll(connections);
			tell();
		},
		models: (draft) => listModels(draft),
		async connect(draft) {
			if (draft.use !== "pictures") {
				let result: Awaited<ReturnType<Engine["probe"]>>;
				try {
					result = await (await options.engine()).probe(draft);
				} catch {
					return "offline";
				}
				if (result) return result.failure;
				if (ended) return null;
				if (!draft.use) {
					using = draft.id;
					remember();
				}
			}
			if (draft.use === "memory") void settings.setOptions({ mind: draft.id });
			if (draft.use === "predict") predicting.predict.set({ model: draft.id });
			const rest = connections.some(({ id }) => id === draft.id)
				? connections.map((each) => (each.id === draft.id ? draft : each))
				: [...connections, draft];
			keepAll(rest);
			take(rest);
			return null;
		},
		thinking: () => thinking,
		setThinking(next) {
			thinking = next;
			remember();
			tell();
		},

		chat: () => chat,
		chats: (words = "") => chatsOf(runs, words),
		canRemove: !options.runs || Boolean(options.runs.remove),
		removeChat(id) {
			for (const { run } of [...active.values()])
				if (run.chat === id) stop(run.id);
			const gone = runs.filter((run) => run.chat === id);
			const log = logs.get(id);
			const drop = new Set(gone);
			runs.splice(0, runs.length, ...runs.filter((run) => !drop.has(run)));
			logs.delete(id);
			// Nothing is learned from it any more.
			if (chat === id) chat = newId();
			if (gone.length)
				store(() =>
					options.runs?.remove?.(
						doc,
						[...drop].map((run) => run.id),
					),
				);
			tell();
			return () => {
				if (ended || !gone.length) return;
				runs.push(...gone.splice(0));
				runs.sort((a, b) => a.at - b.at);
				if (log) logs.set(id, log);
				for (const run of drop) store(() => options.runs?.put(doc, run));
				tell();
			};
		},
		newChat() {
			stopAll();
			minding.over(chat);
			chat = newId();
			tell();
		},
		openChat(id) {
			if (id === chat) return;
			stopAll();
			minding.over(chat);
			chat = id;
			tell();
		},
		skills: () => skillsWith(settings, brought()),
		commands(where) {
			const known = [...builtIn(t), ...(options.commands ?? [])];
			/** What does something at once keeps its name. */
			const fixed = new Set(
				known.flatMap(({ name, prompt }) => (prompt ? [] : name)),
			);
			const skills = skillsWith(settings, brought())
				.filter(({ name }) => !fixed.has(name))
				.map(
					({ name, description, brought }): Command => ({
						name,
						hint: brought ? editor.t(brought.title) : description,
						prompt: `Use the skill \`${name}\` for this: load it with use_skill first, then do as it says.`,
					}),
				);
			// Else the one that the user brought counts.
			const own = new Set(skills.map(({ name }) => name));
			const all = [...known.filter(({ name }) => !own.has(name)), ...skills];
			return all.filter((command) => !command.in || command.in === where);
		},
		mentions() {
			const sections = editor.getBlocks().filter(isHeading);
			const list: Mention[] = [
				{ id: "all", label: t("level.document"), kind: "all", places: "all" },
				...sections.map(
					(block): Mention => ({
						id: block.id,
						label: (block.content ?? []).map(({ text }) => text).join(""),
						kind: "section",
						places: [{ kind: "block", block: block.id }],
					}),
				),
				...marks
					.all()
					.filter(isThere)
					.map(
						(mark): Mention => ({
							id: mark.id,
							label: String(mark.no),
							kind: "mark",
							places: foundPlaces(mark),
						}),
					),
			];
			return list.filter(({ label }) => label.trim());
		},
	};

	const unlisten = settings.subscribe(() => {
		if (!settings.options().follows) proposals.follow(false);
		tell();
	});
	read();
	const deaf = [
		keys.subscribe?.(() => store(readAgain)),
		options.runs?.subscribe?.(doc, hear),
	];
	const stored = options.runs?.load(doc);
	if (Array.isArray(stored)) takeRuns(stored);
	else if (stored)
		reading.push(
			stored.then(takeRuns, (error) => console.error("[yueagent]", error)),
		);
	let isRead = !reading.length;
	const whenRead = Promise.all(reading).then(() => {
		isRead = true;
	});

	return {
		talk,
		/** Before that nobody can say whether there is a model to talk to. */
		isRead: () => isRead,
		whenRead,
		/** Marks came, went or say something else. */
		changed() {
			// Nobody wants to know any more.
			const there = new Set(marks.all().map(({ id }) => id));
			for (const { run, at } of [...active.values()])
				if (at !== undefined && !there.has(at)) stop(run.id);
			tell();
		},
		end() {
			stopAll();
			ended = true;
			cancelAnimationFrame(frame);
			listeners.clear();
			unlisten();
			for (const stop of deaf) stop?.();
			minding.end();
			predicting.end();
			spent.end();
			tried.end();
			settings.end();
			proposals.end();
		},
	};
}

const stopped = { failure: "stopped" } as const;
/** What a document that is only read has no use for. */
const WRITES = new Set([
	"edit_note",
	"replace_words",
	"update_blocks",
	"format_blocks",
	"append_to_note",
	"replace_note",
	"add_file",
	"crop_picture",
	"add_sticker",
	"make_picture",
	"add_todos",
	"update_todos",
	"delete_todos",
	"offer_versions",
	"save_version",
	"restore_version",
	PARTS,
	"list_changes",
	"withdraw_changes",
]);

/** After these the note is another one, and is to be read again. */
const CHANGES = new Set([
	"edit_note",
	"replace_words",
	"update_blocks",
	"format_blocks",
	"append_to_note",
	"replace_note",
	"add_file",
	"crop_picture",
	"add_sticker",
	"make_picture",
	"add_todos",
	"update_todos",
	"delete_todos",
]);
const SEES = new Set(["read_note"]);
/** What somebody has who only looks at it. */
const LOOKS = new Set([
	"read_note",
	"search_note",
	"count_note",
	"get_outline",
	"list_todos",
	"list_marks",
]);

const isHeading = (block: DocBlock) => block.type === "heading";
const isThere = (mark: Mark) => mark.parts.some((part) => !part.lost);

const refOf = (mark: Mark): MarkRef => ({
	id: mark.id,
	no: mark.no,
	quote: short(mark.parts.map(({ quote }) => quote).join(" … "), 80),
	...(mark.note ? { note: mark.note } : null),
});

type Text = (key: string) => string;

function builtIn(t: Text): Command[] {
	const say = (key: string, more?: Partial<Command>): Command => ({
		name: t(`command.${key}.name`),
		also: [key],
		hint: t(`command.${key}.hint`),
		prompt: t(`command.${key}.prompt`),
		...more,
	});
	const act = (key: string, more: Partial<Command>): Command => ({
		name: t(`command.${key}.name`),
		also: [key],
		hint: t(`command.${key}.hint`),
		in: "side",
		...more,
	});
	return [
		say("shorter"),
		say("polish"),
		say("proofread"),
		say("tone"),
		say("translate"),
		say("continue"),
		say("versions", { in: "card" }),
		say("explain", { in: "card" }),
		say("check", { in: "side" }),
		say("summary", { in: "side" }),
		say("persist", { in: "side", persists: true }),
		act("handle", {
			run: (talk) =>
				talk.send({ text: "", marks: talk.marks().map(({ id }) => id) }),
		}),
		act("thinking", { opens: "model" }),
		act("model", { opens: "model" }),
		act("new", { run: (talk) => talk.newChat() }),
		act("history", { opens: "history" }),
		act("settings", { opens: "settings" }),
		act("stop", { run: (talk) => talk.stop() }),
	];
}
