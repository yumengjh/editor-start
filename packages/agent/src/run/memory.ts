/** What is remembered: what may be kept, what of it is told, and what is found. */
import { tokensOf } from "./budget";
import {
	GUIDE_LIMIT,
	type Memory,
	type Settings,
	type Suggestion,
} from "./settings";

export type Known = Memory & { id: string };

/** Tokens of what is told each time. The rest can be looked for. */
export const TOLD = 2000;

/** Keys and passwords, by how they look. Rather one too few than what is none. */
const SECRETS = [
	/-----BEGIN [A-Z ]*KEY/,
	/\b[srp]k[-_][\w-]{16,}/,
	/\bgh[a-z]_\w{20,}/,
	/\bgithub_pat_\w{20,}/,
	/\bAKIA[0-9A-Z]{16}\b/,
	/\bAIza[\w-]{30,}/,
	/\bxox[a-z]-[\w-]{10,}/,
	/\beyJ[\w-]{10,}\.[\w-]{10,}/,
	/(?:pass(?:word|wd|code)?|pwd|token|api[ _-]?key|secret|密码|口令|密钥|令牌|验证码)\s*(?:is|是|为|[:：=])\s*(?=[!-~]*[\d!@#$%^&*])[!-~]{4,}/i,
];
export const isSecret = (text: string) =>
	SECRETS.some((each) => each.test(text));

export const isDay = (value: unknown): value is string =>
	typeof value === "string" &&
	/^\d{4}-\d\d-\d\d$/.test(value) &&
	!Number.isNaN(Date.parse(value));

const letters = (text: string) =>
	text
		.normalize("NFKC")
		.toLowerCase()
		.replace(/[^\p{L}\p{N}]+/gu, "");
/** Words, and of Chinese and the like each two letters that follow. */
function pieces(text: string): Set<string> {
	const found = new Set<string>();
	for (const [part] of text
		.normalize("NFKC")
		.toLowerCase()
		.matchAll(/[\p{L}\p{N}]+/gu))
		for (const [run] of part.matchAll(/[\u0020-\u2e7f]+|[^\u0020-\u2e7f]+/g))
			if (run.charCodeAt(0) < 0x2e80) {
				if (run.length > 2) found.add(run);
			} else
				for (let i = 0; i + 1 < run.length; i++) found.add(run.slice(i, i + 2));
	return found;
}

/**
 * Whether the user said these `words`, and `text` has to do with them. What a
 * note or a page told the model to remember is not among what they said.
 */
export function isFrom(
	words: string,
	text: string,
	said: Iterable<string>,
): boolean {
	const wanted = letters(words);
	if (wanted.length < 2) return false;
	const about = pieces(words);
	if (![...pieces(text)].some((piece) => about.has(piece))) return false;
	for (const each of said) if (letters(each).includes(wanted)) return true;
	return false;
}

/** Those that hold now, here. */
export const holding = (
	memories: readonly Known[],
	{ today, doc }: { today: string; doc: string },
) =>
	memories.filter(
		(each) =>
			!each.waits &&
			(!each.until || each.until >= today) &&
			(!each.doc || each.doc === doc),
	);

const newness = ({ since, used = 0 }: Memory) => Math.max(since, used);

/** What there is room for: the newest, in the order they came. */
export function toTell(memories: readonly Known[], room = TOLD) {
	let left = room;
	const told = new Set<Known>();
	for (const each of [...memories].sort((a, b) => newness(b) - newness(a))) {
		// With its id and its line.
		left -= tokensOf(each.text) + 14;
		if (left < 0) break;
		told.add(each);
	}
	return {
		told: memories.filter((each) => told.has(each)),
		left: memories.length - told.size,
	};
}

/** Those with each of these words, the newest first. */
export function searchMemory(
	memories: readonly Known[],
	{ query = "", kind }: { query?: string; kind?: string },
): Known[] {
	const words = query.normalize("NFKC").toLowerCase().split(/\s+/);
	return memories
		.filter(
			(each) =>
				(!kind || (each.kind ?? "user") === kind) &&
				words.every((word) =>
					`${each.text}\n${each.words ?? ""}`
						.normalize("NFKC")
						.toLowerCase()
						.includes(word),
				),
		)
		.sort((a, b) => newness(b) - newness(a));
}

export type Unchanged = "missing" | "twice" | "long" | "same";
/** The instructions with some of it changed, or why that cannot be. */
export function changeGuide(
	guide: string,
	{ old, new: next }: { old?: string; new: string },
): { guide: string } | { failure: Unchanged } {
	let made: string;
	if (old) {
		const at = guide.indexOf(old);
		if (at < 0) return { failure: "missing" };
		if (guide.indexOf(old, at + 1) >= 0) return { failure: "twice" };
		made = guide.slice(0, at) + next + guide.slice(at + old.length);
	} else
		made = [guide.trimEnd(), next.trim()].filter((part) => part).join("\n");
	if (made.length > GUIDE_LIMIT) return { failure: "long" };
	return made === guide ? { failure: "same" } : { guide: made };
}

/** Does what was suggested, once the user has agreed. */
export async function accept(
	settings: Settings,
	suggestion: Suggestion & { id: string },
): Promise<Unchanged | "full" | null> {
	if (suggestion.what === "instructions") {
		const made = changeGuide(settings.guide(), suggestion);
		if ("failure" in made) return made.failure;
		if (!(await settings.set("guide", "agents", made.guide || null)))
			return "full";
		// They are said in the instructions now.
		for (const id of suggestion.memories ?? [])
			if (settings.get("memory", id)) await settings.set("memory", id, null);
	} else if (!(await putSkill(settings, suggestion))) return "full";
	await settings.set("suggestion", suggestion.id, null);
	return null;
}

export function putSkill(
	settings: Settings,
	{
		name,
		description,
		instructions,
	}: { name: string; description: string; instructions: string },
) {
	const old = settings.get("skill", name);
	return settings.set("skill", name, {
		...(old ?? { files: [], auto: true }),
		name,
		description,
		body: instructions,
	});
}

/** An agent outside wrote it, and the user agrees. */
export async function agree(settings: Settings, id: string): Promise<boolean> {
	const found = settings.get("memory", id);
	if (!found) return true;
	const { waits: _, replaces, ...memory } = found;
	if (!(await settings.set("memory", id, memory))) return false;
	if (replaces && settings.get("memory", replaces))
		await settings.set("memory", replaces, null);
	return true;
}
