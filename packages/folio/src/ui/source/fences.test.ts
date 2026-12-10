import { ChangeSet, Text } from "@codemirror/state";
import { describe, expect, it } from "vitest";
import { FenceStates } from "./fences";

const text = (s: string) => Text.of(s.split("\n"));

/** Fence state of every line by a fresh full scan. */
function scan(doc: Text): number[][] {
	const states = new FenceStates();
	const out: number[][] = [];
	for (let i = 0; i < doc.lines; i++) {
		const id = states.at(doc, i);
		const fence = id ? states.fence(id) : null;
		out.push(fence ? [1, fence.marker.length, fence.lang.length] : [0]);
	}
	return out;
}

function describeStates(states: FenceStates, doc: Text): number[][] {
	const out: number[][] = [];
	for (let i = 0; i < doc.lines; i++) {
		const id = states.at(doc, i);
		const fence = id ? states.fence(id) : null;
		out.push(fence ? [1, fence.marker.length, fence.lang.length] : [0]);
	}
	return out;
}

describe("FenceStates", () => {
	it("tracks open and closed fences", () => {
		const doc = text("a\n```js\nx\n```\nb\n~~~~\n```\n~~~~\nc");
		expect(scan(doc).map((s) => s[0])).toEqual([0, 0, 1, 1, 0, 0, 1, 1, 0]);
	});

	it("stays equal to a full scan through random edits", () => {
		const pieces = ["```", "```js", "~~~", "````", "x", "", "  ```", "# h"];
		let seed = 3;
		const rand = (n: number) => {
			seed = (seed * 1103515245 + 12345) & 0x7fffffff;
			return seed % n;
		};
		for (let round = 0; round < 200; round++) {
			const lines = Array.from(
				{ length: 5 + rand(40) },
				() => pieces[rand(pieces.length)],
			);
			let doc = text(lines.join("\n"));
			const states = new FenceStates();
			// Know a random prefix, as when only part of the document was rendered.
			states.compute(doc, rand(doc.lines + 1));
			for (let step = 0; step < 20; step++) {
				const from = rand(doc.length + 1);
				const to = Math.min(doc.length, from + rand(12));
				let insert = "";
				for (let k = rand(3); k > 0; k--)
					insert += `${pieces[rand(pieces.length)]}${rand(2) ? "\n" : ""}`;
				const changes = ChangeSet.of({ from, to, insert }, doc.length);
				const next = changes.apply(doc);
				states.apply(doc, next, changes);
				doc = next;
				if (rand(3) === 0) states.compute(doc, rand(doc.lines + 1));
			}
			expect(describeStates(states, doc)).toEqual(scan(doc));
		}
	});

	it("only rescans up to where the states agree again", () => {
		const doc = text(
			Array.from({ length: 10_000 }, (_, i) => `line ${i}`).join("\n"),
		);
		const states = new FenceStates();
		states.compute(doc, doc.lines);
		const at = doc.line(5000).from;
		const changes = ChangeSet.of({ from: at, insert: "x" }, doc.length);
		const next = changes.apply(doc);
		let steps = 0;
		const step = states.step.bind(states);
		states.step = (state, line) => {
			steps++;
			return step(state, line);
		};
		states.apply(doc, next, changes);
		expect(steps).toBeLessThan(5);
		expect(states.knownLines).toBe(next.lines);
	});
});
