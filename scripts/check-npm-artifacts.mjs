import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { createRequire } from "node:module";
import { runInNewContext } from "node:vm";

const base = new URL("../packages/folio/", import.meta.url);
const metadata = JSON.parse(readFileSync(new URL("package.json", base), "utf8"));
for (const entry of Object.values(metadata.exports)) {
	for (const target of typeof entry === "string" ? [entry] : Object.values(entry)) {
		assert(existsSync(new URL(target, base)), `missing package export: ${target}`);
	}
}
const esm = await import(new URL("dist/modular.js", base).href);
assert.equal(typeof esm.createModularEditor, "function");
const require = createRequire(import.meta.url);
const cjs = require("../packages/folio/dist/folio.umd.cjs");
assert.equal(typeof cjs.createModularEditor, "function");
for (const file of ["folio.iife.js", "folio.umd.js"]) {
	const globals = {};
	runInNewContext(readFileSync(new URL(`dist/${file}`, base), "utf8"), globals, { filename: file });
	assert.equal(typeof globals.Folio.createModularEditor, "function");
}
assert(!readdirSync(new URL("dist/", base), { recursive: true }).some((path) => path.endsWith(".map")), "public package must not ship source maps from the private repository");
console.log("Verified ESM exports, IIFE global, UMD global, and UMD CommonJS.");
