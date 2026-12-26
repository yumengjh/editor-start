export interface Entry {
	readonly id: string;
	readonly at: number;
	readonly where: "card" | "side";
	readonly marks: readonly number[];
	readonly ask: string;
	readonly steps: readonly string[];
	readonly changes: readonly { readonly id: string; readonly about: string }[];
	readonly answer: string;
	readonly state: "done" | "stopped" | "failed";
}

export type Log = readonly Entry[];
export interface Message {
	role: "user" | "assistant";
	content: string;
}

// Only share snapshots we made. A loaded log may still have mutable children.
const snapshots = new WeakSet<Log>();

function snapshot(entries: Entry[]): Log {
	snapshots.add(entries);
	return Object.freeze(entries);
}

function copy(entry: Entry): Entry {
	const { id, at, where, marks, ask, steps, changes, answer, state } = entry;
	return Object.freeze({
		id,
		at,
		where,
		marks: Object.freeze([...marks]),
		ask,
		steps: Object.freeze([...steps]),
		changes: Object.freeze(
			changes.map(({ id, about }) => Object.freeze({ id, about })),
		),
		answer,
		state,
	});
}

export function fork(log: Log): Log {
	return snapshots.has(log) ? log : snapshot(log.map(copy));
}

/** Completion order is local. Only a sync sorts by time. */
export function append(log: Log, entry: Entry): Log {
	return snapshot([...fork(log), copy(entry)]);
}

const ENDS = { stopped: "停下了", failed: "没有做成" };

/**
 * What a model is told of what was done before. What the program knows is said
 * on the side of the user: a model goes on in the manner of its own answers,
 * and those are only what it said.
 */
export function toMessages(log: Log): Message[] {
	const messages: Message[] = [];
	for (const { where, marks, ask, changes, answer, state } of log) {
		const facts = [
			where === "card" && marks.length
				? `在标记 ${marks.join("、")} 处说的`
				: marks.length
					? `带上了标记 ${marks.join("、")}`
					: "",
			...changes.map(({ id, about }) => `提出了改动 ${id}：${about}`),
			state === "done" ? "" : ENDS[state],
		].filter(Boolean);
		// Tool output and thoughts are not told: it can read again.
		messages.push(
			{
				role: "user",
				content: facts.length ? `${ask}\n\n[${facts.join("；")}]` : ask,
			},
			// No service takes an empty message.
			{ role: "assistant", content: answer.trim() ? answer : "（没有回答）" },
		);
	}
	return messages;
}

export function merge(a: Log, b: Log): Log {
	const byId = new Map<string, Entry>();
	for (const log of [fork(a), fork(b)]) {
		for (const entry of log) {
			const old = byId.get(entry.id);
			// Even a conflicting copy gets the same winner on both devices.
			if (
				!old ||
				entry.at > old.at ||
				(entry.at === old.at &&
					old !== entry &&
					JSON.stringify(entry) > JSON.stringify(old))
			)
				byId.set(entry.id, entry);
		}
	}
	return snapshot(
		[...byId.values()].sort(
			(x, y) => x.at - y.at || (x.id < y.id ? -1 : x.id > y.id ? 1 : 0),
		),
	);
}
