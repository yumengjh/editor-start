import { installPlugin, parseMarkdown } from "@yumg/yueditor/core";
import { DOCUMENT_TOOLS, partsOf } from "@yumg/yueditor/edit";
import { describe, expect, it } from "vitest";
import { timetableSchema } from "../../../timetable/src/schema";
import { readMarks, writeMarks } from "../../../todo/src/markdown";
import { taskRules } from "../../../todo/src/rules";
import type { EditorVersion } from "../editor";
import type { DocBlock } from "../types";
import { seesPictures } from "./files";
import type { Desk, Versions } from "./host";
import { cropPicture } from "./pictures";
import type { Sticker, Stickers } from "./stickers";
import { makeTools } from "./tools";

const PNG =
	"iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
const data = (type: string, text: string) =>
	`data:${type};base64,${Buffer.from(text).toString("base64")}`;
const paragraph = (id: string, text: string): DocBlock => ({
	id,
	type: "paragraph",
	props: {},
	content: [{ text }],
});
const attachment = (id: string, name: string, src: string): DocBlock => ({
	id,
	type: "attachment",
	props: { name, src, size: 5 },
});
const parsed = (markdown: string, ids: string[]) =>
	parseMarkdown(markdown).map(
		(block, i) => ({ ...block, id: ids[i] }) as DocBlock,
	);

function open(start: DocBlock[], more: Partial<Desk> = {}) {
	let blocks = start;
	const desk: Desk = {
		blocks: () => blocks,
		document: () => start,
		places: "all",
		held: () => new Set(),
		marks: () => [],
		mark: () => null,
		taken: () => null,
		remark() {},
		unmark: () => [],
		answer() {},
		answerAt: () => "",
		isBound: () => false,
		changes: () => [],
		withdraw: () => [],
		propose(next) {
			blocks = next;
		},
		ask: async () => "",
		askFor: async () => ({ answer: "", allowed: false }),
		sees: true,
		today: () => "2026-12-26",
		...more,
	};
	const tools = makeTools(desk);
	const run = (name: string, args: Record<string, unknown> = {}) => {
		const tool = tools.find((each) => each.name === name);
		if (!tool) throw new Error(`Missing tool ${name}`);
		return tool.run(args, new AbortController().signal);
	};
	const read = async (name: string, args: Record<string, unknown> = {}) =>
		JSON.parse((await run(name, args)).text);
	return {
		names: tools.map(({ name }) => name),
		tools,
		run,
		read,
		text: () => partsOf(blocks).join(""),
		now: () => blocks,
	};
}

const versions = (blocks: Record<string, DocBlock[]>): Versions => ({
	list: async () =>
		Object.keys(blocks).map(
			(id, i): EditorVersion => ({
				id,
				createdAt: Date.UTC(2026, 11, 20 - i),
				kind: i ? "auto" : "manual",
				characters: 3,
				...(i ? { trigger: "idle" } : { name: "初稿" }),
			}),
		),
	blocks: async (id) => blocks[id] ?? null,
	save: async (name, note) => `${name}:${note}`,
});

const sticker = (id: string, name: string, pack = "日常"): Sticker => ({
	id,
	name,
	pack,
	src: `/stickers/${id}.webp`,
});
function packs(all: Sticker[], more: Partial<Stickers> = {}): Stickers {
	return {
		all: async () => all.map((each) => ({ ...each })),
		look: async ({ id }) =>
			id === "gone" ? null : { mime: "image/jpeg", base64: id },
		copy: async ({ src }) => ({ src, ratio: 1.5 }),
		async rename(id, name) {
			for (const each of all) if (each.id === id) each.name = name;
		},
		...more,
	};
}
const picture = (id: string): DocBlock => ({
	id,
	type: "image",
	props: {
		src: `data:image/png;base64,${PNG}`,
		alt: "海边",
		width: 0.5,
		align: "right",
	},
});

it("knows the note as it is by other names than none, and says where there is no file", async () => {
	const { run, read } = open([paragraph("p", "现在的字")], {
		versions: versions({ v: [paragraph("p", "以前的字")] }),
	});
	for (const version of ["latest", "Current", ""])
		expect(JSON.stringify(await read("read_note", { version }))).toContain(
			"现在的字",
		);
	expect(JSON.stringify(await read("read_note", { version: "v" }))).toContain(
		"以前的字",
	);
	expect(await run("read_note", { version: "v9" })).toMatchObject({
		wrong: true,
	});
	expect((await run("get_file", { block: "p" })).text).toContain("only text");
});

describe("pictures and stickers", () => {
	it("cuts a picture where it is, with all that is said about it", async () => {
		const asked: unknown[] = [];
		const { run, now } = open([paragraph("p", "字"), picture("i")], {
			sees: false,
			async crop(src, cut) {
				asked.push([src.length, cut]);
				return { mime: "image/webp", base64: "AAAA" };
			},
		});
		const cut = { left: 10, width: 50, ratio: "1:1", turn: 90 };
		const made = await run("crop_picture", { block: "i", ...cut, why: "x" });
		expect(made.said.key).toBe("cropped");
		// It did not see it, so a person has to look.
		expect(JSON.parse(made.text).note).toContain("ask the user to look");
		expect(asked).toEqual([[expect.any(Number), cut]]);
		expect(now()[1]).toEqual({
			...picture("i"),
			props: { ...picture("i").props, src: "data:image/webp;base64,AAAA" },
		});
		expect(await run("crop_picture", { block: "p", why: "x" })).toMatchObject({
			wrong: true,
		});
	});

	it("cannot cut one outside its places, and says why it could not", async () => {
		const crop = async () => ({ mime: "image/webp", base64: "AAAA" });
		const args = { block: "i", turn: 90, why: "x" };
		const bound = open([paragraph("p", "字"), picture("i")], {
			places: [{ kind: "block", block: "p" }],
			crop,
		});
		expect(await bound.run("crop_picture", args)).toMatchObject({
			said: { key: "outside" },
		});
		const failed = (reason: string, message = "") =>
			cropPicture(
				() => Promise.reject(Object.assign(new Error(message), { reason })),
				"x",
				{},
				new AbortController().signal,
			);
		expect(await failed("cut", "Nothing is left.")).toBe("Nothing is left.");
		expect(await failed("fixed")).toContain("GIF");
		expect(await failed("unreadable")).toContain("another site");
	});

	it("finds stickers by name and pack, and says which have none", async () => {
		const all = [
			sticker("a", "困了"),
			sticker("b", "IMG_2034", "猫"),
			sticker("c", "开心的猫", "猫"),
		];
		const { read } = open([], { stickers: packs(all) });
		expect(await read("list_stickers", { query: "猫 开心" })).toEqual({
			stickers: [{ id: "c", name: "开心的猫", pack: "猫" }],
			total: 1,
		});
		expect(await read("list_stickers", { unnamed: true })).toEqual({
			stickers: [{ id: "b", name: "IMG_2034", pack: "猫", unnamed: true }],
			total: 1,
		});
		expect(await read("list_stickers", { limit: 1, offset: 1 })).toMatchObject({
			total: 3,
			next: 2,
		});
		const { note } = await read("list_stickers", { query: "狗" });
		expect(note).toContain("None of the 3");
	});

	it("looks once, and keeps what it saw as the name", async () => {
		const all = [sticker("a", "困了"), sticker("b", ""), sticker("gone", "")];
		const { run, read } = open([], { stickers: packs(all) });
		const seen = await run("look_at_stickers", { stickers: ["b", "gone"] });
		expect(seen.pictures).toEqual([{ mime: "image/jpeg", base64: "b" }]);
		expect(JSON.parse(seen.text)).toMatchObject({
			stickers: [{ id: "b" }],
			unreadable: ["gone"],
			note: expect.stringContaining("name_stickers"),
		});
		expect(
			await read("name_stickers", {
				names: [
					{ sticker: "a", name: "睡觉" },
					{ sticker: "b", name: " 小猫  打哈欠 " },
					{ sticker: "gone", name: "图片 3" },
					{ sticker: "no", name: "狗" },
				],
			}),
		).toMatchObject({
			named: 1,
			kept: [{ sticker: "a" }, { sticker: "gone" }, { sticker: "no" }],
		});
		expect(all.map(({ name }) => name)).toEqual(["困了", "小猫 打哈欠", ""]);
		expect((await read("list_stickers", { unnamed: true })).total).toBe(1);
	});

	it("says that a model that only reads text cannot look at them", async () => {
		const { run, read } = open([picture("i")], {
			sees: false,
			stickers: packs([sticker("b", "")]),
		});
		for (const [name, args] of [
			["look_at_stickers", { stickers: ["b"] }],
			["get_file", { block: "i" }],
		] as const) {
			const answer = await run(name, args);
			expect(answer.said.key, name).toBe("unseen");
			expect(answer.text, name).toContain("can be chosen");
		}
		expect((await read("list_stickers")).note).toContain("only reads text");
	});

	it("puts one in, as large and where it is wanted", async () => {
		const stickers = packs([sticker("a", "困了")]);
		const { run, now } = open([paragraph("p", "字"), paragraph("q", "尾")], {
			stickers,
		});
		await run("add_sticker", {
			sticker: "a",
			after: "p",
			width: 25,
			place: "free",
			x: 80,
			rotate: 12,
			why: "x",
		});
		expect(now()[1]).toMatchObject({
			type: "sticker",
			props: {
				src: "/stickers/a.webp",
				name: "困了",
				ratio: 1.5,
				width: 0.25,
				place: "free",
				x: 0.8,
				rotate: 12,
			},
		});
		await run("add_sticker", { sticker: "a", why: "x" });
		expect(now()[3].props).toMatchObject({ width: 0.4, place: "line" });
		expect(await run("add_sticker", { sticker: "no", why: "x" })).toMatchObject(
			{ wrong: true },
		);
		// Without a place to keep a name there is no tool for it.
		const { rename: _, ...rest } = stickers;
		expect(open([], { stickers: rest }).names).not.toContain("name_stickers");
		expect(open([]).names.join()).not.toMatch(/sticker|crop/);
	});
});

describe("tools that agents outside have as well", () => {
	it("has to-dos with dates only where the document can keep them", () => {
		expect(open([]).names).not.toContain("add_todos");
		installPlugin({
			name: "todo",
			extend: {
				todo: {
					toMarkdown: writeMarks,
					fromMarkdown: readMarks as never,
					tasks: taskRules as never,
				},
			},
		});
		expect(open([]).names).toContain("add_todos");
	});

	it("has timetables only where the editor has them", () => {
		expect(open([]).names).not.toContain("read_timetable");
		installPlugin({
			name: "timetable",
			blocks: [{ type: "timetable", schema: timetableSchema as never }],
		});
		expect(open([]).names).toContain("read_timetable");
	});

	it("has all of them, with the same arguments, and names no placeholder", () => {
		const { tools } = open([], {
			versions: versions({}),
			stickers: packs([]),
			crop: async () => "",
		});
		for (const [name, { fields, required }] of Object.entries(DOCUMENT_TOOLS)) {
			const tool = tools.find(
				(each) => each.name === name.replace("{document}", "note"),
			);
			const schema = tool?.parameters as {
				properties: Record<string, unknown>;
				required: string[];
			};
			expect(Object.keys(schema.properties), name).toEqual(
				expect.arrayContaining(Object.keys(fields)),
			);
			expect(schema.required, name).toEqual(required);
			expect(JSON.stringify(tool), name).not.toMatch(
				/\{(?:document|documents|rev|folder)\}/,
			);
		}
	});

	it("offers versions only where some are kept", () => {
		const { names, tools } = open([]);
		expect(names.filter((name) => name.endsWith("_version"))).toEqual([]);
		expect(names).not.toContain("list_versions");
		expect(
			JSON.stringify(tools.map(({ parameters }) => parameters)),
		).not.toContain('"version"');
	});

	it("puts other words everywhere, and only looks when asked to", async () => {
		const { run, read, text } = open(
			Array.from({ length: 100 }, (_, i) =>
				paragraph(`p${i}`, i % 2 ? "缓存区" : "说说缓存"),
			),
		);
		const rule = {
			words: [{ from: "缓存", to: "快取" }],
			except: ["缓存区"],
			why: "统一",
		};
		const before = text();
		const found = await read("replace_words", { ...rule, preview: true });
		expect(found).toMatchObject({
			places: 50,
			blocks: 50,
			words: [{ from: "缓存", times: 50 }],
		});
		expect(found.examples[0]).toEqual({ block: "p0", text: "说说[[缓存]]" });
		expect(text()).toBe(before);

		const done = await read("replace_words", rule);
		expect(done.changes).toHaveLength(50);
		expect(text()).toBe(before.replaceAll("说说缓存", "说说快取"));
		const all = await read("replace_words", {
			words: [
				{ from: "快取", to: "缓存" },
				{ from: "缓存", to: "快取" },
			],
			why: "x",
		});
		// Not every one is named, but how many more there are.
		expect([all.changes.length, all.more]).toEqual([60, 40]);

		const none = await run("replace_words", {
			words: [{ from: "没有", to: "x" }],
			why: "x",
		});
		expect(none.text).toContain("None of these words");
		const same = await run("replace_words", {
			words: [{ from: "快取", to: "快取" }],
			why: "x",
			preview: true,
		});
		expect(same.text).toContain("are the same");
	});

	it("looks at the outline, adds to a part of it, and writes all anew", async () => {
		const { run, read, text } = open(
			parsed("# 一\n\n甲\n\n# 二\n\n乙", ["a", "b", "c", "d"]),
		);
		expect(await read("get_outline")).toEqual({
			headings: [
				{ id: "a", level: 1, text: "一", blocks: 2 },
				{ id: "c", level: 1, text: "二", blocks: 2 },
			],
			blocks: 4,
			words: 4,
			characters: 4,
		});
		await run("append_to_note", { section: "a", markdown: "丙", why: "x" });
		expect(text().trim()).toBe("# 一\n\n甲\n\n丙\n\n# 二\n\n乙");
		await run("replace_note", { markdown: "# 一\n\n新", why: "x" });
		expect(text().trim()).toBe("# 一\n\n新");
	});

	it("opens files: pictures to look at, words to read, and says what it cannot", async () => {
		const blocks: DocBlock[] = [
			paragraph("p", "字"),
			{
				id: "i",
				type: "image",
				props: { src: `data:image/png;base64,${PNG}`, alt: "点" },
			},
			attachment("t", "价目.csv", data("text/csv", "名,价\n茶,3")),
			attachment("d", "合同.pdf", data("application/pdf", "%PDF-")),
			attachment("w", "外面.txt", "https://example.com/a.txt"),
		];
		const { run, read } = open(blocks);
		expect((await read("list_files")).files.slice(0, 2)).toEqual([
			{ block: "i", index: 0, kind: "image", alt: "点" },
			{ block: "t", index: 0, kind: "attachment", name: "价目.csv", size: 5 },
		]);
		const picture = await run("get_file", { block: "i" });
		expect(picture.pictures).toEqual([{ mime: "image/png", base64: PNG }]);
		// It is not said twice.
		expect(picture.text).not.toContain(PNG);
		expect(await read("get_file", { block: "t" })).toMatchObject({
			type: "text/csv",
			content: "名,价\n茶,3",
			whole: true,
		});
		expect((await read("get_file", { block: "d" })).note).toContain(
			"cannot be read yet",
		);
		for (const args of [{ block: "w" }, { block: "p" }, { block: "no" }])
			expect(await run("get_file", args)).toMatchObject({ wrong: true });

		const blind = open(blocks, { sees: false });
		const unseen = await blind.run("get_file", { block: "i" });
		expect(unseen.pictures).toBeUndefined();
		expect(unseen.text).toContain("only reads text");
	});

	it("adds a file of words, and none that is too large or none at all", async () => {
		const { run, read, now } = open([paragraph("p", "字")]);
		const svg = '<svg xmlns="http://www.w3.org/2000/svg"/>';
		const file = { name: "图", type: "image/svg+xml", why: "x" };
		expect(await run("add_file", { ...file, text: svg })).not.toHaveProperty(
			"wrong",
			true,
		);
		const [, added] = now();
		expect(added).toMatchObject({ type: "image", props: { alt: "图" } });
		expect((await read("get_file", { block: added.id })).content).toBe(svg);
		await run("add_file", {
			name: "a.csv",
			type: "text/csv",
			text: "a",
			after: "start",
			why: "x",
		});
		expect(now()[0]).toMatchObject({ type: "attachment", props: { size: 1 } });
		for (const wrong of [
			file,
			{ ...file, text: svg, base64: "AAAA" },
			{ ...file, base64: "?" },
			{ ...file, type: "图", text: svg },
			{ ...file, text: "a".repeat((700 << 10) + 1) },
		])
			expect(await run("add_file", wrong)).toMatchObject({ wrong: true });
	});

	it("lists to-dos and changes them, with their dates", async () => {
		const { run, read, text } = open(
			parsed("- [ ] 买菜\n- [x] 交表", ["a", "b"]),
		);
		await run("add_todos", {
			todos: [{ text: "交房租", due: "2026-12-26", important: true }],
			why: "x",
		});
		expect(text()).toContain("- [ ] 交房租 📅 2026-12-26 ⏫");
		const listed = await read("list_todos", { view: "today" });
		expect(listed).toMatchObject({
			today: "2026-12-26",
			total: 1,
			todos: [{ text: "交房租", due: "2026-12-26", important: true }],
		});
		expect((await read("list_todos", { done: true })).todos[0].todo).toBe("b");
		await run("update_todos", {
			todos: [
				{ todo: listed.todos[0].todo, due: "none", important: false },
				{ todo: "a", checked: true, due: "2026-12-30", time: "09:30" },
			],
			why: "x",
		});
		await run("delete_todos", { todos: ["b"], why: "x" });
		expect(text().trim()).toBe(
			"- [x] 买菜 ⏰ 2026-12-30 09:30 📅 2026-12-30\n- [ ] 交房租",
		);
		for (const todo of [{ due: "明天" }, { time: "9 点" }])
			expect(
				await run("update_todos", {
					todos: [{ todo: "a", ...todo }],
					why: "x",
				}),
			).toMatchObject({ wrong: true });
	});

	it("fills in a timetable, reads what there is on a day, and changes a part", async () => {
		const { names, run, read, now } = open([paragraph("a", "课")]);
		expect(names).toContain("update_timetable");
		expect((await read("read_timetable")).found).toEqual([]);
		const time = { day: 6, from: 1, to: 2, place: "A201" };
		const math = { name: "高等数学", teacher: "张老师", times: [time] };
		const why = "x";
		expect(await run("update_timetable", { add: [math], why })).toMatchObject({
			wrong: true,
			text: expect.stringContaining("set_timetable"),
		});
		await run("set_timetable", { start: "2026-12-21", courses: [math], why });
		const [, table] = now();
		expect(table).toMatchObject({ type: "timetable", props: { weeks: 18 } });
		// The 26th is a Saturday.
		const { found, today } = await read("read_timetable", {
			day: "2026-12-26",
		});
		expect(today).toBe("2026-12-26");
		expect(found).toMatchObject([
			{
				block: table.id,
				this_week: 1,
				week: 1,
				lessons: [{ name: "高等数学", time: "08:00-09:40", place: "A201" }],
			},
		]);
		const clash = { name: "英语", times: [{ day: 6, from: 2 }] };
		const refused = await run("update_timetable", { add: [clash], why });
		expect(refused).toMatchObject({ wrong: true });
		expect(refused.text).toMatch(/英语.*高等数学/);
		expect(now()[1]).toBe(table);
		await run("update_timetable", {
			block: table.id,
			change: [{ course: "c1", teacher: "none", times: [{ ...time, day: 5 }] }],
			why,
		});
		expect(now()[1]).toMatchObject({
			id: table.id,
			props: { courses: [{ id: "c1", name: "高等数学", times: [{ day: 5 }] }] },
		});
		expect(now()[1].props.courses).not.toHaveProperty("0.teacher");
		await run("set_timetable", {
			new: true,
			after: "a",
			courses: [clash],
			why,
		});
		expect(now().map(({ type }) => type)).toEqual([
			"paragraph",
			"timetable",
			"timetable",
		]);
		expect(
			(await run("update_timetable", { remove: ["c1"], why })).text,
		).toContain("There are 2 here");
	});

	it("reads, compares, keeps and restores versions", async () => {
		const [a, b, c] = ["a", "b", "c"].map((id) => paragraph(id, `旧${id}`));
		const now = [paragraph("a", "新a"), b, paragraph("d", "新d")];
		const { run, read, text } = open(now, {
			versions: versions({ v2: [a, b, c], v1: [] }),
		});
		expect((await read("list_versions", { limit: 1 })).versions).toEqual([
			{
				id: "v2",
				time: "2026-12-20T00:00:00.000Z",
				automatic: false,
				characters: 3,
				name: "初稿",
			},
		]);
		expect(
			(await read("read_note", { version: "v2" })).blocks[2],
		).toMatchObject({ id: "c", markdown: "旧c" });
		const { changes } = await read("compare_versions", { before: "v2" });
		expect(changes).toEqual(
			expect.arrayContaining([
				{ id: "a", kind: "changed", before: "旧a", after: "新a" },
				{ id: "c", kind: "removed", before: "旧c" },
				{ id: "d", kind: "added", after: "新d" },
			]),
		);
		expect(await read("save_version", { name: "定稿", note: "改前" })).toEqual({
			version: "定稿:改前",
		});
		await run("restore_version", { version: "v2", blocks: ["a"], why: "x" });
		expect(text().trim()).toBe("旧a\n\n旧b\n\n新d");
		await run("restore_version", { version: "v2", why: "x" });
		expect(text().trim()).toBe("旧a\n\n旧b\n\n旧c");
		expect(
			await run("restore_version", { version: "v2", why: "x" }),
		).toMatchObject({ wrong: true });
		expect(await run("read_note", { version: "no" })).toMatchObject({
			wrong: true,
		});
	});

	it("keeps a restored version inside its places", async () => {
		const was = [paragraph("a", "旧a"), paragraph("b", "旧b")];
		const { run } = open([paragraph("a", "新a"), paragraph("b", "新b")], {
			places: [{ kind: "block", block: "a" }],
			versions: versions({ v: was }),
		});
		expect(
			await run("restore_version", { version: "v", why: "x" }),
		).toMatchObject({ wrong: true, said: { key: "outside" } });
		expect(
			await run("restore_version", { version: "v", blocks: ["a"], why: "x" }),
		).not.toHaveProperty("wrong", true);
	});

	it("knows which models can look at pictures", () => {
		const sees = (
			model: string,
			format: "openai" | "responses" | "anthropic" | "gemini" = "openai",
		) => seesPictures({ format, model } as Parameters<typeof seesPictures>[0]);
		for (const model of [
			"gpt-5",
			"openai/gpt-4o-mini",
			"Qwen/Qwen3-VL-32B",
			"glm-4.5v",
		])
			expect(sees(model), model).toBe(true);
		for (const model of [
			"deepseek-chat",
			"glm-4.6",
			"qwen3-max",
			"o3-mini",
			"gpt-4",
		])
			expect(sees(model), model).toBe(false);
		// The user knows better.
		const said = (model: string, sees: boolean) =>
			seesPictures({ format: "openai", model, sees } as Parameters<
				typeof seesPictures
			>[0]);
		expect([said("glm-4.6", true), said("gpt-5", false)]).toEqual([
			true,
			false,
		]);
		expect(sees("claude-opus-5-6", "anthropic")).toBe(true);
		expect(sees("deepseek-chat", "anthropic")).toBe(false);
		expect(sees("gemini-3-pro", "gemini")).toBe(true);
	});
});
