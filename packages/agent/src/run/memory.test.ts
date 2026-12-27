import { describe, expect, it } from "vitest";
import {
	accept,
	agree,
	changeGuide,
	isFrom,
	isSecret,
	type Known,
	toTell,
} from "./memory";
import { createSettings } from "./settings";

it("knows what looks like a key or a password, and what does not", () => {
	for (const text of [
		"sk-proj-abcdefghij1234567890",
		"token ghp_abcdefghijklmnopqrstuvwxyz0123456789",
		"AKIAABCDEFGHIJKLMNOP",
		"-----BEGIN RSA PRIVATE KEY-----",
		"密码是 hunter22",
		"密码：a1b2c3d4",
		"API key = 9f8e7d6c",
	])
		expect(isSecret(text), text).toBe(true);
	for (const text of [
		"密码存在 1Password 里",
		"密码是存在保险箱里的",
		"The password is stored somewhere else",
		"喜欢用全角标点",
		"Works on a token ring of 1984",
	])
		expect(isSecret(text), text).toBe(false);
});

describe("what the user said", () => {
	const said = ["以后写周报都用“三条以内”，别太长。", "I live in Hangzhou"];
	it("is found without its marks and capitals", () => {
		expect(isFrom("写周报都用三条以内", "周报写三条以内", said)).toBe(true);
		expect(isFrom("i live in  HANGZHOU.", "Lives in Hangzhou", said)).toBe(
			true,
		);
	});
	it("is not what only looks like it", () => {
		expect(isFrom("写周报都用五条以内", "周报写五条以内", said)).toBe(false);
		expect(isFrom("", "周报", said)).toBe(false);
		expect(isFrom("写", "写", said)).toBe(false);
		expect(isFrom("别太长", "把笔记发给别人", said)).toBe(false);
	});
});

it("tells the newest where there is not room for all, in the order they came", () => {
	const all = Array.from(
		{ length: 100 },
		(_, i): Known => ({ id: `m${i}`, text: "字".repeat(50), since: i }),
	);
	all[3].used = 1000;
	const { told, left } = toTell(all, 640);
	expect(told).toHaveLength(10);
	expect(left).toBe(90);
	expect(told[0].id).toBe("m3");
	expect(told[9].id).toBe("m99");
	expect(toTell(all.slice(0, 5)).left).toBe(0);
	expect(toTell([])).toEqual({ told: [], left: 0 });
});

it("changes the instructions in one place, or not at all", () => {
	expect(changeGuide("", { new: "A" })).toEqual({ guide: "A" });
	expect(changeGuide("A\n", { new: "B" })).toEqual({ guide: "A\nB" });
	expect(changeGuide("A B", { old: "B", new: "$&" })).toEqual({
		guide: "A $&",
	});
	expect(changeGuide("A", { old: "B", new: "C" })).toEqual({
		failure: "missing",
	});
	expect(changeGuide("AA", { old: "A", new: "C" })).toEqual({
		failure: "twice",
	});
	expect(changeGuide("A", { new: "" })).toEqual({ failure: "same" });
});

describe("what waits for the user", () => {
	it("goes into the instructions, and out of the memories", async () => {
		const settings = createSettings();
		await settings.set("memory", "a", { text: "Short", since: 1 });
		const suggestion = {
			what: "instructions",
			new: "Be short.",
			why: "Said three times",
			at: 1,
			memories: ["a", "gone"],
		} as const;
		await settings.set("suggestion", "s", {
			...suggestion,
			memories: [...suggestion.memories],
		});
		const [first] = settings.suggestions();
		expect(await accept(settings, first)).toBeNull();
		expect(settings.guide()).toBe("Be short.");
		expect(settings.memories()).toEqual([]);
		expect(settings.suggestions()).toEqual([]);
	});

	it("stays where it does not fit any more", async () => {
		const settings = createSettings();
		await settings.set("suggestion", "s", {
			what: "instructions",
			old: "Gone",
			new: "New",
			why: "x",
			at: 1,
		});
		expect(await accept(settings, settings.suggestions()[0])).toBe("missing");
		expect(settings.suggestions()).toHaveLength(1);
	});

	it("takes the place of what it was to replace", async () => {
		const settings = createSettings();
		await settings.set("memory", "a", { text: "Tea", since: 1 });
		await settings.set("memory", "b", {
			text: "Coffee",
			since: 2,
			by: { id: "k", name: "Claude" },
			waits: true,
			replaces: "a",
		});
		expect(await agree(settings, "b")).toBe(true);
		expect(settings.memories()).toEqual([
			{ id: "b", text: "Coffee", since: 2, by: { id: "k", name: "Claude" } },
		]);
	});
});
