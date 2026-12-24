import type { Block } from "../../model/types";

/** Shorter than this, it is read like any other text. */
const LONG = 200;
const DATA = /data:[\w.+-]+\/[\w.+-]+(?:;[\w=.+-]+)*;base64,/g;
const PAYLOAD = /[A-Za-z0-9+/=]*/y;

/** Where the files kept inside a line of Markdown are: [from, to] after "base64,". */
export function embedded(line: string): Array<[from: number, to: number]> {
	const found: Array<[number, number]> = [];
	if (line.length < LONG) return found;
	DATA.lastIndex = 0;
	for (let head = DATA.exec(line); head; head = DATA.exec(line)) {
		const from = DATA.lastIndex;
		PAYLOAD.lastIndex = from;
		PAYLOAD.exec(line);
		const to = Math.max(from, PAYLOAD.lastIndex);
		if (to - from >= LONG) found.push([from, to]);
		DATA.lastIndex = Math.max(from, to);
	}
	return found;
}

/** Whether a document has files in it that a plain text field would show in full. */
export const hasEmbedded = (blocks: readonly Block[]) =>
	blocks.some(({ props }) =>
		Object.values(props).some(
			(value) =>
				typeof value === "string" &&
				value.length > 2000 &&
				value.startsWith("data:"),
		),
	);
