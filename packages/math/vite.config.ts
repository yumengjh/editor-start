import { readdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig, type Plugin } from "vite";

const src = (file: string) =>
	fileURLToPath(new URL(`./src/${file}`, import.meta.url));
const katex = dirname(
	createRequire(import.meta.url).resolve("katex/package.json"),
);

/**
 * The stylesheet is its own file: no JS entry imports it. KaTeX's is in it, with
 * its fonts beside it, only in the format that all these browsers read.
 */
function emitStyle(): Plugin {
	return {
		name: "math-emit-style",
		generateBundle() {
			const styles = readFileSync(join(katex, "dist/katex.min.css"), "utf8")
				.replace(/,url\([^)]*\.(?:woff|ttf)\) format\("[a-z]+"\)/g, "")
				.trim();
			if (/\.(woff|ttf)\)/.test(styles)) throw new Error("Other fonts, too");
			this.emitFile({
				type: "asset",
				fileName: "style.css",
				source: `/* KaTeX, MIT: see KATEX-LICENSE */\n${styles}\n${readFileSync(src("math.css"), "utf8")}\n${readFileSync(src("editor.css"), "utf8")}`,
			});
			for (const file of readdirSync(join(katex, "dist/fonts")))
				if (file.endsWith(".woff2"))
					this.emitFile({
						type: "asset",
						fileName: `fonts/${file}`,
						source: readFileSync(join(katex, "dist/fonts", file)),
					});
			this.emitFile({
				type: "asset",
				fileName: "KATEX-LICENSE",
				source: readFileSync(join(katex, "LICENSE"), "utf8"),
			});
		},
	};
}

export default defineConfig({
	plugins: [emitStyle()],
	build: {
		outDir: "dist",
		lib: {
			entry: { index: src("index.ts"), reader: src("reader.ts") },
			formats: ["es"],
		},
	},
});
