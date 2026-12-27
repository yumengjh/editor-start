/** Skills: packages in the format of https://agentskills.io/specification. */
import { strToU8, unzipSync, zipSync } from "fflate";
import type { Skill, SkillFile } from "./settings";

/** What is kept in a browser has little room. */
export const isName = (name: string) =>
	name.length <= 64 && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(name);

const MOST_FILE = 200_000;
const MOST_ALL = 500_000;
const MOST_ZIP = 20 << 20;
const MOST_FILES = 200;

/** What is wrong, for people: a text of this package and what goes into it. */
export interface Trouble {
	key:
		| "noSkill"
		| "noFields"
		| "noName"
		| "badName"
		| "otherName"
		| "noDescription"
		| "longDescription"
		| "longCompatibility"
		| "noBody"
		| "tooLarge"
		| "notZip";
	/** Which one of several. */
	from: string;
	vars?: Record<string, string | number>;
}
export interface Found {
	skill: Skill;
	/** Paths of what was not taken along. */
	left: string[];
}
export interface Read {
	found: Found[];
	troubles: Trouble[];
}

/* -------------------------------- the fields ------------------------------- */

const unquoted = (value: string): string => {
	const text = value.trim();
	const double = /^("(?:[^"\\]|\\.)*")(?:\s+#.*)?$/.exec(text);
	if (double) {
		try {
			return JSON.parse(double[1]);
		} catch {
			return double[1].slice(1, -1);
		}
	}
	const single = /^'((?:[^']|'')*)'(?:\s+#.*)?$/.exec(text);
	if (single) return single[1].replace(/''/g, "'");
	return text.replace(/\s+#.*$/, "");
};

/**
 * The part of YAML that such files use: words, quoted or not, over several
 * lines, and one level of fields within a field. Forgiving with ": " in words,
 * which many have and YAML does not allow.
 */
export function fieldsOf(
	source: string,
): Record<string, string | Record<string, string>> {
	const lines = source.split(/\r?\n/);
	const fields: Record<string, string | Record<string, string>> = {};
	const indentOf = (line: string) => /^\s*/.exec(line)?.[0].length ?? 0;
	for (let i = 0; i < lines.length; ) {
		const head = /^([\w-]+)\s*:(?:\s+(.*)|)$/.exec(lines[i++]);
		if (!head) continue;
		const [, name, rest = ""] = head;
		const below: string[] = [];
		while (i < lines.length && (!lines[i].trim() || /^\s/.test(lines[i])))
			below.push(lines[i++]);
		const block = /^([|>])([+-]?)\d*[+-]?\s*(?:#.*)?$/.exec(rest.trim());
		if (block) {
			const filled = below.filter((line) => line.trim());
			const indent = Math.min(...filled.map(indentOf), 80);
			const cut = below.map((line) => line.slice(indent).trimEnd());
			fields[name] = (
				block[1] === "|"
					? cut.join("\n")
					: cut.join("\n").replace(/\n(\n*)/g, (_, more: string) => more || " ")
			).trim();
			continue;
		}
		const inner = below.filter((line) => line.trim() && !/^\s*#/.test(line));
		if (!rest.trim() && inner.length) {
			const list = inner.every((line) => /^\s*-\s/.test(line));
			if (list) {
				fields[name] = inner
					.map((line) => unquoted(line.replace(/^\s*-\s+/, "")))
					.join(" ");
				continue;
			}
			fields[name] = Object.fromEntries(
				inner.flatMap((line) => {
					const pair = /^\s*([^:]+?)\s*:\s*(.*)$/.exec(line);
					return pair ? [[unquoted(pair[1]), unquoted(pair[2])]] : [];
				}),
			);
			continue;
		}
		fields[name] = unquoted(
			[rest, ...inner.map((line) => line.trim())].join(" "),
		);
	}
	return fields;
}

/** SKILL.md taken apart, or null: it does not begin with fields. */
export function parted(source: string) {
	const all = /^\uFEFF?---[ \t]*\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/.exec(
		source,
	);
	if (!all) return null;
	return { fields: fieldsOf(all[1]), body: source.slice(all[0].length).trim() };
}

/** `folder`: the name has to be the same, where it is in one. */
export function readSkill(
	source: string,
	files: SkillFile[],
	folder?: string,
): Skill | Trouble {
	const from = folder || "SKILL.md";
	const parts = parted(source);
	if (!parts) return { key: "noFields", from };
	const { fields, body } = parts;
	const word = (name: string) => {
		const value = fields[name];
		return typeof value === "string" ? value.trim() : "";
	};
	const name = word("name");
	if (!name) return { key: "noName", from };
	if (!isName(name)) return { key: "badName", from, vars: { name } };
	if (folder && folder !== name)
		return { key: "otherName", from, vars: { name, folder } };
	const description = word("description");
	if (!description) return { key: "noDescription", from };
	if (description.length > 1024)
		return {
			key: "longDescription",
			from,
			vars: { count: description.length },
		};
	const compatibility = word("compatibility");
	if (compatibility.length > 500) return { key: "longCompatibility", from };
	if (!body) return { key: "noBody", from };
	const size = files.reduce((sum, file) => sum + file.text.length, body.length);
	if (size > MOST_ALL) return { key: "tooLarge", from };
	const { metadata } = fields;
	const license = word("license");
	const allowedTools = word("allowed-tools");
	return {
		name,
		description,
		...(license && { license }),
		...(compatibility && { compatibility }),
		...(metadata && typeof metadata === "object" && { metadata }),
		...(allowedTools && { allowedTools }),
		body,
		files,
		// Not of the format, but others use it for the same.
		auto: word("disable-model-invocation") !== "true",
	};
}

/* --------------------------------- packages -------------------------------- */

interface Raw {
	path: string;
	bytes: Uint8Array;
}
const isJunk = (path: string) =>
	/(?:^|\/)(?:__MACOSX|\.git|node_modules)(?:\/|$)|(?:^|\/)(?:\.DS_Store|Thumbs\.db|\._[^/]*)$/.test(
		path,
	);
const cleaned = (path: string) => {
	const parts = path.replace(/\\/g, "/").split("/");
	return parts.includes("..") || path.startsWith("/")
		? ""
		: parts.filter((part) => part && part !== ".").join("/");
};
/** Null: it is not text. */
function wordsOf(bytes: Uint8Array): string | null {
	if (bytes.length > MOST_FILE || bytes.includes(0)) return null;
	try {
		return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
	} catch {
		return null;
	}
}

/** All skills in these files: each folder with a SKILL.md is one. */
export function skillsIn(raws: Raw[], from: string): Read {
	const files = raws
		.map(({ path, bytes }) => ({ path: cleaned(path), bytes }))
		.filter(({ path }) => path && !isJunk(path));
	const roots = files
		.filter(({ path }) => /(?:^|\/)SKILL\.md$/i.test(path))
		.map(({ path }) => path.slice(0, -"SKILL.md".length))
		// One within another belongs to that.
		.sort((a, b) => a.length - b.length)
		.filter(
			(root, i, all) =>
				!all.slice(0, i).some((other) => root.startsWith(other)),
		);
	if (!roots.length) return { found: [], troubles: [{ key: "noSkill", from }] };
	const read: Read = { found: [], troubles: [] };
	for (const root of roots) {
		const left: string[] = [];
		const kept: SkillFile[] = [];
		let source = "";
		for (const { path, bytes } of files) {
			if (!path.startsWith(root)) continue;
			const inside = path.slice(root.length);
			const words = wordsOf(bytes);
			if (/^SKILL\.md$/i.test(inside)) source = words ?? "";
			else if (words === null) left.push(inside);
			else kept.push({ path: inside, text: words });
		}
		// At the top of a package there is no folder to compare with.
		const folder = root.split("/").filter(Boolean).pop();
		const skill = readSkill(source, kept, folder);
		if ("key" in skill) read.troubles.push(skill);
		else read.found.push({ skill, left });
	}
	return read;
}

/** Packages (.zip, .skill), a SKILL.md by itself, or the files of a folder. */
export async function readPackages(files: readonly File[]): Promise<Read> {
	const all: Read = { found: [], troubles: [] };
	const loose: Raw[] = [];
	const add = ({ found, troubles }: Read) => {
		all.found.push(...found);
		all.troubles.push(...troubles);
	};
	for (const file of files) {
		const { name, size } = file;
		if (size > MOST_ZIP) {
			all.troubles.push({ key: "tooLarge", from: name });
			continue;
		}
		const bytes = new Uint8Array(await file.arrayBuffer());
		const isZip = bytes[0] === 0x50 && bytes[1] === 0x4b;
		if (!isZip) {
			if (/\.(?:zip|skill)$/i.test(name))
				all.troubles.push({ key: "notZip", from: name });
			else
				loose.push({
					// A single file may have any name.
					path:
						file.webkitRelativePath ||
						(files.length === 1 && /\.md$/i.test(name) ? "SKILL.md" : name),
					bytes,
				});
			continue;
		}
		try {
			let count = 0;
			let unpacked = 0;
			const inside = unzipSync(bytes, {
				// By what it says it is: nothing is unpacked that is too much.
				filter({ name: path, originalSize }) {
					if (path.endsWith("/") || isJunk(path)) return false;
					count++;
					unpacked += originalSize;
					if (count > MOST_FILES || unpacked > MOST_ZIP)
						throw new RangeError("too much");
					return true;
				},
			});
			add(
				skillsIn(
					Object.entries(inside).map(([path, bytes]) => ({ path, bytes })),
					name,
				),
			);
		} catch (error) {
			all.troubles.push({
				key: error instanceof RangeError ? "tooLarge" : "notZip",
				from: name,
			});
		}
	}
	if (loose.length) add(skillsIn(loose, loose[0].path));
	return all;
}

/** A SKILL.md with these fields, as others read it. */
export function writeSkill(skill: Skill): string {
	const quoted = (text: string) => JSON.stringify(text);
	const lines = [
		`name: ${skill.name}`,
		`description: ${quoted(skill.description)}`,
		skill.license && `license: ${quoted(skill.license)}`,
		skill.compatibility && `compatibility: ${quoted(skill.compatibility)}`,
		skill.allowedTools && `allowed-tools: ${quoted(skill.allowedTools)}`,
		!skill.auto && "disable-model-invocation: true",
		skill.metadata && Object.keys(skill.metadata).length
			? `metadata:\n${Object.entries(skill.metadata)
					.map(([key, value]) => `  ${key}: ${quoted(value)}`)
					.join("\n")}`
			: "",
	].filter(Boolean);
	return `---\n${lines.join("\n")}\n---\n\n${skill.body}\n`;
}

export function packSkill(skill: Skill): Uint8Array {
	const { name } = skill;
	return zipSync({
		[`${name}/SKILL.md`]: strToU8(writeSkill(skill)),
		...Object.fromEntries(
			skill.files.map(({ path, text }) => [`${name}/${path}`, strToU8(text)]),
		),
	});
}
