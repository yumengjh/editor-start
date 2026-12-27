import type { Chat, Run } from "./types";

const TITLE = 60;
/** Letters around what was found. */
const AROUND = 24;

const flat = (text: string) => text.replace(/\s+/g, " ").trim();
const short = (text: string, most: number) =>
	text.length > most ? `${text.slice(0, most)}…` : text;

/** What people and the model said to each other, not what it thought or did. */
function spoken({ ask, steps }: Run): string[] {
	return [
		ask,
		...steps.flatMap((step) =>
			step.kind === "said" || step.kind === "added"
				? step.text
				: step.kind === "asked"
					? [step.text, step.answer ?? ""]
					: [],
		),
	].map(flat);
}

/** The piece of a text where a word is. */
function around(text: string, word: string): string {
	const at = text.toLowerCase().indexOf(word);
	// Nothing is left out that is as short as the dots.
	const from = at > AROUND + 4 ? at - AROUND : 0;
	const to = at + word.length + AROUND;
	return `${from ? "…" : ""}${text.slice(from, to)}${to < text.length ? "…" : ""}`;
}

/** The conversations, the newest first; with words only those that have all of them. */
export function chatsOf(runs: readonly Run[], words = ""): Chat[] {
	const byChat = new Map<string, Run[]>();
	for (const run of runs) {
		const all = byChat.get(run.chat);
		if (all) all.push(run);
		else byChat.set(run.chat, [run]);
	}
	const wanted = flat(words).toLowerCase().split(" ").filter(Boolean);
	const chats: Chat[] = [];
	for (const [id, own] of byChat) {
		const [first] = own;
		const whole = flat(first.ask || first.marks[0]?.quote || "");
		const chat: Chat = {
			id,
			title: short(whole, TITLE),
			at: Math.max(...own.map(({ at }) => at)),
		};
		if (wanted.length) {
			const said = [whole, ...own.flatMap(spoken)];
			const has = (word: string) =>
				said.find((text) => text.toLowerCase().includes(word));
			if (!wanted.every(has)) continue;
			const other = wanted.find(
				(word) => !chat.title.toLowerCase().includes(word),
			);
			if (other) chat.found = around(has(other) ?? "", other);
		}
		chats.push(chat);
	}
	return chats.sort((a, b) => b.at - a.at);
}
