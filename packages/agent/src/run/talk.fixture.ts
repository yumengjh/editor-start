/** For tests: a document, its review and a model, all without a page. */
import {
	applyChanges,
	blockIdOf,
	type ReviewChange,
} from "@yumg/yueditor/review";
import type { AgentEditor, Decision } from "../editor";
import { messages } from "../locale";
import { partsOf } from "../places";
import type { DocBlock, Mark } from "../types";
import type { Job } from "./host";
import type { RunStore } from "./talk";
import { createTalk } from "./talk";
import type { Connection, KeyStore } from "./types";

const textOf = (block?: DocBlock) =>
	(block?.content ?? []).map(({ text }) => text).join("");

function t(key: string, vars: Record<string, string | number> = {}) {
	let found: unknown = messages.zh;
	for (const part of key.split("."))
		found = (found as Record<string, unknown> | undefined)?.[part];
	if (typeof found !== "string") throw new Error(`No text for ${key}`);
	return found.replace(/\{\{(\w+)\}\}/g, (_, name) => String(vars[name]));
}

export const connection: Connection = {
	id: "c",
	service: "custom",
	name: "C",
	format: "openai",
	url: "https://example.com/v1",
	key: "k",
	model: "m",
};

export function createEditorCore(
	model: (job: Job) => Promise<void>,
	{
		connected = true,
		marked = [],
		keys,
		runs,
	}: {
		connected?: boolean;
		marked?: string[];
		keys?: KeyStore;
		runs?: RunStore;
	} = {},
) {
	let blocks: DocBlock[] = [
		["a", "The first one."],
		["b", "The second one."],
		["c", "The third one."],
	].map(([id, text]) => ({
		id,
		type: "paragraph",
		props: {},
		content: [{ text }],
	}));
	let sets: readonly { id: string; changes: readonly ReviewChange[] }[] = [];
	let busy: readonly string[] = [];
	let tell: ((decision: Decision) => void) | undefined;
	let marks: Mark[] = marked.map((block, i) => ({
		id: `m${i + 1}`,
		no: i + 1,
		parts: partsOf(blocks, [{ kind: "block", block }]),
		by: "me",
		at: i,
	}));
	const editor = {
		locale: "zh-CN",
		t,
		getBlocks: () => blocks,
		isReadOnly: () => false,
		getRange: () => null,
		scrollToBlock() {},
		review: {
			async show(
				next: typeof sets,
				options: {
					busy?: readonly string[];
					onDecide?(decision: Decision): void;
				},
			) {
				sets = next;
				busy = options.busy ?? [];
				tell = options.onDecide;
			},
			setOpen() {},
			goTo: () => true,
			close() {
				sets = [];
			},
		},
	} as unknown as AgentEditor;
	const host = createTalk({
		editor,
		doc: "",
		keys: keys ?? {
			read: () => (connected ? [connection] : []),
			write() {},
		},
		runs,
		marks: {
			all: () => marks,
			add: () => null,
			change(id, { note }) {
				marks = marks.map((mark) =>
					mark.id === id ? { ...mark, note } : mark,
				);
			},
			remove(ids) {
				marks = marks.filter((mark) => !ids.includes(mark.id));
				host.changed();
			},
			isWriting: () => false,
			settle(id) {
				const kept = marks;
				marks = marks.filter((mark) => mark.id !== id);
				return () => {
					marks = kept;
				};
			},
			open() {},
		},
		engine: async () => ({
			work: (job) => ({
				add() {},
				done: model(job).then(
					() => null,
					(error) => {
						if (!job.signal.aborted) throw error;
						return { failure: "stopped" as const };
					},
				),
			}),
			probe: async () => null,
		}),
	});
	/** As it was when they were decided on: undone, it is put back. */
	const before = new Map<string, DocBlock[]>();
	return {
		talk: host.talk,
		connection,
		editor: {
			text: (id: string) => textOf(blocks.find((block) => block.id === id)),
		},
		marks: () => marks.map(({ id }) => id),
		notes: () => marks.map(({ note }) => note),
		/** Said beside the text: the place is not to be decided on yet. */
		busy: () => [...busy],
		remove(id: string) {
			marks = marks.filter((mark) => mark.id !== id);
			host.changed();
		},
		blocksOf: (set: string) =>
			(sets.find(({ id }) => id === set)?.changes ?? []).map(blockIdOf),
		shown: () => sets.flatMap(({ changes }) => changes.map(blockIdOf)),
		groups: () =>
			sets.flatMap(({ changes }) => changes.map(({ group }) => group)),
		words: () =>
			sets.flatMap(({ changes }) =>
				changes.map(
					({ before, after }) => `${textOf(before)} > ${textOf(after)}`,
				),
			),
		decide(set: string, accepted: boolean | null, only?: number) {
			const all = sets.find(({ id }) => id === set)?.changes ?? [];
			const changes = only === undefined ? all : all.slice(only, only + 1);
			if (accepted) {
				before.set(set, blocks);
				blocks = applyChanges(blocks, changes);
			} else if (accepted === null) blocks = before.get(set) ?? blocks;
			tell?.({ set, changes: changes.map(({ id }) => id), accepted });
		},
	};
}
