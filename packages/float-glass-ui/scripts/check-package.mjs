// A real consumer outside the monorepo, with no source aliases or registry access.
import { strict as assert } from "node:assert";
import { execFileSync } from "node:child_process";
import {
	mkdirSync,
	mkdtempSync,
	readFileSync,
	rmSync,
	symlinkSync,
	writeFileSync,
} from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";
import ts from "typescript";
import { build } from "vite";

const require = createRequire(import.meta.url);
const app = mkdtempSync(join(tmpdir(), "fgui-check-"));
const modules = join(app, "node_modules");
async function examples(file) {
	const { outputText } = ts.transpileModule(
		readFileSync(`examples/${file}.ts`, "utf8"),
		{
			compilerOptions: {
				module: ts.ModuleKind.ESNext,
				target: ts.ScriptTarget.ES2022,
			},
		},
	);
	const path = join(app, file + ".mjs");
	writeFileSync(path, outputText);
	return import(pathToFileURL(path).href);
}

try {
	mkdirSync(join(modules, "@types"), { recursive: true });
	for (const name of [
		"react",
		"react-dom",
		"@types/react",
		"@types/react-dom",
	]) {
		symlinkSync(
			dirname(require.resolve(name + "/package.json")),
			join(modules, name),
			"junction",
		);
	}
	for (const [cwd, name] of [
		["../float-glass", "float-glass"],
		[".", "float-glass-ui"],
	]) {
		const tgz = execFileSync(
			"npm",
			["pack", "--ignore-scripts", "--silent", "--pack-destination", app],
			{ cwd, encoding: "utf8" },
		).trim();
		const destination = join(modules, "@yumg", name);
		mkdirSync(destination, { recursive: true });
		execFileSync("tar", [
			"-xzf",
			join(app, tgz),
			"--strip-components=1",
			"-C",
			destination,
		]);
	}
	const { catalog } = await examples("catalog");
	const { recipe } = await examples("recipes");
	for (const [name] of catalog) {
		writeFileSync(join(app, name + ".tsx"), recipe(name));
	}
	writeFileSync(
		join(app, "tsconfig.json"),
		JSON.stringify({
			compilerOptions: {
				strict: true,
				target: "ES2022",
				jsx: "react-jsx",
				module: "ESNext",
				moduleResolution: "bundler",
				noEmit: true,
				noUnusedLocals: true,
				noUnusedParameters: true,
				noUncheckedSideEffectImports: true,
			},
		}),
	);
	execFileSync(
		process.execPath,
		[require.resolve("typescript/bin/tsc"), "-p", app],
		{ cwd: app, stdio: "inherit" },
	);
	const output = await build({
		root: app,
		configFile: false,
		logLevel: "error",
		build: {
			write: false,
			rollupOptions: { input: join(app, "FormDialog.tsx") },
			lib: {
				entry: join(app, "FormDialog.tsx"),
				formats: ["es"],
				fileName: "app",
			},
		},
	});
	const css = output
		.flatMap((chunk) => chunk.output)
		.find((asset) => asset.fileName.endsWith(".css"));
	assert.ok(
		css?.source.includes(".fgui-field") && css.source.includes(".ui-glass"),
		"Missing styles",
	);
	writeFileSync(
		join(app, "render.mjs"),
		`
		import { createElement } from "react";
		import { renderToString } from "react-dom/server";
		import * as UI from "@yumg/float-glass-ui";
		const names = ${JSON.stringify(catalog.map(([name]) => name))};
		for (const name of names) if (!UI[name]) throw new Error("Missing export " + name);
		const html = renderToString(createElement(UI.GlassProvider, null,
			createElement(UI.TextField, { label: "Title", name: "title" })));
		if (!html.includes('name="title"')) throw new Error("SSR failed");
	`,
	);
	execFileSync(process.execPath, ["render.mjs"], {
		cwd: app,
		stdio: "inherit",
	});
	console.log(
		`Packed consumer passed: ${catalog.length} typed examples, CSS, ESM and server rendering.`,
	);
} finally {
	rmSync(app, { recursive: true, force: true });
}
