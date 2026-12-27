import { strToU8, unzipSync, zipSync } from "fflate";
import { describe, expect, it } from "vitest";
import type { Skill } from "./settings";
import {
	fieldsOf,
	packSkill,
	parted,
	readPackages,
	readSkill,
	skillsIn,
	type Trouble,
	writeSkill,
} from "./skills";

const source = (
	fields: Record<string, string> = {},
	body = "First, look at it.",
) =>
	`---\n${Object.entries({
		name: "tidy-notes",
		description: "Puts notes in order.",
		...fields,
	})
		.map(([key, value]) => `${key}: ${value}`)
		.join("\n")}\n---\n\n${body}\n`;
const keyOf = (found: Skill | Trouble) => ("key" in found ? found.key : "ok");
const raw = (path: string, text: string | Uint8Array = "words") => ({
	path,
	bytes: typeof text === "string" ? strToU8(text) : text,
});
const file = (name: string, bytes: string | Uint8Array, path = "") => {
	const made = new File(
		[typeof bytes === "string" ? bytes : new Uint8Array(bytes)],
		name,
	);
	Object.defineProperty(made, "webkitRelativePath", { value: path });
	return made;
};
const zip = (files: Record<string, string | Uint8Array>) =>
	zipSync(
		Object.fromEntries(
			Object.entries(files).map(([path, text]) => [
				path,
				typeof text === "string" ? strToU8(text) : text,
			]),
		),
	);

describe("fieldsOf", () => {
	it.each([
		["a: plain words", "plain words"],
		["a: Use this: when it is asked for", "Use this: when it is asked for"],
		["a: words # a comment", "words"],
		["a: C#", "C#"],
		['a: "quoted: \\"words\\" # here"', 'quoted: "words" # here'],
		['a: "quoted" # a comment', "quoted"],
		["a: 'it''s # here'", "it's # here"],
		["a: 'quoted' # a comment", "quoted"],
		["a: one\n  two\n  three", "one two three"],
		["a:\n  one\n  two: three", undefined],
		["a: >\n  one\n  two\n\n  three", "one two\nthree"],
		["a: >-\n  one\n  two\n", "one two"],
		["a: |\n  one\n    two\n  three", "one\n  two\nthree"],
		["a: |2-  # a comment\n  one", "one"],
		["a:\n  - one\n  - 'two'", "one two"],
		["a:", ""],
		["# a: no\nb: 1\na: yes", "yes"],
		["a: one\r\nb: two", "one"],
	])("reads %j", (text, value) => {
		const found = fieldsOf(text).a;
		if (value === undefined) expect(typeof found).toBe("object");
		else expect(found).toBe(value);
	});

	it("reads fields within a field", () => {
		expect(
			fieldsOf(
				'metadata:\n  author: example # who\n  version: "1.0"\n\n  # no\n  site: https://a.test\nname: x',
			),
		).toEqual({
			metadata: { author: "example", version: "1.0", site: "https://a.test" },
			name: "x",
		});
	});
});

it("tells fields and words apart, also with lines within the words", () => {
	expect(
		parted("\uFEFF---\r\nname: x\r\n---\r\n\r\nOne\n\n---\n\nTwo\n"),
	).toEqual({ fields: { name: "x" }, body: "One\n\n---\n\nTwo" });
	expect(parted("---\nname: x\n---")).toEqual({
		fields: { name: "x" },
		body: "",
	});
	for (const none of ["", "# Title", "---\nname: x\n", "\n---\nname: x\n---\n"])
		expect(parted(none)).toBeNull();
});

describe("readSkill", () => {
	it("takes over all fields of the format", () => {
		expect(
			readSkill(
				source({
					license: "MIT",
					compatibility: "Needs a browser",
					"allowed-tools": "Read Write",
					metadata: "\n  author: example",
				}),
				[{ path: "a.md", text: "A" }],
				"tidy-notes",
			),
		).toEqual({
			name: "tidy-notes",
			description: "Puts notes in order.",
			license: "MIT",
			compatibility: "Needs a browser",
			allowedTools: "Read Write",
			metadata: { author: "example" },
			body: "First, look at it.",
			files: [{ path: "a.md", text: "A" }],
			auto: true,
		});
		expect(
			readSkill(source({ "disable-model-invocation": "true" }), []),
		).toMatchObject({ auto: false });
	});

	it.each([
		["a", "ok"],
		["a1-b2", "ok"],
		["2024", "ok"],
		["a".repeat(64), "ok"],
		["a".repeat(65), "badName"],
		["Tidy", "badName"],
		["tidy_notes", "badName"],
		["tidy notes", "badName"],
		["-tidy", "badName"],
		["tidy-", "badName"],
		["tidy--notes", "badName"],
		["整理", "badName"],
		["../tidy", "badName"],
		['""', "noName"],
	])("takes %j as a name: %s", (name, key) => {
		expect(keyOf(readSkill(source({ name }), []))).toBe(key);
	});

	it.each([
		[{ description: "x".repeat(1024) }, "ok"],
		[{ description: "x".repeat(1025) }, "longDescription"],
		[{ description: '" "' }, "noDescription"],
		[{ compatibility: "x".repeat(500) }, "ok"],
		[{ compatibility: "x".repeat(501) }, "longCompatibility"],
	])("keeps to the lengths of the format, case %#", (fields, key) => {
		expect(keyOf(readSkill(source(fields), []))).toBe(key);
	});

	it("says what else is wrong, and with which one", () => {
		expect(readSkill("# Title", [], "tidy")).toEqual({
			key: "noFields",
			from: "tidy",
		});
		expect(readSkill(source(), [], "other")).toEqual({
			key: "otherName",
			from: "other",
			vars: { name: "tidy-notes", folder: "other" },
		});
		expect(readSkill(source({}, ""), [])).toEqual({
			key: "noBody",
			from: "SKILL.md",
		});
		const files = Array.from({ length: 3 }, (_, i) => ({
			path: `${i}.md`,
			text: "x".repeat(170_000),
		}));
		expect(keyOf(readSkill(source(), files))).toBe("tooLarge");
		expect(keyOf(readSkill(source(), files.slice(1)))).toBe("ok");
	});
});

describe("skillsIn", () => {
	it("finds each folder with a SKILL.md, and what belongs to it", () => {
		const { found, troubles } = skillsIn(
			[
				raw("repo/README.md"),
				raw("repo/a/SKILL.md", source({ name: "a" })),
				raw("repo/a/docs/more.md", "More"),
				raw("repo/a/examples/b/SKILL.md", source({ name: "b" })),
				raw("repo/ab/skill.md", source({ name: "ab" })),
				raw("repo/c/SKILL.md", source({ name: "other" })),
			],
			"repo.zip",
		);
		expect(
			found.map(({ skill }) => [
				skill.name,
				skill.files.map(({ path }) => path),
			]),
		).toEqual([
			["a", ["docs/more.md", "examples/b/SKILL.md"]],
			["ab", []],
		]);
		expect(troubles).toMatchObject([{ key: "otherName", from: "c" }]);
	});

	it("leaves out what is no text, what is too large, junk and ways out", () => {
		const { found } = skillsIn(
			[
				raw("SKILL.md", source()),
				raw("logo.png", new Uint8Array([137, 80, 78, 71, 0, 1])),
				raw("latin.txt", new Uint8Array([0xe9, 0x74, 0xe9])),
				raw("large.txt", "x".repeat(200_001)),
				raw("docs\\windows.md", "Here"),
				raw("./docs/dot.md", "Here"),
				raw("../out.md"),
				raw("docs/../../out.md"),
				raw("/etc/out.md"),
				raw("__MACOSX/._SKILL.md"),
				raw(".git/config"),
				raw("node_modules/x/index.js"),
				raw("docs/.DS_Store"),
			],
			"x.zip",
		);
		expect(found).toHaveLength(1);
		expect(found[0].skill.files.map(({ path }) => path)).toEqual([
			"docs/windows.md",
			"docs/dot.md",
		]);
		expect(found[0].left).toEqual(["logo.png", "latin.txt", "large.txt"]);
	});

	it("says so where there is none", () => {
		for (const raws of [[], [raw("README.md")], [raw("MY-SKILL.md")]])
			expect(skillsIn(raws, "x.zip")).toEqual({
				found: [],
				troubles: [{ key: "noSkill", from: "x.zip" }],
			});
	});
});

describe("readPackages", () => {
	it("reads packages, whatever they are called, and says which are broken", async () => {
		const { found, troubles } = await readPackages([
			file("a.skill", zip({ "a/SKILL.md": source({ name: "a" }) })),
			file("b.bin", zip({ "SKILL.md": source({ name: "b" }) })),
			file("no.zip", "Not a package"),
			file("cut.zip", zip({ "SKILL.md": source() }).slice(0, 40)),
			file("none.zip", zip({ "README.md": "Words" })),
		]);
		expect(found.map(({ skill }) => skill.name)).toEqual(["a", "b"]);
		expect(troubles).toEqual([
			{ key: "notZip", from: "no.zip" },
			{ key: "notZip", from: "cut.zip" },
			{ key: "noSkill", from: "none.zip" },
		]);
	});

	it("reads a SKILL.md under any name, and the files of a folder", async () => {
		const alone = await readPackages([file("my download.md", source())]);
		expect(alone.found[0].skill.name).toBe("tidy-notes");
		const folder = await readPackages([
			file("SKILL.md", source(), "tidy-notes/SKILL.md"),
			file("more.md", "More", "tidy-notes/docs/more.md"),
		]);
		expect(folder.troubles).toEqual([]);
		expect(folder.found[0].skill.files).toEqual([
			{ path: "docs/more.md", text: "More" },
		]);
		const wrong = await readPackages([
			file("SKILL.md", source(), "other/SKILL.md"),
		]);
		expect(wrong.troubles).toMatchObject([{ key: "otherName" }]);
		expect(await readPackages([])).toEqual({ found: [], troubles: [] });
	});

	it("does not unpack what is too much", async () => {
		const many = Object.fromEntries(
			Array.from({ length: 200 }, (_, i) => [`${i}.md`, "x"]),
		);
		const large = new Uint8Array((20 << 20) + 1);
		const { found, troubles } = await readPackages([
			file("many.zip", zip({ "SKILL.md": source(), ...many })),
			file("large.zip", zip({ "SKILL.md": source(), "large.bin": large })),
			file("huge.zip", large),
		]);
		expect(found).toEqual([]);
		expect(troubles).toEqual([
			{ key: "tooLarge", from: "many.zip" },
			{ key: "tooLarge", from: "large.zip" },
			{ key: "tooLarge", from: "huge.zip" },
		]);
	});
});

describe("written again", () => {
	const skill: Skill = {
		name: "tidy-notes",
		description: 'Says "yes": always.\nAlso # this, and \\ that',
		license: "MIT # really",
		compatibility: "Any",
		allowedTools: "Read Write",
		metadata: { author: "it's me", version: "1.0" },
		body: "---\n\nOne\n\n---\n\nTwo",
		files: [{ path: "docs/more.md", text: "更多" }],
		auto: false,
	};

	it("is read as what it was", async () => {
		expect(readSkill(writeSkill(skill), skill.files, skill.name)).toEqual(
			skill,
		);
		const small: Skill = {
			name: "a",
			description: "true",
			body: "Do it",
			files: [],
			auto: true,
		};
		expect(readSkill(writeSkill(small), [], "a")).toEqual(small);
		const { found } = await readPackages([
			file("tidy-notes.skill", packSkill(skill)),
		]);
		expect(found).toEqual([{ skill, left: [] }]);
	});

	it("is packed in a folder of its name", () => {
		expect(Object.keys(unzipSync(packSkill(skill))).sort()).toEqual([
			"tidy-notes/SKILL.md",
			"tidy-notes/docs/more.md",
		]);
	});
});
