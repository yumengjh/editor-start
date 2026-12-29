/** What is found and said in a conversation, without a page. */
import type { AgentEditor } from "../editor";
import type { Command, MarkRef, Mention, Run, Step, Tally } from "../run/types";

type T = AgentEditor["t"];

/* ---------------------------------- "/" --------------------------------- */

/** What is typed after a "/" at the very beginning; null: that is not what is written there. */
export function slashOf(text: string, caret: number): string | null {
	const typed = text.slice(0, caret);
	return /^[/／][^\s/／]*$/.test(typed) ? typed.slice(1) : null;
}

const fold = (text: string) => text.toLowerCase();

/** Those that begin with it, and after them those that have it in them. */
export function findCommands(
	commands: readonly Command[],
	typed: string,
): Command[] {
	const query = fold(typed);
	const rank = ({ name, also = [] }: Command) => {
		const names = [name, ...also].map(fold);
		if (names.some((each) => each.startsWith(query))) return 0;
		return names.some((each) => each.includes(query)) ? 1 : 2;
	};
	return [0, 1].flatMap((at) =>
		commands.filter((command) => rank(command) === at),
	);
}

const SLASH = /^[/／](\S+)\s*([\s\S]*)$/;

/** The command that a text begins with, if that is one for the model. */
export function commandOf(
	commands: readonly Command[],
	text: string,
): Command | undefined {
	const name = SLASH.exec(text)?.[1];
	return name
		? commands.find(
				(each) =>
					each.prompt &&
					[each.name, ...(each.also ?? [])].some(
						(one) => fold(one) === fold(name),
					),
			)
		: undefined;
}

/** "/shorter, but keep the date" as the model is told it. */
export function promptOf(
	commands: readonly Command[],
	text: string,
): string | undefined {
	const command = commandOf(commands, text);
	if (!command?.prompt) return undefined;
	const more = SLASH.exec(text)?.[2] ?? "";
	return more.trim() ? `${command.prompt}\n${more.trim()}` : command.prompt;
}

/* ---------------------------------- "@" --------------------------------- */

/** Where a "@" before the caret begins, and what follows it. */
export function atOf(
	text: string,
	caret: number,
): { from: number; typed: string } | null {
	const typed = /[@＠]([^\s@＠]{0,24})$/.exec(text.slice(0, caret));
	if (!typed) return null;
	// An address of somebody is not one.
	if (/[a-z0-9._-]/i.test(text[typed.index - 1] ?? "")) return null;
	return { from: typed.index, typed: typed[1] };
}

export const findMentions = (mentions: readonly Mention[], typed: string) =>
	mentions.filter(({ label }) => fold(label).includes(fold(typed)));

/** Those that are still written there. */
export const mentionsIn = (mentions: readonly Mention[], text: string) =>
	mentions.filter(
		(mention, i) =>
			text.includes(`@${mention.label}`) &&
			mentions.findIndex((other) => other.id === mention.id) === i,
	);

/* --------------------------------- lines -------------------------------- */

export type Group =
	| { kind: "side"; id: string; run: Run }
	/** What was done beside the text, one after the other. */
	| { kind: "cards"; id: string; runs: Run[] };

export function groupRuns(runs: readonly Run[]): Group[] {
	const groups: Group[] = [];
	for (const run of runs) {
		const last = groups[groups.length - 1];
		if (run.where === "side") groups.push({ kind: "side", id: run.id, run });
		else if (last?.kind === "cards") last.runs.push(run);
		else groups.push({ kind: "cards", id: `cards ${run.id}`, runs: [run] });
	}
	return groups;
}

export const isOver = (run: Run) =>
	run.state !== "waiting" && run.state !== "running";

/** The last thing said, unless something was still to come after it. */
export function answerOf(run: Run): string {
	for (let i = run.steps.length - 1; i >= 0; i--) {
		const step = run.steps[i];
		if (step.kind === "said") return step.text.trim();
	}
	return "";
}

export type ToolKind =
	| "read"
	| "find"
	| "edit"
	| "web"
	| "mark"
	| "memory"
	| "ask"
	| "check"
	| "paint"
	| "other";

const KINDS: [ToolKind, RegExp][] = [
	["web", /^(search_web|read_page|web_)/],
	["check", /^report_/],
	["mark", /_marks?$/],
	["memory", /memor|^remember|^forget|instructions/],
	["ask", /^ask_/],
	["paint", /^(make|crop)_picture$/],
	["find", /^(search|count)_/],
	["read", /^(read|get|list|look|compare|use_skill)/],
	[
		"edit",
		/^(edit|set|update|format|append|replace|offer|add|name|delete|withdraw|restore|work)_/,
	],
];
/** What sort of thing a tool does; one from outside is none of these. */
export const kindOf = (tool: string): ToolKind =>
	KINDS.find(([, names]) => names.test(tool))?.[0] ?? "other";

export type Work = Extract<Step, { kind: "thought" | "did" }>;
/** To ask something is no work: the question stands there by itself. */
const isWork = (step: Step): step is Work =>
	step.kind === "thought" ||
	(step.kind === "did" &&
		(step.tool !== "ask_user" || step.state === "failed"));

/** So few lines say it themselves. */
const FEW = 3;

/**
 * The steps as they are drawn: each by itself, or as one of a stretch of work
 * that is behind it, by where that begins. One that goes on is not.
 */
export function stretchesOf(run: Run): { from: number; to: number }[] {
	const { steps } = run;
	const found: { from: number; to: number }[] = [];
	let from = 0;
	while (from < steps.length) {
		let to = from;
		while (to < steps.length && isWork(steps[to])) to++;
		// What comes after it says that it is over; else the end does.
		if (to - from > FEW && (to < steps.length || isOver(run)))
			found.push({ from, to });
		from = Math.max(to, from + 1);
	}
	return found;
}

/** "4 steps, 1 did not work, thought for 5 s": what is in such a stretch. */
export function workOf(steps: readonly Step[], t: T): string {
	const work = steps.filter(isWork);
	const did = work.filter((step) => step.kind === "did").length;
	const ms = work.reduce(
		(sum, step) => sum + (step.kind === "thought" ? step.ms : 0),
		0,
	);
	const failed = work.filter(
		(step) => step.kind === "did" && step.state === "failed",
	).length;
	const said: string[] = [];
	const kinds = new Map<ToolKind, number>();
	for (const step of work)
		if (step.kind === "did" && step.state !== "failed") {
			const kind = kindOf(step.tool);
			kinds.set(kind, (kinds.get(kind) ?? 0) + 1);
		}
	// More than three of them say less than how many there are.
	if (kinds.size && kinds.size <= 3 && !kinds.has("other"))
		for (const [kind, count] of kinds)
			said.push(t(`agent.chat.didKind.${kind}`, { count }));
	else if (did) said.push(t("agent.chat.did", { count: did }));
	if (failed) said.push(t("agent.chat.didSome", { count: failed }));
	if (work.length > did)
		said.push(
			t("agent.chat.thought", { count: Math.max(1, Math.round(ms / 1000)) }),
		);
	return said.join(t("agent.chat.dot"));
}

/** How far it is: of the parts of a long note, or of a plan. */
export function tasksOf(run: Run): { done: number; all: number } | null {
	const last = run.steps.filter((step) => step.kind === "parts").pop();
	if (last?.parts.some(({ state }) => state === "doing"))
		return {
			done: last.parts.filter(({ state }) => state === "done").length,
			all: last.parts.length,
		};
	const plan = run.steps.find((step) => step.kind === "plan");
	if (plan?.kind !== "plan") return null;
	const done = plan.tasks.filter(
		({ state }) => state === "done" || state === "dropped",
	);
	return { done: done.length, all: plan.tasks.length };
}

/** 0:08, 1:05, 1:00:09 */
export function clockOf(ms: number): string {
	const all = Math.max(0, Math.round(ms / 1000));
	const two = (count: number) => String(count).padStart(2, "0");
	const [hours, minutes] = [Math.floor(all / 3600), Math.floor(all / 60) % 60];
	return hours
		? `${hours}:${two(minutes)}:${two(all % 60)}`
		: `${minutes}:${two(all % 60)}`;
}

/** What waits for the user. */
export function questionOf(run: Run) {
	if (isOver(run)) return null;
	const asked = run.steps.filter(
		(step): step is Extract<Step, { kind: "asked" }> =>
			step.kind === "asked" && step.answer === undefined,
	);
	return asked[asked.length - 1] ?? null;
}

const proposedIn = (run: Run) =>
	run.changes.reduce((sum, { changes }) => sum + changes.length, 0);

/** "3 changes", and how it stands with them. */
export function decided(run: Run, tally: Tally, t: T): string[] {
	const { left, accepted, rejected, withdrawn } = tally;
	const count = left + accepted + rejected || withdrawn || proposedIn(run);
	const all = t("agent.chat.changed", { count });
	if (left) return [all, t("agent.chat.left", { count: left })];
	if (accepted && rejected)
		return [all, t("agent.chat.both", { yes: accepted, no: rejected })];
	if (accepted) return [all, t("agent.chat.accepted")];
	if (rejected) return [all, t("agent.chat.rejected")];
	return withdrawn ? [all, t("agent.chat.withdrawn")] : [all];
}

/** Of one that was done beside the text: in one line, how far it is. */
export function lineOf(run: Run, tally: Tally, t: T): string {
	if (run.state === "waiting")
		return run.after === undefined
			? t("agent.chat.waits")
			: t("agent.chat.waitsFor", { no: run.after });
	if (run.state === "running") {
		if (questionOf(run)) return t("agent.chat.asks");
		const last = run.steps[run.steps.length - 1];
		if (last?.kind === "did") return last.label;
		if (last?.kind === "said") return t("agent.chat.speaks");
		if (last?.kind === "checked") return t("agent.chat.checks");
		return t("agent.chat.thinks");
	}
	if (run.changes.length)
		return decided(run, tally, t).join(t("agent.chat.comma"));
	if (run.state === "failed") return t("agent.chat.failed");
	if (run.state === "stopped") return t("agent.chat.stopped");
	return t("agent.chat.answered");
}

/** What a run is about, where only a few words fit. */
export const nameOf = (run: Run, t: T): string =>
	run.ask.trim() ||
	run.marks[0]?.note?.trim() ||
	run.marks[0]?.quote ||
	t("agent.chat.handled", { count: run.marks.length });

export const byNumber = (marks: readonly MarkRef[]) =>
	[...marks].sort((a, b) => a.no - b.no);

/** 940, 3.4k, 12k */
export function shortCount(count: number): string {
	if (count < 1000) return String(count);
	const thousands = count / 1000;
	return `${thousands < 10 ? Math.floor(thousands * 10) / 10 : Math.floor(thousands)}k`;
}

/** Today the time, else the day. */
export function whenOf(at: number, locale: string, now = Date.now()): string {
	const date = new Date(at);
	const today = new Date(now);
	const options: Intl.DateTimeFormatOptions =
		date.toDateString() === today.toDateString()
			? { hour: "2-digit", minute: "2-digit" }
			: date.getFullYear() === today.getFullYear()
				? { month: "short", day: "numeric" }
				: { year: "numeric", month: "short", day: "numeric" };
	try {
		return date.toLocaleString(locale, options);
	} catch {
		return date.toLocaleString(undefined, options);
	}
}
