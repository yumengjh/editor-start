import { describe, expect, it } from "vitest";
import { createWatcher, readTracked, StateWatchers } from "./watch";

const state = { mode: "wysiwyg", settings: { typewriter: false }, blocks: [1] };
type State = typeof state;

describe("readTracked", () => {
	it("records the top-level keys a selector reads", () => {
		const w = createWatcher();
		const { value, grew } = readTracked(
			state,
			(s: State) => s.settings.typewriter,
			w,
		);
		expect(value).toBe(false);
		expect(grew).toBe(true);
		expect([...w.keys]).toEqual(["settings"]);
		expect(w.all).toBe(false);
		expect(readTracked(state, (s: State) => s.settings, w).grew).toBe(false);
	});

	it("returns the real state and depends on everything for `s => s`", () => {
		const w = createWatcher();
		const { value } = readTracked(state, (s: State) => s, w);
		expect(value).toBe(state);
		expect(w.all).toBe(true);
	});

	it("depends on everything when the selector enumerates or ignores the state", () => {
		const spread = createWatcher();
		readTracked(state, (s: State) => ({ ...s }).mode, spread);
		expect(spread.all).toBe(true);
		const none = createWatcher();
		readTracked(state, () => 1, none);
		expect(none.all).toBe(true);
	});

	it("only grows the key set, so conditional reads are never missed", () => {
		const w = createWatcher();
		const select = (s: State) => (s.mode === "source" ? s.blocks : null);
		readTracked(state, select, w);
		expect([...w.keys]).toEqual(["mode"]);
		readTracked({ ...state, mode: "source" }, select, w);
		expect([...w.keys].sort()).toEqual(["blocks", "mode"]);
		readTracked(state, select, w);
		expect([...w.keys].sort()).toEqual(["blocks", "mode"]);
		readTracked(state, (s: State) => "settings" in s, w);
		expect(w.keys.has("settings")).toBe(true);
	});
});

describe("StateWatchers", () => {
	it("notifies each interested watcher once and stops after unsubscribing", () => {
		const watchers = new StateWatchers();
		const calls: string[] = [];
		const mode = createWatcher(() => calls.push("mode"));
		const both = createWatcher(() => calls.push("both"));
		const all = createWatcher(() => calls.push("all"));
		watchers.read(state, (s: State) => s.mode, mode);
		watchers.read(state, (s: State) => [s.mode, s.blocks], both);
		watchers.read(state, (s: State) => s, all);
		const offMode = watchers.add(mode);
		watchers.add(both);
		watchers.add(all);
		watchers.dispatch(new Set(["mode", "blocks"]));
		expect(calls.sort()).toEqual(["all", "both", "mode"]);
		calls.length = 0;
		watchers.dispatch(new Set(["settings"]));
		expect(calls).toEqual(["all"]);
		calls.length = 0;
		offMode();
		watchers.dispatch(new Set(["mode"]));
		expect(calls.sort()).toEqual(["all", "both"]);
	});

	it("notifies a watcher added before its first read until it reads", () => {
		const watchers = new StateWatchers();
		let calls = 0;
		const w = createWatcher(() => calls++);
		watchers.add(w);
		watchers.dispatch(new Set(["settings"]));
		expect(calls).toBe(1);
		watchers.read(state, (s: State) => s.mode, w);
		watchers.dispatch(new Set(["settings"]));
		expect(calls).toBe(1);
		watchers.dispatch(new Set(["mode"]));
		expect(calls).toBe(2);
	});

	it("subscribes to keys a watcher starts reading after it was added", () => {
		const watchers = new StateWatchers();
		let calls = 0;
		const w = createWatcher(() => calls++);
		const select = (s: State) => (s.mode === "source" ? s.blocks : null);
		watchers.read(state, select, w);
		watchers.add(w);
		watchers.dispatch(new Set(["blocks"]));
		expect(calls).toBe(0);
		watchers.read({ ...state, mode: "source" }, select, w);
		watchers.dispatch(new Set(["blocks"]));
		expect(calls).toBe(1);
	});
});
