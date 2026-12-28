import {
	createEditorStorage,
	memoryDriver,
	type StorageDriver,
} from "@yumg/yueditor/storage";
import { afterEach, expect, it, vi } from "vitest";
import { storedMarks, storedRuns } from "../kept";
import type { Mark } from "../types";
import { storedKeys, storedSettings } from "./kept";
import { createSettings, type Item, type SettingStore } from "./settings";
import { createEditorCore } from "./talk.fixture";
import type { Connection, KeyStore, Run } from "./types";

afterEach(() => vi.restoreAllMocks());

const connection = (
	id: string,
	more: Partial<Connection> = {},
): Connection => ({
	id,
	service: "custom",
	name: id.toUpperCase(),
	format: "openai",
	url: "https://example.com/v1",
	key: `sk-${id}`,
	model: "m",
	...more,
});
function oldSettings(...items: Item[]) {
	const all = new Map(items.map((item) => [`${item.kind}/${item.id}`, item]));
	const store: SettingStore = {
		load: () => [...all.values()],
		put(item) {
			if (item.value === null) all.delete(`${item.kind}/${item.id}`);
		},
	};
	return { store, all };
}
function oldKeys(...connections: Connection[]) {
	let all = connections;
	const store: KeyStore = {
		read: () => all,
		write(next) {
			all = next;
		},
	};
	return { store, left: () => all };
}
const none = () => oldKeys().store;
const names = (all: Connection[]) => all.map(({ id }) => id);
const full = (): StorageDriver => ({
	...memoryDriver(),
	write: async () => {
		throw new Error("Full");
	},
});

it("moves settings from where they were, once, and secrets apart", async () => {
	const storage = createEditorStorage(memoryDriver());
	const old = oldSettings(
		{ kind: "guide", id: "agents", at: 1, value: "Be brief" },
		{ kind: "secret", id: "search exa", at: 2, value: "sk-exa" },
	);
	const settings = createSettings(storedSettings(storage, old.store));
	await settings.ready();
	expect(settings.guide()).toBe("Be brief");
	expect(settings.get("secret", "search exa")).toBe("sk-exa");
	expect(old.all.size).toBe(0);
	expect(JSON.stringify(await storage.records())).not.toContain("sk-exa");
	expect(await storage.records({ secrets: true })).toHaveLength(2);

	await settings.set("guide", "agents", "Be long");
	await settings.set("secret", "search exa", null);
	const again = createSettings(storedSettings(storage, old.store));
	await again.ready();
	expect(again.guide()).toBe("Be long");
	expect(again.get("secret", "search exa")).toBeNull();
});

it("does not put an older setting over a later one", async () => {
	const storage = createEditorStorage(memoryDriver());
	const first = createSettings(storedSettings(storage, oldSettings().store));
	await first.ready();
	await first.set("guide", "agents", "New");
	const old = oldSettings({ kind: "guide", id: "agents", at: 1, value: "Old" });
	const settings = createSettings(storedSettings(storage, old.store));
	await settings.ready();
	expect(settings.guide()).toBe("New");
	expect(old.all.size).toBe(0);
});

it("leaves settings where they were when there is no room", async () => {
	vi.spyOn(console, "error").mockImplementation(() => {});
	const old = oldSettings({ kind: "guide", id: "agents", at: 1, value: "Old" });
	const storage = createEditorStorage(full());
	const settings = createSettings(storedSettings(storage, old.store));
	await settings.ready();
	expect(settings.guide()).toBe("Old");
	expect(old.all.size).toBe(1);
	expect(await settings.set("guide", "agents", "New")).toBe(false);
	expect(settings.guide()).toBe("Old");
});

it("tells another editor of a setting", async () => {
	const storage = createEditorStorage(memoryDriver());
	const [a, b] = [0, 1].map(() =>
		createSettings(storedSettings(storage, oldSettings().store)),
	);
	await Promise.all([a.ready(), b.ready()]);
	await a.set("guide", "agents", "Told");
	expect(b.guide()).toBe("Told");
	await b.set("guide", "agents", null);
	expect(a.guide()).toBe("");
});

it("moves connections, keeps their order, and never one to be forgotten", async () => {
	const storage = createEditorStorage(memoryDriver());
	const old = oldKeys(connection("z"), connection("a"));
	const keys = storedKeys(storage, old.store);
	expect(names(await keys.read())).toEqual(["z", "a"]);
	expect(old.left()).toEqual([]);
	await keys.write([
		connection("z"),
		connection("a"),
		connection("m", { forget: true }),
	]);
	expect(names(await keys.read())).toEqual(["z", "a", "m"]);
	expect(names(await storedKeys(storage, none()).read())).toEqual(["z", "a"]);
	expect(await storage.records()).toEqual([]);
});

it("does not take away a connection that another tab has added", async () => {
	const storage = createEditorStorage(memoryDriver());
	const [here, there] = [0, 1].map(() => storedKeys(storage, none()));
	await here.write([connection("a")]);
	await there.read();
	await here.write([connection("a"), connection("b")]);
	await there.write([connection("a", { model: "other" })]);
	const all = await here.read();
	expect(names(all).sort()).toEqual(["a", "b"]);
	expect(all.find(({ id }) => id === "a")?.model).toBe("other");
	await here.write(all.filter(({ id }) => id !== "a"));
	expect(names(await there.read())).toEqual(["b"]);
});

it("keeps marks and conversations with their document", async () => {
	const storage = createEditorStorage(memoryDriver());
	const mark: Mark = { id: "m", no: 1, parts: [], by: "me", at: 1 };
	const run = {
		id: "r",
		chat: "c",
		at: 1,
		steps: [],
		marks: [],
		changes: [],
	} as unknown as Run;
	const [marks, others] = [storedMarks(storage), storedMarks(storage)];
	const heard = vi.fn();
	marks.subscribe?.("doc", heard);
	await marks.put("doc", [mark]);
	expect(heard).not.toHaveBeenCalled();
	await others.put("doc", [{ ...mark, note: "x" }]);
	expect(heard).toHaveBeenCalledTimes(1);
	await storedRuns(storage).put("doc", run);
	await storage
		.collection("agent/talks", { doc: "doc" })
		.put({ key: "broken", value: { id: "broken" } });
	expect(await marks.load("doc")).toEqual([{ ...mark, note: "x" }]);
	expect(await storedRuns(storage).load("doc")).toEqual([run]);
	expect(await marks.load("other")).toEqual([]);
	await storage.forgetDocument("doc");
	expect(await marks.load("doc")).toEqual([]);
	expect(await storedRuns(storage).load("doc")).toEqual([]);
});

it("hears of conversations and connections from elsewhere, and leaves the open one", async () => {
	vi.stubGlobal("document", { hidden: true });
	vi.stubGlobal("cancelAnimationFrame", () => {});
	vi.stubGlobal("localStorage", { getItem: () => null, setItem() {} });
	const settle = () => new Promise((resolve) => setTimeout(resolve, 10));
	const storage = createEditorStorage(memoryDriver());
	const read: string[] = [];
	const open = () =>
		createEditorCore(
			async (job) => {
				read.push(JSON.stringify(job.messages));
				job.onEvent({ kind: "says", delta: "Yes." });
				job.onEvent({ kind: "said" });
			},
			{ keys: storedKeys(storage, none()), runs: storedRuns(storage) },
		).talk;
	const [here, there] = [open(), open()];
	await settle();
	expect(there.connections()).toEqual([]);

	await storedKeys(storage, none()).write([connection("a")]);
	await settle();
	expect(names([...here.connections()])).toEqual(["a"]);
	expect(names([...there.connections()])).toEqual(["a"]);

	const mine = there.chat();
	here.send({ text: "from here" });
	await settle();
	expect(there.chats().map(({ title }) => title)).toEqual(["from here"]);
	expect(there.chat()).toBe(mine);
	expect(there.runs()).toEqual([]);
	// It is known there as if it had been said there.
	there.openChat(here.chat());
	there.send({ text: "go on" });
	await settle();
	expect(read[1]).toContain("from here");
	expect(here.runs().map(({ ask }) => ask)).toEqual(["from here", "go on"]);

	here.removeChat(here.chat());
	await settle();
	expect(there.chats()).toEqual([]);
	vi.unstubAllGlobals();
});
