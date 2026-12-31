/**
 * How well the tools go: how often each was used, how often it failed and why,
 * and how many tries it took. For whoever makes them. Nothing of what was said
 * or written is in it, only how an error begins.
 */
import type { EditorStorage } from "@yumg/yueditor/storage";
import type { Settings } from "./settings";
import { createTally, daysBefore, deviceId } from "./tally";

export interface Use {
	calls: number;
	failed: number;
	/** It worked, but not at the first try. */
	again: number;
	/** The most tries that it took until it worked. */
	most: number;
	/** Milliseconds, of all calls. */
	ms: number;
	slowest: number;
	/** How often it failed like this. */
	why: Record<string, number>;
}

/** Of one day, on one device. */
export interface Tried {
	/** Where the user is, "2026-12-29". */
	day: string;
	/** By the name of the tool. */
	tools: Record<string, Use>;
}

/** Of one tool. `by`: the agent outside that used it. */
export interface ToolUse extends Use {
	tool: string;
	by?: string;
}

const KEEPS_DAYS = 90;
export const SHOWS_DAYS = 30;
/** Kinds of errors of one tool; the rare ones go. */
const MOST_WHY = 8;
const LONGEST = 120;

/**
 * Arguments that do not fit say the same in every case but for the line with
 * which one it was: `items.*.near.side: unknown field`. Names of arguments, not
 * what was written in them.
 */
const NOT_FITTING =
	/^Validation failed for tool [^\n]*\n\s*- ([\w.$-]+): ([^\n"`“]+)/;
const NOT_RIGHT = /^(Arguments[\w.[\]]*) ([^\n"`“.:]+)/;

const CLOSES: Record<string, string> = { "`": "`", '"': '"', "“": "”" };
/**
 * How an error begins, as far as every one of its kind says the same: what a
 * document says, or how something is called, stands in quotes, in brackets or
 * after a colon. As `cause` in packages/mcp-rs/src/http.rs.
 */
export function causeOf(text: string): string {
	const [, path, problem] =
		NOT_FITTING.exec(text) ?? NOT_RIGHT.exec(text) ?? [];
	if (path)
		return `${path.replace(/\d+/g, "*")}: ${problem.trim()}`.slice(0, LONGEST);
	let said = "";
	let end = "";
	for (const c of text) {
		if (end) {
			if (c === end) {
				end = "";
				said += "…";
			}
		} else if (CLOSES[c]) end = CLOSES[c];
		else if (".:(\n".includes(c)) break;
		else said += c;
	}
	return said
		.split(/\s+/)
		.filter(Boolean)
		.map((word) => (word.length >= 8 && /\d/.test(word) ? "…" : word))
		.join(" ")
		.slice(0, LONGEST);
}

export function addUse(a: Use | undefined, b: Use): Use {
	if (!a) return b;
	const why = { ...a.why };
	for (const [cause, count] of Object.entries(b.why))
		why[cause] = (why[cause] ?? 0) + count;
	const most = Object.entries(why).sort(([, x], [, y]) => y - x);
	return {
		calls: a.calls + b.calls,
		failed: a.failed + b.failed,
		again: a.again + b.again,
		most: Math.max(a.most, b.most),
		ms: a.ms + b.ms,
		slowest: Math.max(a.slowest, b.slowest),
		why: Object.fromEntries(most.slice(0, MOST_WHY)),
	};
}

const addTools = (a: Tried["tools"], b: Tried["tools"]): Tried["tools"] => {
	const tools = { ...a };
	for (const [tool, use] of Object.entries(b))
		tools[tool] = addUse(tools[tool], use);
	return tools;
};

/** Those that went worst first. */
export const byTrouble = (uses: readonly ToolUse[]): ToolUse[] =>
	[...uses].sort(
		(a, b) =>
			b.failed - a.failed || b.calls - a.calls || (a.tool < b.tool ? -1 : 1),
	);

export function createTried(
	settings: Settings,
	today: () => string,
	store?: EditorStorage["device"],
) {
	const device = deviceId(store);
	const tally = createTally({
		settings,
		kind: "tried",
		sum: (old, more) => ({
			day: more.day,
			tools: addTools(old?.tools ?? {}, more.tools),
		}),
		today,
		days: KEEPS_DAYS,
	});
	return {
		/** One call. `misses`: how often it had failed right before, in this work. */
		add(
			tool: string,
			call: { ms: number; misses: number; wrong?: string },
		): void {
			if (!settings.options().feedback) return;
			const { ms, misses, wrong } = call;
			const failed = wrong !== undefined;
			const day = today();
			const use: Use = {
				calls: 1,
				failed: failed ? 1 : 0,
				again: !failed && misses ? 1 : 0,
				most: failed ? 0 : misses + 1,
				ms,
				slowest: ms,
				why: failed ? { [causeOf(wrong) || "?"]: 1 } : {},
			};
			tally.add(`${day}-${device}`, { day, tools: { [tool]: use } });
		},
		/** Of the last 30 days, on all devices; also what is not kept yet. */
		list(): ToolUse[] {
			const from = daysBefore(today(), SHOWS_DAYS - 1);
			const all = [...settings.tried(), ...tally.pending()]
				.filter(({ day }) => day >= from)
				.reduce((sum, { tools }) => addTools(sum, tools), {} as Tried["tools"]);
			return byTrouble(
				Object.entries(all).map(([tool, use]) => ({ tool, ...use })),
			);
		},
		clear() {
			tally.drop();
			for (const { id } of settings.tried())
				void settings.set("tried", id, null);
		},
		end: tally.end,
	};
}
