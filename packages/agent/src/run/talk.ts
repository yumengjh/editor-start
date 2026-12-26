import { blockIdOf } from "@yumg/yueditor/review";
import type { AgentEditor } from "../editor";
import { partsOf } from "../places";
import { foundPlaces } from "../state";
import { textOf } from "../text";
import type { DocBlock, Mark, Place } from "../types";
import { listModels } from "./connect";
import {
	askMessage,
	changedSince,
	documentMessage,
	systemPrompt,
} from "./context";
import type { Failure } from "./fetch";
import { seesPictures } from "./files";
import type {
	Event,
	Job,
	Proposal,
	Said,
	Tool,
	Versions,
	Working,
} from "./host";
import { append, type Entry, type Log, toMessages } from "./log";
import { Proposals } from "./proposals";
import { createSchedule } from "./schedule";
import { placesIn } from "./shown";
import { makeTools } from "./tools";
import type {
	Command,
	Connection,
	KeyStore,
	MarkRef,
	Mention,
	Run,
	Step,
	Talk,
	Thinking,
} from "./types";

/** Where conversations are kept. Without one they are only in memory. */
export interface RunStore {
	load(doc: string): Run[] | Promise<Run[]>;
	/** Once for each, when it is over: it does not change any more. */
	put(doc: string, run: Run): void | Promise<void>;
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
	commands?: Command[];
	tools?(editor: AgentEditor): Tool[];
	engine(): Promise<Engine>;
	/** Before it goes to a place in the text. */
	onGo?(): void;
	/** What was asked for at a mark is there to be seen. */
	onShown?(mark: string): void;
}

type Ask = Parameters<Talk["send"]>[0];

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

function chosen(): { id?: string; thinking?: Thinking } {
	try {
		const found = JSON.parse(localStorage.getItem(CHOICE) ?? "{}");
		return found && typeof found === "object" ? found : {};
	} catch {
		return {};
	}
}

export type TalkHost = ReturnType<typeof createTalk>;

/** The conversation about one document: what was said, what runs, what came of it. */
export function createTalk(options: TalkOptions) {
	const { editor, doc, marks, keys } = options;
	const t = (key: string, vars?: Record<string, string | number>) =>
		editor.t(`agent.${key}`, vars);
	const listeners = new Set<(run?: string) => void>();
	const schedule = createSchedule();
	const active = new Map<string, Active>();
	const asked = new Map<string, Ask>();
	/** Whether a mark was settled by changes that were accepted, and how it comes back. */
	const settled = new Map<string, () => void>();
	/** What was decided and the model was not told of. */
	const untold = { accepted: new Set<string>(), rejected: new Set<string>() };

	const runs: Run[] = [];
	/** In the order they were done, so that what a model has read stays as it was. */
	let logs = new Map<string, Log>();
	let chat = newId();
	/** The document as a conversation began with it. */
	const begun = new Map<string, DocBlock[]>();
	let connections: Connection[] = [];
	let { id: using, thinking = "some" } = chosen();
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

	/* --------------------------------- runs -------------------------------- */

	const labelOf = ({ key, vars }: Said) => t(`step.${key}`, vars);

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
			case "thinks": {
				const step = open("thought");
				if (step?.kind === "thought") {
					step.text += event.delta;
					step.ms = Date.now() - work.began;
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
				steps.push({
					kind: "did",
					id: event.id,
					tool: event.tool,
					label: labelOf(event.said),
					detail: event.said.detail,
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
				break;
			}
			case "used":
				run.usage = {
					read: (run.usage?.read ?? 0) + event.read,
					wrote: (run.usage?.wrote ?? 0) + event.wrote,
				};
				break;
			case "heard":
				return;
		}
		tell(run.id);
	}

	/** All that is left open is closed, and nothing more comes. */
	function finish(
		work: Active,
		result: { failure: Failure; detail?: string } | null,
	) {
		if (work.over) return;
		work.over = true;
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
			else if (step.kind === "did" && step.state === "doing")
				step.state = "failed";
		}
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
		if (!result && !ended && work.leaves.size) marks.remove([...work.leaves]);
	}

	const keep = (run: Run) => {
		logs.set(run.chat, append(logs.get(run.chat) ?? [], entryOf(run)));
		if (!ended) void options.runs?.put(doc, run);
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

	async function carryOut(work: Active, ask: Ask, signal: AbortSignal) {
		const { run, at, handles } = work;
		const connection = current();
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
		const messages = toMessages(logs.get(run.chat) ?? []);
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
		untold.accepted.clear();
		untold.rejected.clear();
		messages[0] = {
			...messages[0],
			content: `${documentMessage(first, { focus })}\n\n${messages[0].content}`,
		};

		const tools = makeTools({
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
					connection.model,
					next,
					{ ...about, marks: all },
					at !== undefined,
				);
				hold();
			},
			ask: (text, choices, many) =>
				question(work, { text, options: choices, ...(many && { many }) }),
			versions: versionsOf(editor),
			sees: seesPictures(connection),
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
		})
			.filter(({ name }) => !readOnly || !WRITES.has(name))
			.map((tool) => told(work, tool));

		let engine: Engine;
		try {
			engine = await options.engine();
		} catch {
			return finish(work, { failure: "offline" });
		}
		if (work.over) return;
		const working = engine.work({
			connection,
			thinking,
			system: systemPrompt({
				language: editor.locale,
				readOnly,
				today: today(),
			}),
			messages,
			tools: [...tools, ...(options.tools?.(editor) ?? [])],
			signal,
			onEvent: (event) => onEvent(work, event),
		});
		work.working = working;
		for (const text of work.early) working.add(text);
		finish(work, await working.done);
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
			if (!work.news.length) return result;
			const news = work.news.splice(0).join("\n");
			return { ...result, text: `${result.text}\n\n[${news}]` };
		},
	});

	function begin(ask: Ask) {
		const { at } = ask;
		const along = marksOf(at === undefined ? ask.marks : [at]);
		if (at !== undefined && !along.length) return;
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
		};
		runs.push(run);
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

	const current = () =>
		connections.find(({ id }) => id === using) ?? connections[0] ?? null;

	const remember = () => {
		try {
			localStorage.setItem(CHOICE, JSON.stringify({ id: using, thinking }));
		} catch {
			// Then it is asked again next time.
		}
	};
	function take(found: Connection[]) {
		connections = found;
		const ask = pending;
		if (ask && current()) {
			pending = null;
			begin(ask);
		} else tell();
	}
	const read = () => {
		const found = keys.read();
		if (Array.isArray(found)) take(found);
		else
			void found.then(take, () => {
				// As if there were none: a key can be given.
			});
	};

	/* ---------------------------------- it --------------------------------- */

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
	}

	const talk: Talk = {
		runs: () => runs.filter((run) => run.chat === chat),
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
			// To work through marks is something of its own, and comes after that.
			if (!work || (!text && ask.at === undefined)) return begin(ask);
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
			begin(
				asked.get(id) ?? {
					text: run.ask,
					at: beside,
					marks: run.marks.map((mark) => mark.id),
				},
			);
		},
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
				current()?.model ?? "",
				markdown,
				places?.[places.length - 1]?.block ?? null,
			);
			tell();
		},

		connections: () => connections,
		connection: current,
		use(id) {
			using = id;
			remember();
			tell();
		},
		forget(id) {
			connections = connections.filter((each) => each.id !== id);
			void keys.write(connections);
			tell();
		},
		models: (draft) => listModels(draft),
		async connect(draft) {
			let result: Awaited<ReturnType<Engine["probe"]>>;
			try {
				result = await (await options.engine()).probe(draft);
			} catch {
				return "offline";
			}
			if (result) return result.failure;
			if (ended) return null;
			using = draft.id;
			remember();
			const rest = connections.some(({ id }) => id === draft.id)
				? connections.map((each) => (each.id === draft.id ? draft : each))
				: [...connections, draft];
			void keys.write(rest);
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
		chats() {
			const first = new Map<string, Run>();
			const last = new Map<string, number>();
			for (const run of runs) {
				if (!first.has(run.chat)) first.set(run.chat, run);
				last.set(run.chat, run.at);
			}
			return [...first]
				.map(([id, run]) => ({
					id,
					title: short(run.ask || run.marks[0]?.quote || "", 60),
					at: last.get(id) ?? run.at,
				}))
				.sort((a, b) => b.at - a.at);
		},
		newChat() {
			stopAll();
			chat = newId();
			tell();
		},
		openChat(id) {
			if (id === chat) return;
			stopAll();
			chat = id;
			tell();
		},
		commands(where) {
			const all = [...builtIn(t), ...(options.commands ?? [])];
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

	read();
	const stored = options.runs?.load(doc);
	if (Array.isArray(stored)) takeRuns(stored);
	else
		void stored?.then(takeRuns, (error) => console.error("[yueagent]", error));

	return {
		talk,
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
			proposals.end();
		},
	};
}

const stopped = { failure: "stopped" } as const;
/** What a document that is only read has no use for. */
const WRITES = new Set([
	"edit_note",
	"update_blocks",
	"append_to_note",
	"replace_note",
	"add_file",
	"add_todos",
	"update_todos",
	"delete_todos",
	"offer_versions",
	"save_version",
	"restore_version",
	"list_changes",
	"withdraw_changes",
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
		act("handle", {
			run: (talk) =>
				talk.send({ text: "", marks: talk.marks().map(({ id }) => id) }),
		}),
		act("thinking", { opens: "model" }),
		act("model", { opens: "model" }),
		act("new", { run: (talk) => talk.newChat() }),
		act("history", { opens: "history" }),
		act("stop", { run: (talk) => talk.stop() }),
	];
}
