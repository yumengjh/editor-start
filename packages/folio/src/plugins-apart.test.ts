import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const packages = fileURLToPath(new URL("../../", import.meta.url));
const PLUGINS = [
	"agent",
	"clipboard",
	"document",
	"images",
	"loading",
	"math",
	"mermaid",
	"outline",
	"paper",
	"place",
	"timetable",
	"todo",
];
const IMPORT = /(?:from|import)\s*\(?\s*["']([^"'\n]+)["']/g;

function sources(folder: string): string[] {
	return readdirSync(folder, { withFileTypes: true }).flatMap((entry) => {
		const path = join(folder, entry.name);
		if (entry.isDirectory()) return sources(path);
		return /(?<!\.test)\.tsx?$/.test(entry.name) ? [path] : [];
	});
}

/** They meet in the editor, by what they declare and `editor.use`: README, 插件之间互相帮忙. */
describe("a plugin can be installed without any other", () => {
	it.each(PLUGINS)("%s imports none of them", (name) => {
		const folder = join(packages, name, "src");
		const own = JSON.parse(
			readFileSync(join(packages, name, "package.json"), "utf8"),
		).name;
		const others = sources(folder).flatMap((path) =>
			[...readFileSync(path, "utf8").matchAll(IMPORT)]
				.map(([, from]) => from)
				.filter((from) =>
					from.startsWith(".")
						? !join(path, "..", from).startsWith(join(packages, name))
						: from.startsWith("@yumg/yue") &&
							// The editor; and itself, in an example.
							![own, "@yumg/yueditor"].includes(
								from.split("/").slice(0, 2).join("/"),
							),
				)
				.map((from) => `${path.slice(packages.length)}: ${from}`),
		);
		expect(others).toEqual([]);
	});
});
