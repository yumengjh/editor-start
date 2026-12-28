/**
 * Marks and conversations in the storage of the editor, a record for each.
 * They belong to a document, and go with it.
 */
import type { Collection, EditorStorage } from "@yumg/yueditor/storage";
import type { RunStore } from "./run/talk";
import type { Run } from "./run/types";
import type { Mark, MarkStore } from "./types";

const object = (value: unknown): value is Record<string, unknown> =>
	Boolean(value) && typeof value === "object";

/** What is stored can be of another version, or broken: that is left out. */
const markOf = (value: unknown) =>
	object(value) &&
	typeof value.id === "string" &&
	typeof value.no === "number" &&
	Array.isArray(value.parts)
		? (value as unknown as Mark)
		: null;
const runOf = (value: unknown) =>
	object(value) &&
	typeof value.id === "string" &&
	typeof value.chat === "string" &&
	typeof value.at === "number" &&
	Array.isArray(value.steps) &&
	Array.isArray(value.marks) &&
	Array.isArray(value.changes)
		? (value as unknown as Run)
		: null;

/** One for each document, as it knows what was changed through it. */
function byDocument<T extends { id: string }>(
	storage: EditorStorage,
	name: string,
	read: (value: unknown) => T | null,
) {
	const all = new Map<string, Collection<T>>();
	const of = (doc: string) => {
		const found = all.get(doc) ?? storage.collection<T>(name, { doc, read });
		all.set(doc, found);
		return found;
	};
	return {
		of,
		load: async (doc: string) =>
			(await of(doc).all()).map(({ value }) => value),
		put: (doc: string, values: T[]) =>
			of(doc).put(...values.map((value) => ({ key: value.id, value }))),
		remove: (doc: string, ids: string[]) => of(doc).remove(...ids),
	};
}

export function storedMarks(storage: EditorStorage): MarkStore {
	const { of, ...store } = byDocument(storage, "agent/marks", markOf);
	return {
		...store,
		subscribe: (doc, listener) => of(doc).subscribe(() => listener()),
	};
}

export function storedRuns(storage: EditorStorage): Required<RunStore> {
	const { of, load, put, remove } = byDocument(storage, "agent/talks", runOf);
	return {
		load,
		put: (doc, run) => put(doc, [run]),
		remove,
		subscribe: (doc, listener) =>
			of(doc).subscribe((changes) =>
				listener(changes.map(({ key, value }) => ({ id: key, run: value }))),
			),
	};
}
