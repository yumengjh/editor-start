import { existsSync, readFileSync } from "node:fs";
import { expect, test } from "@playwright/test";

const dist = new URL("../packages/folio/dist/", import.meta.url);

/** Files a module pulls in through static imports, itself included. */
function staticGraph(entry: string): Set<string> {
	const seen = new Set<string>();
	const visit = (file: string) => {
		if (seen.has(file)) return;
		seen.add(file);
		const code = readFileSync(new URL(file, dist), "utf8");
		// Static `import … from "./x.js"` and `import "./x.js"`; `import("./x.js")` is lazy and skipped.
		for (const match of code.matchAll(/(?:\bfrom|\bimport)\s*["'](\.\/[^"']+\.js)["']/g))
			visit(match[1].slice(2));
	};
	visit(entry);
	return seen;
}

const contains = (files: Iterable<string>, marker: string) =>
	[...files].some((file) => readFileSync(new URL(file, dist), "utf8").includes(marker));

/**
 * Heavy parts of the full editor live in chunks loaded on first use. Each
 * marker is a string only that part's code contains.
 */
const lazyEditorParts = [
	{ part: "version history overlay", marker: "fo-versions-body" },
	{ part: "version controller", marker: "the document kept changing during the restore" },
	{ part: "virtual list", marker: "fo-virtual-spacer" },
	{ part: "source and split views", marker: "fo-split-divider" },
	{ part: "CodeMirror source editor", marker: "fo-ln-active" },
	{ part: "find panel", marker: "fo-find-count" },
	{ part: "emoji panel", marker: "fo-emoji-grid" },
	{ part: "keyboard toolbar", marker: "fo-dock-grid" },
	{ part: "sticker screen", marker: "fo-st-paper" },
	{ part: "review of changes", marker: "fo-review-count" },
	{ part: "what plugins show at places", marker: "fo-annotation-controls" },
	{ part: "the panel beside the document", marker: "fo-side-grip" },
];

const lazyParts = [
	...lazyEditorParts,
	{ part: "sectioned preview", marker: "fo-preview-spacer" },
];

const editorParts = [
	{ part: "editor store", marker: "notifySelection" },
	{ part: "block list", marker: "fo-blocks-single" },
	{ part: "format toolbar", marker: "fo-format-toolbar-inner" },
];

// Uses the package build (packages/folio/dist); `pnpm test:e2e` builds it first.
test("the full editor's entries load heavy parts lazily", () => {
	test.skip(!existsSync(new URL("index.js", dist)), "run `pnpm --dir packages/folio build` first");
	const all = new Set(
		["index.js", "react.js"].flatMap((entry) => [...staticGraph(entry)]),
	);
	// Every lazy chunk the editor can reach.
	const reachable = new Set<string>(all);
	const queue = [...all];
	while (queue.length) {
		const file = queue.pop() as string;
		const code = readFileSync(new URL(file, dist), "utf8");
		for (const match of code.matchAll(/["'](\.\/[^"']+\.js)["']/g)) {
			const next = match[1].slice(2);
			if (!reachable.has(next) && existsSync(new URL(next, dist))) {
				reachable.add(next);
				queue.push(next);
			}
		}
	}
	for (const { part, marker } of editorParts)
		expect(contains(reachable, marker), `${part} marker is present in the editor`).toBe(true);
	for (const { part, marker } of lazyParts) {
		expect(contains(all, marker), `${part} is in the editor's first download`).toBe(false);
		expect(contains(reachable, marker), `${part} is reachable as a lazy chunk`).toBe(true);
	}
	// Source mode with the textarea does not download CodeMirror: it is a
	// chunk of its own, not imported statically by the source views.
	const sourceViews = [...reachable].find((file) =>
		readFileSync(new URL(file, dist), "utf8").includes("fo-split-divider"),
	);
	expect(sourceViews, "source views chunk").toBeDefined();
	const withViews = staticGraph(sourceViews as string);
	for (const marker of ["fo-ln-active", "cm-gutterElement"])
		expect(contains(withViews, marker), `${marker} loads with the source views`).toBe(false);
	for (const file of ["folio.standalone.js", "folio.full.iife.js", "folio.full.umd.js"]) {
		const code = readFileSync(new URL(file, dist), "utf8");
		expect(code, file).not.toMatch(/import\(\s*["'`]\.\//);
		for (const { marker } of lazyParts) expect(code, file).toContain(marker);
	}
});

test("the CDN renderer inlines sectioning and highlighting without editor code", () => {
	const code = readFileSync(new URL("folio.render.iife.js", dist), "utf8");
	expect(code).not.toMatch(/import\(\s*["'`]\.\//);
	expect(code).toContain("abstract as async await");
	expect(code).toContain("fo-preview-spacer");
	expect(code).toContain("fo-lightbox");
	for (const { part, marker } of [...editorParts, ...lazyEditorParts]) {
		expect(code, `renderer includes the ${part}`).not.toContain(marker);
	}
	expect(code).not.toContain("cm-gutterElement");
});

test("the browser renderer entries exclude the editor and highlighter from static imports", () => {
	test.skip(!existsSync(new URL("index.js", dist)), "run `pnpm --dir packages/folio build` first");
	const highlighter = "abstract as async await";
	expect(contains(staticGraph("render-server.js"), highlighter)).toBe(true);
	for (const entry of ["render.js", "render-react.js", "render-vue.js"]) {
		const files = staticGraph(entry);
		for (const { part, marker } of [...editorParts, ...lazyEditorParts])
			expect(contains(files, marker), `${entry} statically loads the ${part}`).toBe(false);
		expect(contains(files, highlighter), `${entry} statically loads the highlighter`).toBe(false);
		expect(contains(files, "fo-lightbox"), `${entry} statically loads the image viewer`).toBe(false);
		if (entry === "render-vue.js") {
			for (const file of files) {
				const code = readFileSync(new URL(file, dist), "utf8");
				expect(code, `${file} statically imports React in the Vue renderer`).not.toMatch(
					/\b(?:from|import)\s*["']react(?:-dom)?(?:\/[^"']*)?["']/,
				);
			}
		}
	}
});
