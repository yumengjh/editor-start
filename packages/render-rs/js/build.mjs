/**
 * Bundles the editor's renderer into page.js and the stylesheets into
 * page.css, which the crate has inside; and for pages that have some, those of
 * formulas and diagrams into math.css, math-fonts.json and mermaid.css.
 *
 *     node js/build.mjs [the package of the editor, already built]
 *
 * To be run, and the result committed, whenever the renderer, the look or one
 * of the plugins changes how a document is shown.
 */
import { readdir, readFile, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "vite";

const here = (path) => fileURLToPath(new URL(path, import.meta.url));
const editor = resolve(process.argv[2] ?? here("../../folio"));

/** Only where there is the editor, or a script. */
const EDITOR =
	/\[data-dark\]|\.(folio(?![\w-])|folio-layer|fo-(rich|table-block|blk|tb|ln|code-(tools|block|area))|tt-layer|yt-(dates|chip|quick|finished)|yp-note)/;
const PAGE = /\.(folio-view|fo-preview)/;
const forPage = {
	postcssPlugin: "for-page",
	Once(root) {
		root.walkRules((rule) => {
			if (rule.parent.type === "atrule" && /keyframes$/.test(rule.parent.name))
				return;
			const kept = rule.selectors.filter(
				(each) => PAGE.test(each) || !EDITOR.test(each),
			);
			if (!kept.length) return rule.remove();
			rule.selectors = kept;
		});
		root.walkAtRules((rule) => {
			if (rule.nodes && !rule.nodes.some((node) => node.type !== "comment"))
				rule.remove();
		});
	},
};

async function bundle(options, file, more = []) {
	const result = await build({
		configFile: false,
		logLevel: "warn",
		resolve: { alias: { "@yumg/yueditor": `${editor}/dist` } },
		css: { postcss: { plugins: [forPage, ...more] } },
		build: { write: false, target: "es2020", minify: true, ...options },
	});
	const output = [result].flat().flatMap((each) => each.output);
	const made = output.filter(({ fileName }) =>
		file.endsWith(".css") ? fileName.endsWith(".css") : fileName.endsWith(".js"),
	);
	if (made.length !== 1) throw new Error(`${file}: ${made.length} files came out`);
	const text = String(made[0].code ?? made[0].source).trim();
	// It is public, and must not tell where it was built.
	const path = text.match(
		/(?:\/Users\/|\/home\/|node_modules|[A-Z]:\\)[^"'`]{0,40}/,
	);
	if (path) throw new Error(`${file} has a path in it: ${path[0]}`);
	if (/<\/style|@import/i.test(text) && file.endsWith(".css"))
		throw new Error(`${file} does not go into a page`);
	await writeFile(here(file), `${text}\n`);
	console.log(`${file}: ${Buffer.byteLength(text)} bytes`);
}

await bundle(
	{ lib: { entry: here("entry.js"), formats: ["iife"], name: "yueditorPage" } },
	"page.js",
);
await bundle(
	{ rollupOptions: { input: here("page-entry.css") }, cssTarget: ["chrome95", "safari15"] },
	"page.css",
);
const katex = dirname(createRequire(import.meta.url).resolve("katex/package.json"));
const katexCss = await readFile(join(katex, "dist/katex.min.css"), "utf8");
const withoutFonts = {
	postcssPlugin: "without-fonts",
	AtRule: { "font-face": (rule) => void rule.remove() },
};
for (const [entry, file] of [
	["math-entry.css", "math.css"],
	["../../mermaid/src/mermaid.css", "mermaid.css"],
])
	await bundle(
		{ rollupOptions: { input: here(entry) }, cssTarget: ["chrome95", "safari15"] },
		file,
		[withoutFonts],
	);

/** What is in the markup where a font is used, from KaTeX's own rules. */
const uses = new Map();
for (const [, selectors, family, rest] of katexCss.matchAll(
	/([^{}]+)\{font-family:KaTeX_(\w+)([^}]*)\}/g,
)) {
	const bold = /font-weight:700/.test(rest);
	const italic = /font-style:italic/.test(rest);
	const cut = `${bold ? "Bold" : ""}${italic ? "Italic" : ""}` || "Regular";
	const name = `${family}-${cut}`;
	const words = selectors.split(",").map((each) => {
		const classes = each.match(/\.[\w-]+/g).slice(1).map((it) => it.slice(1));
		// `size1` alone is only the size of a letter.
		return classes[0] === "delimsizing" && classes[1] !== "mult"
			? classes.join(" ")
			: classes.at(-1);
	});
	uses.set(name, [...(uses.get(name) ?? []), ...words]);
}
uses.set("Main-Regular", []);
uses.get("Main-Bold").push("textbf");
uses.get("Main-Italic").push("textit");
const faces = [];
for (const file of (await readdir(join(katex, "dist/fonts"))).sort()) {
	const [, family, cut] = /^KaTeX_(\w+)-(\w+)\.woff2$/.exec(file) ?? [];
	// Those of two kinds at once are made of the others: nobody writes them.
	if (!family || !uses.has(`${family}-${cut}`)) continue;
	const data = await readFile(join(katex, "dist/fonts", file), "base64");
	const style = /Italic/.test(cut) ? "italic" : "normal";
	const weight = /Bold/.test(cut) ? 700 : 400;
	faces.push({
		when: uses.get(`${family}-${cut}`),
		face: `@font-face{font-family:KaTeX_${family};font-style:${style};font-weight:${weight};src:url(data:font/woff2;base64,${data}) format("woff2")}`,
	});
	uses.delete(`${family}-${cut}`);
}
if (uses.size) throw new Error(`No font for ${[...uses.keys()]}`);
await writeFile(here("math-fonts.json"), `${JSON.stringify(faces, null, "\t")}\n`);
console.log(`math-fonts.json: ${faces.length} fonts`);
