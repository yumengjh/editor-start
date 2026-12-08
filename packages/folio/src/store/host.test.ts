import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import "../blocks/schemas";
import { parseMarkdown } from "../markdown";
import type { Block } from "../model/types";
import { connectHost, type SaveState } from "./host";
import type { Storage } from "./persist";
import { type EditorChange, EditorStore } from "./store";

function memoryStorage(ok = true) {
	const docs: Block[][] = [];
	const storage: Storage = {
		loadDoc: () => docs.at(-1) ?? null,
		saveDoc: vi.fn((blocks: Block[]) => {
			docs.push(blocks);
			return ok;
		}),
		loadSettings: () => ({}),
		saveSettings: vi.fn(),
		loadMode: () => null,
		saveMode: vi.fn(),
		loadTheme: () => null,
		saveTheme: vi.fn(),
	};
	return { storage, docs };
}

function setup(ok = true) {
	const store = new EditorStore(parseMarkdown("a\n\nb\n"));
	const { storage, docs } = memoryStorage(ok);
	const changes: EditorChange[] = [];
	const states: SaveState[] = [];
	const modes: string[] = [];
	const host = connectHost(store, storage, {
		onChange: (change) => changes.push(change),
		onModeChange: (mode) => modes.push(mode),
		onSaveState: (state) => states.push(state),
	});
	const type = (text: string) =>
		store.update(
			store.state.blocks[0].id,
			(b) => ({ ...b, content: [{ text }] }),
			{ coalesce: "typing" },
		);
	return { store, storage, docs, changes, states, modes, host, type };
}

beforeEach(() => {
	vi.useFakeTimers();
});
afterEach(() => {
	vi.useRealTimers();
});

describe("connectHost", () => {
	it("passes each change with its revision, origin and block ids", () => {
		const { store, changes, type } = setup();
		const [a] = store.state.blocks;
		type("ab");
		store.undo();
		store.redo();
		store.setFromSource("x\n");
		store.load(parseMarkdown("y\n"));
		expect(changes).toEqual([
			{ revision: 1, origin: "edit", blockIds: [a.id] },
			{ revision: 2, origin: "undo" },
			{ revision: 3, origin: "redo" },
			{ revision: 4, origin: "source" },
			{ revision: 5, origin: "load" },
		]);
		// Not document changes.
		store.select([store.state.blocks[0].id]);
		store.setActive(null);
		store.setSettings({ width: "wide" });
		expect(changes).toHaveLength(5);
	});

	it("reports and stores mode and settings changes", () => {
		const { store, storage, modes } = setup();
		store.setMode("source");
		store.setMode("source");
		store.setSettings({ outline: false });
		expect(modes).toEqual(["source"]);
		expect(storage.saveMode).toHaveBeenCalledWith("source");
		expect(storage.saveSettings).toHaveBeenCalledWith(
			expect.objectContaining({ outline: false }),
		);
		expect(storage.saveDoc).not.toHaveBeenCalled();
	});

	it("autosaves once after the edits pause, in idle time", () => {
		const { store, storage, docs, states, type } = setup();
		for (let i = 0; i < 10; i++) {
			type(`a${i}`);
			vi.advanceTimersByTime(100);
		}
		expect(storage.saveDoc).not.toHaveBeenCalled();
		expect(states.at(-1)).toBe("saving");
		vi.advanceTimersByTime(500);
		expect(storage.saveDoc).toHaveBeenCalledTimes(1);
		expect(docs[0]).toBe(store.state.blocks);
		expect(states.at(-1)).toBe("saved");
	});

	it("skips saving when the blocks did not change", () => {
		const { store, storage, states, type } = setup();
		type("changed");
		store.undo();
		expect(states).toEqual(["saving", "saved"]);
		// update() of an unknown id commits a copy of the same blocks.
		store.update("missing", (b) => b);
		vi.advanceTimersByTime(2000);
		expect(storage.saveDoc).not.toHaveBeenCalled();
		expect(states.at(-1)).toBe("saved");
	});

	it("saves on request, reports errors and writes pending changes on dispose", () => {
		const failing = setup(false);
		failing.host.save();
		expect(failing.storage.saveDoc).toHaveBeenCalledTimes(1);
		expect(failing.states).toEqual(["error"]);

		const { store, storage, docs, changes, host, type } = setup();
		host.save();
		expect(docs).toEqual([store.state.blocks]);
		type("unsaved");
		host.dispose();
		expect(storage.saveDoc).toHaveBeenCalledTimes(2);
		expect(docs[1]).toBe(store.state.blocks);
		type("after dispose");
		vi.advanceTimersByTime(2000);
		expect(storage.saveDoc).toHaveBeenCalledTimes(2);
		expect(changes).toHaveLength(1);
	});

	it("only forwards events without storage", () => {
		const store = new EditorStore(parseMarkdown("a\n"));
		const onChange = vi.fn();
		const onSaveState = vi.fn();
		const host = connectHost(store, null, { onChange, onSaveState });
		store.updateProps(store.state.blocks[0].id, { indent: 1 });
		host.save();
		vi.advanceTimersByTime(2000);
		expect(onChange).toHaveBeenCalledTimes(1);
		expect(onSaveState).not.toHaveBeenCalled();
	});
});
