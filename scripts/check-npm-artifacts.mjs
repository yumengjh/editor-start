import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { createRequire } from "node:module";
import { runInNewContext } from "node:vm";

const base = new URL("../packages/folio/", import.meta.url);
const metadata = JSON.parse(readFileSync(new URL("package.json", base), "utf8"));
const cdnDefault = "./dist/folio.full.iife.js";
assert.equal(metadata.unpkg, cdnDefault);
assert.equal(metadata.jsdelivr, cdnDefault);
assert.equal(metadata.exports["."].unpkg, cdnDefault);
assert(metadata.files.includes("dist"), "the CDN artifacts must be packed");
for (const entry of Object.values(metadata.exports)) {
	for (const target of typeof entry === "string" ? [entry] : Object.values(entry)) {
		assert(existsSync(new URL(target, base)), `missing package export: ${target}`);
	}
}
const esm = await import(new URL("dist/modular.js", base).href);
assert.equal(typeof esm.createModularEditor, "function");
const [render, renderServer] = await Promise.all(
	["render", "render-server", "render-react", "render-vue"].map((name) => {
		const entry = metadata.exports[`./${name}`];
		assert.equal(entry?.types, `./dist/types/${name}.d.ts`, `${name} types export`);
		assert.equal(entry?.import, `./dist/${name}.js`, `${name} ESM export`);
		return import(new URL(entry.import, base).href);
	}),
);
assert.equal(typeof render.renderDocument, "function");
assert(!("renderToHtml" in render), "the browser renderer must keep server rendering separate");
const { html, sections, truncated } = renderServer.renderToHtml(
	{ markdown: "Render artifact smoke test\n\n```js\nconst answer = 42;\n```" },
	{ shell: true },
);
assert(html.includes('data-folio-ssr=""'));
assert(html.includes("<p>Render artifact smoke test</p>"));
assert(html.includes('<span class="fo-tk-keyword">const</span>'));
assert.equal(sections, 1);
assert.equal(truncated, false);
const require = createRequire(import.meta.url);
const cjs = require("../packages/folio/dist/folio.umd.cjs");
assert.equal(typeof cjs.createModularEditor, "function");
const modularIife = "folio.iife.js";
const fullIife = "folio.full.iife.js";
const fullUmd = "folio.full.umd.js";
const renderIife = "folio.render.iife.js";
const readBundle = (file) => readFileSync(new URL(`dist/${file}`, base), "utf8");

function loadGlobal(file, globals = { TextEncoder, TextDecoder }) {
	globals.window = globals;
	runInNewContext(readBundle(file), globals, { filename: file });
	return globals.window.Folio;
}

for (const file of [modularIife, "folio.umd.js"]) {
	assert.equal(typeof loadGlobal(file).createModularEditor, "function", file);
}

const full = await import(new URL("dist/index.js", base).href);
const fullExports = Object.keys(full).sort();
for (const file of [fullIife, fullUmd]) {
	assert.deepEqual(Object.keys(loadGlobal(file)).sort(), fullExports, file);
}
const commonJs = { exports: {} };
runInNewContext(readBundle(fullUmd), {
	TextEncoder,
	TextDecoder,
	exports: commonJs.exports,
	module: commonJs,
}, { filename: fullUmd });
assert.deepEqual(Object.keys(commonJs.exports).sort(), fullExports, fullUmd);

const rendererExports = Object.keys(render).sort();
assert.deepEqual(Object.keys(loadGlobal(renderIife)).sort(), rendererExports, renderIife);
assert.doesNotMatch(
	readBundle(renderIife),
	/react\.(?:transitional\.)?element|react-dom|["']react(?:\/[^"']*)?["']/,
	"the renderer IIFE must exclude React and React DOM",
);

const namespace = {};
const globals = { TextEncoder, TextDecoder, Folio: namespace };
for (const file of [modularIife, fullIife, renderIife]) {
	assert.equal(loadGlobal(file, globals), namespace, `${file} must extend window.Folio`);
}
assert.deepEqual(
	Object.keys(namespace).sort(),
	[...new Set(["createModularEditor", ...fullExports, ...rendererExports])].sort(),
);
assert(!readdirSync(new URL("dist/", base), { recursive: true }).some((path) => path.endsWith(".map")), "public package must not ship source maps from the private repository");
console.log("Verified ESM exports, CDN defaults, IIFE globals and merging, and UMD global and CommonJS exports.");
