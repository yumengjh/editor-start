import { afterEach, expect, it, vi } from "vitest";
import { device } from "./device";
import {
	type Change,
	createEditorStorage,
	memoryDriver,
	type StorageDriver,
	type StoredRecord,
} from "./storage";

afterEach(() => {
	vi.useRealTimers();
	vi.unstubAllGlobals();
});

const values = (entries: { key: string; value: unknown }[]) =>
	entries.map(({ key, value }) => [key, value]);

it("keeps what belongs to a document apart from the rest", async () => {
	const storage = createEditorStorage(memoryDriver());
	const one = storage.collection<string>("notes/marks", { doc: "one" });
	const two = storage.collection<string>("notes/marks", { doc: "two" });
	const all = storage.collection<string>("notes/marks");
	await one.put({ key: "b", value: "B" }, { key: "a", value: "A" });
	await two.put({ key: "a", value: "other" });
	expect(values(await one.all())).toEqual([
		["a", "A"],
		["b", "B"],
	]);
	expect(await two.get("a")).toBe("other");
	expect(await all.all()).toEqual([]);
	await one.remove("a", "not there");
	expect(await one.get("a")).toBeNull();

	await all.put({ key: "a", value: "stays" });
	await storage.forgetDocument("one");
	// Not all of those that belong to none.
	await storage.forgetDocument("");
	expect(await one.all()).toEqual([]);
	expect(await two.get("a")).toBe("other");
	expect(await all.get("a")).toBe("stays");
});

it("takes only names that say whose it is", () => {
	const storage = createEditorStorage(memoryDriver());
	for (const name of ["marks", "agent/", "/marks", "a/b/c", ""])
		expect(() => storage.collection(name)).toThrow();
});

it("leaves out what it cannot read, and does not remove it", async () => {
	const storage = createEditorStorage(memoryDriver());
	await storage
		.collection<unknown>("a/things")
		.put({ key: "old", value: 1 }, { key: "broken", value: "?" });
	const things = storage.collection<{ n: number }>("a/things", {
		read: (value) => (typeof value === "number" ? { n: value } : null),
	});
	expect(values(await things.all())).toEqual([["old", { n: 1 }]]);
	expect(await storage.records()).toHaveLength(2);
});

it("tells the others of a change, not the one that made it", async () => {
	const storage = createEditorStorage(memoryDriver());
	const [mine, theirs, elsewhere] = [undefined, undefined, "doc"].map((doc) =>
		storage.collection<string>("a/things", { doc }),
	);
	const heard: [string, Change<string>[]][] = [];
	mine.subscribe((changes) => heard.push(["mine", changes]));
	const stop = theirs.subscribe((changes) => heard.push(["theirs", changes]));
	elsewhere.subscribe((changes) => heard.push(["elsewhere", changes]));
	await mine.put({ key: "a", value: "A", at: 5 });
	expect(heard).toEqual([["theirs", [{ key: "a", value: "A", at: 5 }]]]);
	stop();
	await mine.remove("a");
	expect(heard).toHaveLength(1);
});

it("dates a change after what is known, also when the clock was ahead", async () => {
	vi.useFakeTimers({ now: 1000 });
	const storage = createEditorStorage(memoryDriver());
	const things = storage.collection<string>("a/things");
	await things.put({ key: "a", value: "from tomorrow", at: 9000 });
	await things.put({ key: "a", value: "now" });
	expect((await things.all())[0]).toEqual({ key: "a", value: "now", at: 9001 });
	// Another one has to read it first.
	const others = storage.collection<string>("a/things");
	await others.all();
	const heard = vi.fn();
	things.subscribe(heard);
	await others.remove("a");
	expect(heard).toHaveBeenCalledWith([{ key: "a", value: null, at: 9002 }]);
});

it("gives secrets only to who asks for them", async () => {
	const storage = createEditorStorage(memoryDriver());
	const heard: StoredRecord[] = [];
	storage.subscribe((records) => heard.push(...records));
	const keys = storage.collection<string>("a/keys", { secret: true });
	await keys.put({ key: "k", value: "sk-1" });
	await storage.collection("a/things").put({ key: "t", value: 1 });
	expect(heard.map(({ name }) => name)).toEqual(["a/things"]);
	expect((await storage.records()).map(({ name }) => name)).toEqual([
		"a/things",
	]);
	expect(await storage.records({ secrets: true })).toHaveLength(2);
	expect(await storage.records({ name: "a/keys" })).toEqual([]);
	await keys.remove("k");
	expect(heard).toHaveLength(1);
});

it("comes back from a backup, and the later one counts", async () => {
	vi.useFakeTimers({ now: 1000 });
	const from = createEditorStorage(memoryDriver());
	const things = from.collection<unknown>("a/things", { doc: "d" });
	await things.put({ key: "a", value: { n: 1 } }, { key: "b", value: "old" });
	const backup = JSON.parse(JSON.stringify(await from.records()));

	const to = createEditorStorage(memoryDriver());
	const there = to.collection<unknown>("a/things", { doc: "d" });
	await there.put({ key: "b", value: "newer", at: 2000 });
	const heard = vi.fn();
	there.subscribe(heard);
	expect(await to.merge(backup)).toHaveLength(1);
	expect(values(await there.all())).toEqual([
		["a", { n: 1 }],
		["b", "newer"],
	]);
	expect(heard).toHaveBeenCalledTimes(1);
	// The same once more changes nothing.
	expect(await to.merge(backup)).toEqual([]);

	const [record] = backup as StoredRecord[];
	const gone = { ...record, key: "b", value: null };
	expect(await to.merge([{ ...gone, at: 1500 }])).toEqual([]);
	expect(await to.merge([{ ...gone, at: 2500 }])).toHaveLength(1);
	expect(await there.get("b")).toBeNull();
	// Nothing to remove.
	expect(await to.merge([{ ...gone, key: "never", at: 1 }])).toEqual([]);
});

it("comes to the same whichever side has it first, at the same time", async () => {
	const record = (value: string): StoredRecord => ({
		name: "a/things",
		doc: "",
		key: "k",
		at: 1,
		value,
	});
	const ends = await Promise.all(
		[
			["x", "y"],
			["y", "x"],
		].map(async (order) => {
			const storage = createEditorStorage(memoryDriver());
			for (const value of order) await storage.merge([record(value)]);
			return storage.collection("a/things").get("k");
		}),
	);
	expect(ends).toEqual(["y", "y"]);
});

it("passes on what a driver says, and says so when it refuses", async () => {
	const memory = memoryDriver();
	let tell: ((records: StoredRecord[]) => void) | undefined;
	const driver: StorageDriver = {
		...memory,
		subscribe(listener) {
			tell = listener;
			return () => {
				tell = undefined;
			};
		},
	};
	const storage = createEditorStorage(driver);
	const things = storage.collection<string>("a/things");
	const heard = vi.fn();
	const stop = things.subscribe(heard);
	tell?.([{ name: "a/things", doc: "", key: "k", at: 1, value: "from a tab" }]);
	tell?.([{ name: "a/others", doc: "", key: "k", at: 1, value: "no" }]);
	expect(heard.mock.calls).toEqual([
		[[{ key: "k", at: 1, value: "from a tab" }]],
	]);
	stop();
	expect(tell).toBeUndefined();

	driver.write = async () => {
		throw new Error("Full");
	};
	things.subscribe(heard);
	await expect(things.put({ key: "k", value: "x" })).rejects.toThrow("Full");
	expect(heard).toHaveBeenCalledTimes(1);
});

it("remembers small things, and does without where that is not allowed", () => {
	const data = new Map([
		["plain", "k3x9"],
		["json", '{"a":1}'],
	]);
	vi.stubGlobal("localStorage", {
		getItem: (key: string) => data.get(key) ?? null,
		setItem: (key: string, value: string) => data.set(key, value),
		removeItem: (key: string) => data.delete(key),
	});
	expect(device.get("json")).toEqual({ a: 1 });
	// Written before all of it was JSON.
	expect(device.get("plain")).toBe("k3x9");
	expect(device.get("none")).toBeNull();
	device.set("json", [1]);
	expect(data.get("json")).toBe("[1]");
	device.set("json", null);
	expect(data.has("json")).toBe(false);

	const blocked = () => {
		throw new Error("Blocked");
	};
	vi.stubGlobal("localStorage", { getItem: blocked, setItem: blocked });
	expect(device.get("json")).toBeNull();
	device.set("json", 1);
});
