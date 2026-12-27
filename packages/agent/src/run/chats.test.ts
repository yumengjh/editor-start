import { expect, test } from "vitest";
import { chatsOf } from "./chats";
import type { Run, Step } from "./types";

const run = (chat: string, at: number, ask: string, ...steps: Step[]): Run => ({
	id: `${chat}${at}`,
	chat,
	at,
	where: "side",
	marks: [],
	ask,
	steps,
	state: "done",
	changes: [],
	model: "m",
});
const said = (text: string): Step => ({ kind: "said", text, done: true });

const runs = [
	run("a", 1, "Make it shorter", said("Three paragraphs are shorter now.")),
	run("b", 2, "菜单怎么写", {
		kind: "thought",
		text: "secret",
		ms: 1,
		done: true,
	}),
	run("a", 3, "And the title?", said("The title can stay,\n\nit is good.")),
];

test("the newest first, by what was said last, with the first words", () => {
	expect(chatsOf(runs)).toEqual([
		{ id: "a", title: "Make it shorter", at: 3 },
		{ id: "b", title: "菜单怎么写", at: 2 },
	]);
});

test("they are found by what was said, and it is shown where", () => {
	const ids = (words: string) => chatsOf(runs, words).map(({ id }) => id);
	expect(ids("菜单")).toEqual(["b"]);
	expect(ids("TITLE shorter")).toEqual(["a"]);
	expect(ids("title 菜单")).toEqual([]);
	// What it thought is not what was said.
	expect(ids("secret")).toEqual([]);
	expect(ids("  ")).toEqual(["a", "b"]);
	expect(chatsOf(runs, "shorter")[0].found).toBeUndefined();
	expect(chatsOf(runs, "good")[0].found).toBe(
		"The title can stay, it is good.",
	);
});
