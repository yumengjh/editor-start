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

/** "/shorter, but keep the date" as the model is told it. */
export function promptOf(
	commands: readonly Command[],
	text: string,
): string | undefined {
	const [, name, more] = /^[/／](\S+)\s*([\s\S]*)$/.exec(text) ?? [];
	if (!name) return undefined;
	const command = commands.find(
		(each) =>
			each.prompt &&
			[each.name, ...(each.also ?? [])].some((one) => fold(one) === fold(name)),
	);
	if (!command?.prompt) return undefined;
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
