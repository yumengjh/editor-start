import { describe, expect, it } from "vitest";
import { append, type Entry, fork, type Log, merge, toMessages } from "./log";

function entry(id: string, at = 1) {
	return {
		id,
		at,
		where: "card",
		marks: [at],
		ask: `ask ${id}`,
		steps: [`read ${id}`, `think ${id}`],
		changes: [{ id, about: `edit ${id}` }],
		answer: `answer ${id}`,
		state: "done",
	} satisfies Entry;
}

describe("log", () => {
	it("isolates a fork from loaded data and appended entries from their writers", () => {
		const first = entry("a");
		const loaded = [first];
		const branch = fork(loaded);
		const second = entry("b");
		const log = append(branch, second);
		loaded.pop();
		first.marks.push(7);
		first.steps[0] = "changed";
		second.changes[0].about = "changed";
		expect(branch).toEqual([entry("a")]);
		expect(log).toEqual([entry("a"), entry("b")]);
		expect(Object.isFrozen(log[1].changes[0])).toBe(true);
	});

	it("keeps the original bytes and leaves out steps and raw tool fields", () => {
		const raw = {
			...entry("a"),
			ask: '换行\n引号"',
			thinking: "private",
			changes: [{ id: "a", about: "更短", before: "source" }],
		};
		const prefix = toMessages([raw]);
		expect(prefix.map((m) => m.role)).toEqual(["user", "assistant"]);
		expect(prefix[0].content).toBe(
			`${raw.ask}\n\n[在标记 1 处说的；提出了改动 a：更短]`,
		);
		// Only what it said: a model goes on in the manner of its answers.
		expect(prefix[1].content).toBe(raw.answer);
		const [asked, silent] = toMessages([
			{
				...raw,
				where: "side",
				marks: [],
				changes: [],
				answer: " ",
				state: "stopped",
			},
		]);
		expect(asked.content).toBe(`${raw.ask}\n\n[停下了]`);
		expect(silent.content.trim()).not.toBe("");
		const next = append([raw], {
			...entry("b", 0),
			where: "side",
			state: "stopped",
		});
		expect(JSON.stringify(toMessages(next).slice(0, 2))).toBe(
			JSON.stringify(prefix),
		);
	});

	it("unifies repeated ids and orders ties independently of the device", () => {
		const a = [entry("z"), entry("x", 2)];
		const b = [entry("a"), entry("z"), entry("y", 0)];
		const c = [{ ...entry("x", 2), answer: "different" }, entry("z", 3)];
		expect(merge(a, b).map((e) => e.id)).toEqual(["y", "a", "z", "x"]);
		expect(merge(a, c)).toEqual(merge(c, a));
		expect(merge(merge(a, b), c)).toEqual(merge(a, merge(b, c)));
		const both = merge(a, b);
		expect(merge(both, both)).toEqual(both);
	});

	it("writes whole turns in random completion order (rule 11, seed 3049)", () => {
		let seed = 3049;
		function random(n: number) {
			seed = (seed * 16807) % 2147483647;
			return seed % n;
		}
		let log: Log = [];
		const pending: { start: Log; turn: Entry; length: number }[] = [];
		const finished: Entry[] = [];
		for (let i = 0; i < 100 || pending.length; i++) {
			if (i < 100)
				pending.push({
					start: fork(log),
					length: finished.length,
					turn: {
						...entry(String(i), random(8)),
						state: random(3) ? "done" : "failed",
					},
				});
			if (i < 100 && pending.length < 3 && random(2)) continue;
			const [{ start, length, turn }] = pending.splice(
				random(pending.length),
				1,
			);
			expect(start).toEqual(finished.slice(0, length));
			const prefix = toMessages(log);
			log = append(log, turn);
			finished.push(turn);
			const messages = toMessages(log);
			expect(messages.slice(0, -2)).toEqual(prefix);
			expect(messages[messages.length - 2].content.startsWith(turn.ask)).toBe(
				true,
			);
			expect(messages[messages.length - 1].content).toBe(turn.answer);
		}
		expect(log).toEqual(finished);
		const devices = [0, 1, 2].map(() => log.filter(() => random(2)));
		const [a, b, c] = devices;
		const joined = merge(merge(a, b), c);
		expect(joined).toEqual(merge(c, merge(b, a)));
		expect(joined).toEqual(merge(a, merge(b, c)));
		expect(merge(joined, joined)).toEqual(joined);
	});
});
