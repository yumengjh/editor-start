import { createEditorStorage, memoryDriver } from "@yumg/yueditor/storage";
import { expect, describe as group, it } from "vitest";
import type { Storage } from "./editor";
import {
	describe,
	find,
	forgetPlaces,
	MOST,
	readKept,
	readOwn,
	recordsOf,
	sayWhere,
	writeOwn,
} from "./kept";

const ids = (...list: string[]) =>
	list.map((id) => ({ id, type: "paragraph", props: {} }));
const long = ids(..."abcdefghij");
const kept = (block: string, part = 0.5) => {
	const found = describe(long, { block, part });
	if (!found) throw new Error(block);
	return found;
};

/** Without `localStorage`, which a test in Node does not have. */
function storage(): Storage {
	const device = new Map<string, string>();
	return {
		...createEditorStorage(memoryDriver()),
		device: {
			get: (key: string) => JSON.parse(device.get(key) ?? "null"),
			set: (key: string, value: unknown) =>
				void (value === null
					? device.delete(key)
					: device.set(key, JSON.stringify(value))),
		},
	} as unknown as Storage;
}

group("a place in a document that has changed since", () => {
	it("is where it was, also when much was put in before it", () => {
		expect(find([...ids("x", "y"), ...long], kept("e"))).toEqual({
			block: "e",
			part: 0.5,
		});
	});
	it("is the end of the nearest one before it that is still there", () => {
		const less = long.filter(({ id }) => !"de".includes(id));
		expect(find(less, kept("e"))).toEqual({ block: "c", part: 1 });
	});
	it("goes by share when none of them is there, as in Markdown read again", () => {
		expect(find(ids(..."0123456789"), kept("e"))).toEqual({
			block: "4",
			part: 0.5,
		});
		expect(find(ids(..."01234567"), kept("e"))).toEqual({
			block: "3",
			part: 0,
		});
	});
	it("is nowhere while the document is not loaded", () => {
		expect(find(ids("new"), kept("e"))).toBeNull();
		expect(find([], kept("e"))).toBeNull();
	});
	it("does not trust what is stored", () => {
		for (const broken of [
			null,
			3,
			"e",
			{},
			{ block: "e" },
			{ block: 1, part: 0 },
		])
			expect(readKept(broken)).toBeNull();
		expect(readKept({ block: "e", part: 7 })).toEqual({
			block: "e",
			part: 1,
			before: [],
			index: 0,
			of: 0,
		});
	});
});

group("what is remembered", () => {
	it("is of the documents read last, and one at a time can go", () => {
		const store = storage();
		for (let i = 0; i < MOST + 5; i++) writeOwn(store, `d${i}`, kept("c"));
		expect(readOwn(store, "d4")).toBeNull();
		expect(readOwn(store, "d5")).toMatchObject({ block: "c", part: 0.5 });
		writeOwn(store, "d9", null);
		expect(readOwn(store, "d9")).toBeNull();
		expect(readOwn(store, "d10")).not.toBeNull();
	});
	it("goes when it is turned off, and what others keep stays", async () => {
		const store = storage();
		writeOwn(store, "a", kept("c"));
		const records = recordsOf(store, "a");
		const mine = store.device.get("yueplace:device");
		expect(mine).toBeNull();
		await forgetPlaces(store, "device");
		const me = store.device.get("yueplace:device") as string;
		await records.put({ key: me, value: kept("c") });
		await records.put({ key: "other", value: kept("d") });
		await forgetPlaces(store, "all");
		expect((await records.all()).length).toBe(2);
		await forgetPlaces(store, "device");
		expect((await records.all()).map(({ key }) => key)).toEqual(["other"]);
		expect(readOwn(store, "a")).not.toBeNull();
		writeOwn(store, "b", kept("c"));
		await forgetPlaces(store, "off", (doc) => doc !== "b");
		expect(readOwn(store, "b")).not.toBeNull();
		expect(readOwn(store, "a")).toBeNull();
		expect((await records.all()).map(({ key }) => key)).toEqual(["other"]);
	});
});

group("the hint", () => {
	const heading = (id: string, text: string) => ({
		id,
		type: "heading",
		props: { level: 2 },
		content: [{ text }],
	});
	const t = (key: string, vars?: Record<string, string>) =>
		`${key} ${Object.values(vars ?? {})}`;
	const say = (block: string, part = 0) =>
		sayWhere(
			{
				t,
				getBlocks: () => [
					heading("title", "书名"),
					...ids("a", "b"),
					heading("h", "第一章"),
					...ids("c", "d"),
				],
			},
			{ block, part },
		);
	it("says under which heading, and how far down where there is only the title", () => {
		expect(say("d")).toBe("place.heading 第一章");
		expect(say("b")).toBe("place.percent 33");
	});
	it("says the next one where only the end of the last is at the top", () => {
		expect(say("b", 0.9)).toBe("place.heading 第一章");
	});
});
