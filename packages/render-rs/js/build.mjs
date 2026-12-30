/**
 * Bundles the editor's renderer into page.js and the stylesheets into
 * page.css, which the crate has inside.
 *
 *     node js/build.mjs [the package of the editor, already built]
 *
 * To be run, and the result committed, whenever the renderer, the look or one
 * of the plugins changes how a document is shown.
 */
import { writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "vite";

const here = (path) => fileURLToPath(new URL(path, import.meta.url));
const editor = resolve(process.argv[2] ?? here("../../folio"));

/** Only where there is the editor, or a script. */
const EDITOR =
	/\.(folio(?![\w-])|folio-layer|fo-(rich|table-block|blk|tb|ln|code-(tools|block|area))|tt-layer|yt-(dates|chip|quick|finished))/;
const PAGE = /\.(folio-view|fo-preview)/;
/** `[data-dark]` is set by the plugin's script: here the page's theme says it, or the system. */
const inTheme = (selector, theme) => {
	const plain = selector.replace("[data-dark]", "").trim();
	return `[data-theme="${theme}"] ${plain}`;
};
const forPage = {
	postcssPlugin: "for-page",
	Once(root, { AtRule }) {
		root.walkRules((rule) => {
			if (rule.parent.type === "atrule" && /keyframes$/.test(rule.parent.name))
				return;
			const kept = rule.selectors.filter(
				(each) => PAGE.test(each) || !EDITOR.test(each),
			);
			if (!kept.length) return rule.remove();
			rule.selectors = kept;
			if (!rule.selector.includes("[data-dark]")) return;
			const auto = rule.clone({
				selectors: kept.map((each) => inTheme(each, "auto")),
			});
			rule.selectors = kept.map((each) => inTheme(each, "dark"));
			const media = new AtRule({
				name: "media",
				params: "(prefers-color-scheme: dark)",
			});
			media.append(auto);
			rule.after(media);
		});
		root.walkAtRules((rule) => {
			if (rule.nodes && !rule.nodes.some((node) => node.type !== "comment"))
				rule.remove();
		});
	},
};

async function bundle(options, file) {
	const result = await build({
		configFile: false,
		logLevel: "warn",
		resolve: { alias: { "@yumg/yueditor": `${editor}/dist` } },
		css: { postcss: { plugins: [forPage] } },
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
