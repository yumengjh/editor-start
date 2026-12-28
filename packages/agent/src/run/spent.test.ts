import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
	browserSettings,
	createSettings,
	type Item,
	type SettingStore,
} from "./settings";
import { createSpent as create, dayOf, daysBefore } from "./spent";
import type { Connection, Cost, Usage } from "./types";

const connection: Connection = {
	id: "c",
	service: "openrouter",
	name: "OpenRouter",
	format: "openai",
	url: "https://openrouter.ai/api/v1",
	key: "secret",
	model: "someone/with-a-name-that-is-very-long".repeat(4),
};
const cost = (total: number, currency = "USD"): Cost => ({
	currency,
	total,
	read: total,
	cached: 0,
	stored: 0,
	wrote: 0,
});
const usage = (read: number, more: Partial<Usage> = {}): Usage => ({
	read,
	wrote: 1,
	...more,
});
const TODAY = "2026-12-27";
const today = () => TODAY;
/** As the editor's: see packages/folio/src/storage/device.ts. */
const device = {
	get: (key: string): unknown => data[key] ?? null,
	set(key: string, value: unknown) {
		data[key] = String(value);
	},
};
const createSpent = (
	settings: Parameters<typeof create>[0],
	now: () => string,
) => create(settings, now, device);

let data: Record<string, string>;
beforeEach(() => {
	vi.useFakeTimers();
	vi.spyOn(console, "error").mockImplementation(() => {});
	data = Object.create({
		getItem: (key: string) => (Object.hasOwn(data, key) ? data[key] : null),
		setItem(key: string, value: string) {
			data[key] = value;
		},
		removeItem(key: string) {
			delete data[key];
		},
	});
	vi.stubGlobal("localStorage", data);
});
afterEach(() => {
	vi.useRealTimers();
	vi.restoreAllMocks();
	vi.unstubAllGlobals();
});

it("writes what comes one after the other once, and sums it", async () => {
	const settings = createSettings();
	const set = vi.spyOn(settings, "set");
	const spent = createSpent(settings, today);
	const add = (read: number) =>
		spent.add({
			connection,
			purpose: "chat",
			usage: usage(read, { first: 9, ms: 10, cost: cost(1) }),
		});
	add(1);
	add(2);
	expect(set).not.toHaveBeenCalled();
	// It is known at once.
	expect(spent.list()).toHaveLength(1);
	await vi.advanceTimersByTimeAsync(1100);
	expect(set).toHaveBeenCalledTimes(1);
	add(4);
	await vi.advanceTimersByTimeAsync(1100);
	expect(settings.spent()).toEqual([
		{
			id: expect.any(String),
			day: TODAY,
			service: "openrouter",
			name: "OpenRouter",
			model: connection.model,
			purpose: "chat",
			usage: { read: 7, wrote: 3, asks: 3, ms: 30, cost: cost(3) },
		},
	]);
	expect(JSON.stringify(settings.spent())).not.toContain("secret");
	// "spent:" and this are an id in a library.
	expect(settings.spent()[0].id.length).toBeLessThan(100);
	spent.end();
});

it("keeps apart what is not the same, also what it is paid with", async () => {
	const settings = createSettings();
	const spent = createSpent(settings, today);
	const add = (more: Partial<Connection>, its = usage(1)) =>
		spent.add({
			connection: { ...connection, ...more },
			purpose: "chat",
			usage: its,
		});
	add({});
	add({ model: "other" });
	add({ service: "custom", name: "a.test" });
	add({ service: "custom", name: "b.test" });
	add({}, usage(1, { cost: cost(1) }));
	add({}, usage(1, { cost: cost(1, "CNY") }));
	spent.add({ connection, purpose: "card", usage: usage(1) });
	spent.end();
	expect(settings.spent()).toHaveLength(7);
});

it("counts for each device by itself", async () => {
	const kept: Item[] = [];
	const store: SettingStore = {
		load: () => kept,
		put: (item) => void kept.push(item),
	};
	for (const device of ["aaaaaaaaaa", "bbbbbbbbbb"]) {
		data["yueditor.agent.device"] = device;
		const spent = createSpent(createSettings(store), today);
		spent.add({ connection, purpose: "chat", usage: usage(1) });
		spent.end();
	}
	expect(createSettings(store).spent()).toHaveLength(2);
});

it("counts all of two documents in one page", async () => {
	const all = [1, 2].map(() => {
		const settings = createSettings(browserSettings());
		return { settings, spent: createSpent(settings, today) };
	});
	for (const { spent } of all)
		spent.add({ connection, purpose: "chat", usage: usage(5) });
	await vi.advanceTimersByTimeAsync(1100);
	for (const { settings, spent } of all) {
		expect(settings.spent().map(({ usage }) => usage.read)).toEqual([10]);
		spent.end();
		settings.end();
	}
});

it("does not write over what is still being loaded", async () => {
	const first = createSettings();
	const before = createSpent(first, today);
	before.add({ connection, purpose: "chat", usage: usage(5) });
	before.end();
	const [{ id, ...value }] = first.spent();
	const loaded = Promise.withResolvers<Item[]>();
	const settings = createSettings({ load: () => loaded.promise, put() {} });
	const spent = createSpent(settings, today);
	spent.add({ connection, purpose: "chat", usage: usage(1) });
	await vi.advanceTimersByTimeAsync(5000);
	expect(settings.spent()).toEqual([]);
	loaded.resolve([{ kind: "spent", id, at: 1, value }]);
	await vi.advanceTimersByTimeAsync(1100);
	expect(settings.spent().map(({ usage }) => usage.read)).toEqual([6]);
	spent.end();
});

it("goes on where there is no room, and catches up", async () => {
	const put = vi.fn<SettingStore["put"]>(() => {
		throw new Error("Full");
	});
	const settings = createSettings({ load: () => [], put });
	const spent = createSpent(settings, today);
	const add = () => spent.add({ connection, purpose: "chat", usage: usage(1) });
	add();
	await vi.advanceTimersByTimeAsync(1100);
	expect(settings.spent()).toEqual([]);
	expect(spent.list()).toHaveLength(1);
	put.mockImplementation(() => {});
	add();
	await vi.advanceTimersByTimeAsync(1100);
	expect(settings.spent().map(({ usage }) => usage.read)).toEqual([2]);
	expect(spent.list()).toHaveLength(1);
	spent.end();
});

it("works where storage is blocked", () => {
	const blocked = () => {
		throw new Error("Blocked");
	};
	vi.stubGlobal("localStorage", new Proxy({}, { get: blocked }));
	const settings = createSettings();
	const spent = createSpent(settings, today);
	spent.add({ connection, purpose: "chat", usage: usage(1) });
	spent.end();
	expect(settings.spent()).toHaveLength(1);
});

it("lists since a day, and drops what is very old", async () => {
	const settings = createSettings();
	for (const day of [
		daysBefore(TODAY, 401),
		daysBefore(TODAY, 400),
		"2026-12-20",
	])
		await settings.set("spent", day, {
			day,
			service: "a",
			name: "A",
			model: "m",
			purpose: "chat",
			usage: usage(1),
		});
	const spent = createSpent(settings, today);
	expect(spent.list("2026-12-20")).toHaveLength(1);
	expect(spent.list("2026-12-21")).toHaveLength(0);
	expect(spent.list()).toHaveLength(3);
	spent.add({ connection, purpose: "memory", usage: usage(1) });
	spent.end();
	expect(
		settings
			.spent()
			.map(({ day }) => day)
			.sort(),
	).toEqual([daysBefore(TODAY, 400), "2026-12-20", TODAY]);
});

it("knows days, also over the end of a year", () => {
	expect(dayOf(new Date(2026, 0, 5, 23, 59))).toBe("2026-01-05");
	expect(daysBefore("2027-01-01", 1)).toBe("2026-12-31");
	expect(daysBefore("2026-12-27", 0)).toBe("2026-12-27");
});
