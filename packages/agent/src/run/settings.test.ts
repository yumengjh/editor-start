import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
	browserSettings,
	createSettings,
	type Item,
	isItem,
	later,
	type SettingStore,
	type Skill,
} from "./settings";

const memory = (id: string, text: string, at: number): Item => ({
	kind: "memory",
	id,
	at,
	value: { text, since: 1 },
});
const gone = (id: string, at: number): Item => ({
	kind: "memory",
	id,
	at,
	value: null,
});
const skill = (name: string): Skill => ({
	name,
	description: "For tests",
	body: "Do it",
	files: [],
	auto: true,
});

/** Its keys are its own, and nothing else is, as in a browser. */
function fakeStorage(room = Infinity) {
	const data: Record<string, string> = Object.create({
		getItem: (key: string) => (Object.hasOwn(data, key) ? data[key] : null),
		setItem(key: string, value: string) {
			if (value.length > room)
				throw new DOMException("Full", "QuotaExceededError");
			data[key] = value;
		},
		removeItem(key: string) {
			delete data[key];
		},
	});
	return data;
}

const error = vi.fn();
beforeEach(() => {
	error.mockClear();
	vi.spyOn(console, "error").mockImplementation(error);
});
afterEach(() => {
	vi.restoreAllMocks();
	vi.unstubAllGlobals();
});

describe("later", () => {
	it("is the same one everywhere, whichever came first", () => {
		const pairs: [Item, Item, Item?][] = [
			[memory("a", "old", 1), memory("a", "new", 2), memory("a", "new", 2)],
			[memory("a", "old", 1), gone("a", 2), gone("a", 2)],
			[gone("a", 1), memory("a", "again", 2), memory("a", "again", 2)],
			// At the same time: any, but the same.
			[memory("a", "one", 3), memory("a", "two", 3)],
			[memory("a", "one", 3), gone("a", 3)],
		];
		for (const [a, b, wins] of pairs) {
			expect(later(a, b)).toEqual(later(b, a));
			if (wins) expect(later(a, b)).toEqual(wins);
		}
	});
});

it("takes only records it can work with", () => {
	const at = 1;
	const server = { name: "S", url: "https://a.test", tools: [{ name: "x" }] };
	const cost = {
		currency: "USD",
		total: 1,
		read: 1,
		cached: 0,
		stored: 0,
		wrote: 0,
	};
	const spent = (usage: unknown, day = "2026-12-27") => ({
		kind: "spent",
		id: "s",
		at,
		value: { day, service: "a", name: "A", model: "m", purpose: "chat", usage },
	});
	for (const good of [
		{ kind: "guide", id: "agents", at, value: "Be brief" },
		{ kind: "secret", id: "search exa", at, value: "" },
		{ kind: "options", id: "options", at, value: {} },
		{ kind: "server", id: "s", at, value: server },
		{ kind: "skill", id: "s", at, value: skill("s") },
		memory("a", "x", at),
		gone("a", at),
		spent({ read: 1, wrote: 0 }),
		spent({ read: 1, wrote: 0, ms: 5, cost }),
	])
		expect(isItem(good), JSON.stringify(good)).toBe(true);
	for (const bad of [
		null,
		"text",
		[],
		{},
		{ ...memory("a", "x", at), at: "1" },
		{ ...memory("a", "x", at), id: 1 },
		{ ...memory("a", "x", at), value: undefined },
		{ kind: "constructor", id: "a", at, value: "x" },
		{ kind: "guide", id: "agents", at, value: 1 },
		{ kind: "options", id: "options", at, value: [] },
		{ kind: "memory", id: "a", at, value: "x" },
		{ kind: "server", id: "s", at, value: { ...server, tools: [null] } },
		{ kind: "server", id: "s", at, value: { ...server, url: undefined } },
		{ kind: "skill", id: "s", at, value: { ...skill("s"), files: undefined } },
		{ kind: "skill", id: "s", at, value: { ...skill("s"), files: [{}] } },
		{
			kind: "skill",
			id: "s",
			at,
			value: { ...skill("s"), files: [{ path: "a.md" }] },
		},
		// One of these would make every sum it is in none at all.
		spent({ read: 1 }),
		spent({ read: "1", wrote: 0 }),
		spent({ read: -1, wrote: 0 }),
		spent({ read: 1, wrote: 0, cached: null }),
		spent({ read: 1, wrote: 0, cost: { ...cost, total: undefined } }),
		spent({ read: 1, wrote: 0 }, "today"),
	])
		expect(isItem(bad), JSON.stringify(bad)).toBe(false);
});

describe("in a browser", () => {
	it("is there again on the next page, with nothing of others", async () => {
		const data = fakeStorage();
		vi.stubGlobal("localStorage", data);
		data.other = JSON.stringify(memory("x", "Not ours", 1));
		data["mine/memory/broken"] = "{broken";
		data["mine/memory/older"] = '{"version":0}';
		const settings = createSettings(browserSettings("mine"));
		expect(await settings.set("guide", "agents", "Be brief")).toBe(true);
		expect(await settings.set("secret", "server a/b", "key")).toBe(true);
		const next = createSettings(browserSettings("mine"));
		expect(next.ready()).toBeNull();
		expect(next.guide()).toBe("Be brief");
		expect(next.get("secret", "server a/b")).toBe("key");
		expect(next.memories()).toEqual([]);
		expect(createSettings(browserSettings("else")).guide()).toBe("");
		// Nobody else has it: nothing is left of what was removed.
		await next.set("guide", "agents", null);
		expect(next.guide()).toBe("");
		expect(Object.keys(data)).not.toContain("mine/guide/agents");
	});

	it("is as before where there is no room", async () => {
		vi.stubGlobal("localStorage", fakeStorage(200));
		const settings = createSettings(browserSettings());
		await settings.set("guide", "agents", "Be brief");
		const told = vi.fn(() => settings.guide().length);
		settings.subscribe(told);
		expect(await settings.set("guide", "agents", "x".repeat(300))).toBe(false);
		expect(settings.guide()).toBe("Be brief");
		expect(told.mock.results.map(({ value }) => value)).toEqual([300, 8]);
		expect(createSettings(browserSettings()).guide()).toBe("Be brief");
		// Also one that was not there before.
		expect(
			await settings.set("memory", "a", { text: "x".repeat(300), since: 1 }),
		).toBe(false);
		expect(settings.memories()).toEqual([]);
		expect(error).toHaveBeenCalledTimes(2);
	});

	it("works for this page where storage is blocked", async () => {
		const blocked = () => {
			throw new Error("Blocked");
		};
		vi.stubGlobal(
			"localStorage",
			new Proxy({}, { get: blocked, ownKeys: blocked }),
		);
		const settings = createSettings(browserSettings());
		expect(settings.guide()).toBe("");
		expect(await settings.set("guide", "agents", "Be brief")).toBe(false);
	});

	it("takes over what another page changed or removed", async () => {
		const data = fakeStorage();
		vi.stubGlobal("localStorage", data);
		const heard = new Set<(event: Partial<StorageEvent>) => void>();
		vi.stubGlobal(
			"addEventListener",
			(_: string, listener: (event: Partial<StorageEvent>) => void) =>
				heard.add(listener),
		);
		vi.stubGlobal(
			"removeEventListener",
			(_: string, listener: (event: Partial<StorageEvent>) => void) =>
				heard.delete(listener),
		);
		/** As the browser does it for all other pages. */
		const elsewhere = (key: string, newValue: string | null) => {
			const oldValue = data[key] ?? null;
			if (newValue === null) delete data[key];
			else data[key] = newValue;
			for (const listener of heard) listener({ key, oldValue, newValue });
		};
		const settings = createSettings(browserSettings("mine"));
		// The clock was ahead when it was written.
		const at = Date.now() + 1e9;
		elsewhere("mine/memory/a", JSON.stringify(memory("a", "Tea", at)));
		expect(settings.memories()).toEqual([{ id: "a", text: "Tea", since: 1 }]);
		elsewhere("other/memory/b", JSON.stringify(memory("b", "No", at)));
		elsewhere("mine/memory/c", "{broken");
		expect(settings.memories()).toHaveLength(1);
		elsewhere("mine/memory/a", null);
		expect(settings.memories()).toEqual([]);
		settings.end();
		expect(heard.size).toBe(0);
	});
});

it("tells the others in the same page of what was put", async () => {
	vi.stubGlobal("localStorage", fakeStorage());
	const [one, two, other] = ["mine", "mine", "other"].map((name) =>
		createSettings(browserSettings(name)),
	);
	const told = vi.fn();
	one.subscribe(told);
	await one.set("guide", "agents", "Be brief");
	expect(told).toHaveBeenCalledTimes(1);
	expect(two.guide()).toBe("Be brief");
	expect(other.guide()).toBe("");
	await two.set("guide", "agents", null);
	expect(one.guide()).toBe("");
	two.end();
	await one.set("guide", "agents", "Again");
	expect(two.guide()).toBe("");
	one.end();
	other.end();
});

describe("kept elsewhere", () => {
	function store(load: SettingStore["load"] = () => []) {
		const put = vi.fn<SettingStore["put"]>();
		let tell: (items: Item[]) => void = () => {};
		const stop = vi.fn();
		const kept: SettingStore = {
			load,
			put,
			subscribe(listener) {
				tell = listener;
				return stop;
			},
		};
		return { kept, put, stop, tell: (...items: Item[]) => tell(items) };
	}

	it("says when all is there, and keeps what was changed meanwhile", async () => {
		const loaded = Promise.withResolvers<Item[]>();
		const { kept } = store(() => loaded.promise);
		const settings = createSettings(kept);
		const ready = settings.ready();
		expect(ready).toBeInstanceOf(Promise);
		await settings.set("memory", "a", { text: "New", since: 1 });
		loaded.resolve([memory("a", "Old", 1), memory("b", "Other", 1)]);
		await ready;
		expect(settings.ready()).toBeNull();
		expect(settings.memories().map(({ text }) => text)).toEqual([
			"New",
			"Other",
		]);
	});

	it("does not wait for ever for what cannot be loaded", async () => {
		const { kept } = store(() => Promise.reject(new Error("Offline")));
		const settings = createSettings(kept);
		await settings.ready();
		expect(settings.ready()).toBeNull();
		expect(settings.guide()).toBe("");
	});

	it("tells of a removal, and does not let an older record undo it", async () => {
		const { kept, put, tell } = store(() => [memory("a", "Tea", 5)]);
		const settings = createSettings(kept);
		await settings.set("memory", "a", null);
		expect(put).toHaveBeenLastCalledWith(
			expect.objectContaining({ kind: "memory", id: "a", value: null }),
		);
		tell(memory("a", "Tea", 5));
		expect(settings.get("memory", "a")).toBeNull();
		expect(settings.memories()).toEqual([]);
		tell(memory("a", "Coffee", Date.now() + 1000));
		expect(settings.memories()).toMatchObject([{ text: "Coffee" }]);
	});

	it("counts a change as later than what was there, also after a clock that was ahead", async () => {
		const at = Date.now() + 1e9;
		const { kept, put, tell } = store(() => [memory("a", "Tea", at)]);
		const settings = createSettings(kept);
		await settings.set("memory", "a", { text: "Coffee", since: 1 });
		expect(put.mock.calls[0][0].at).toBeGreaterThan(at);
		tell(memory("a", "Tea", at));
		expect(settings.memories()).toMatchObject([{ text: "Coffee" }]);
	});

	it("goes back when it was refused, but not behind what came meanwhile", async () => {
		const { kept, put, tell } = store(() => [memory("a", "Tea", 5)]);
		const settings = createSettings(kept);
		put.mockRejectedValueOnce(new Error("Full"));
		expect(
			await settings.set("memory", "a", { text: "Coffee", since: 1 }),
		).toBe(false);
		expect(settings.memories()).toMatchObject([{ text: "Tea" }]);
		const answer = Promise.withResolvers<void>();
		put.mockReturnValueOnce(answer.promise);
		const outcome = settings.set("memory", "a", { text: "Coffee", since: 1 });
		tell(memory("a", "Water", Date.now() + 1000));
		answer.reject(new Error("Full"));
		expect(await outcome).toBe(false);
		expect(settings.memories()).toMatchObject([{ text: "Water" }]);
	});

	it("tells nobody after the end", async () => {
		const { kept, stop } = store();
		const settings = createSettings(kept);
		const told = vi.fn();
		const leave = settings.subscribe(told);
		await settings.set("guide", "agents", "a");
		expect(told).toHaveBeenCalledTimes(1);
		leave();
		await settings.set("guide", "agents", "b");
		expect(told).toHaveBeenCalledTimes(1);
		settings.subscribe(told);
		settings.end();
		await settings.set("guide", "agents", "c");
		expect(told).toHaveBeenCalledTimes(1);
		expect(stop).toHaveBeenCalledTimes(1);
	});
});

it("has defaults, and changes one option without the others", async () => {
	const settings = createSettings();
	expect(settings.options()).toEqual({
		search: "auto",
		reads: true,
		remembers: true,
		learns: true,
		tidies: true,
		follows: true,
		feedback: true,
	});
	await settings.setOptions({ search: "off" });
	await settings.setOptions({ reads: false });
	expect(settings.options()).toEqual({
		search: "off",
		reads: false,
		remembers: true,
		learns: true,
		tidies: true,
		follows: true,
		feedback: true,
	});
});

it("has everything in an order that stays", async () => {
	const settings = createSettings();
	for (const [id, since] of [
		["b", 2],
		["c", 1],
		["a", 2],
	] as const)
		await settings.set("memory", id, { text: id, since });
	expect(settings.memories().map(({ id }) => id)).toEqual(["c", "a", "b"]);
	// A correction stays where it was.
	await settings.set("memory", "c", { text: "new", since: 1 });
	expect(settings.memories()[0].text).toBe("new");
	for (const name of ["write", "check"])
		await settings.set("skill", name, skill(name));
	expect(settings.skills().map(({ name }) => name)).toEqual(["check", "write"]);
	for (const name of ["Notes", "Docs"])
		await settings.set("server", `id ${name}`, {
			name,
			url: "https://a.test",
			on: true,
			asks: "always",
			tools: [],
		});
	expect(settings.servers().map(({ id }) => id)).toEqual([
		"id Docs",
		"id Notes",
	]);
});
