import { fileURLToPath } from "node:url";
import tailwindcss from "@tailwindcss/vite";
import { devtools } from "@tanstack/devtools-vite";
import { tanstackStart } from "@tanstack/react-start/plugin/vite";
import viteReact from "@vitejs/plugin-react";
import { nitro } from "nitro/vite";
import { build, defineConfig, type Plugin } from "vite";
import { getSecurityHeaders } from "./src/lib/security.ts";

const folio = (file: string) =>
	fileURLToPath(new URL(`./packages/folio/src/${file}`, import.meta.url));
const floatGlass = (file: string) =>
	fileURLToPath(new URL(`./packages/float-glass/src/${file}`, import.meta.url));

// Static build for GitHub Pages: FOLIO_PAGES_BASE=/repo-name/ prerenders the
// pages into .output/public under that base path.
const pagesBase = process.env.FOLIO_PAGES_BASE;
const basepath = pagesBase?.replace(/\/+$/, "") || undefined;

/**
 * `virtual:early`: src/components/early.ts and what it uses as one script, for
 * the server to write into the page. The browser gets it that way only.
 */
function earlyScript(): Plugin {
	const id = "\0virtual:early";
	const entry = fileURLToPath(
		new URL("./src/components/early.ts", import.meta.url),
	);
	return {
		name: "early-script",
		resolveId: (source) => (source === "virtual:early" ? id : undefined),
		async load(asked) {
			if (asked !== id) return;
			if (this.environment.name === "client") return 'export default "";';
			const made = await build({
				configFile: false,
				logLevel: "warn",
				build: {
					write: false,
					lib: { entry, formats: ["iife"], name: "early" },
				},
			});
			const [result] = Array.isArray(made) ? made : [made];
			if (!("output" in result)) throw new Error("Nothing was built");
			// It must not end the element that it is in.
			const code = result.output[0].code.replace(/<\/(script)/gi, "<\\/$1");
			return `export default ${JSON.stringify(code)};`;
		},
	};
}

const config = defineConfig(({ mode }) => ({
	base: pagesBase ?? "/",
	server: {
		allowedHosts: true,
	},
	resolve: {
		tsconfigPaths: true,
		// The editor lives in packages/folio and is consumed like an npm package.
		alias: [
			{ find: /^@folio\/editor\/style\.css$/, replacement: folio("style.css") },
			{ find: /^@folio\/editor\/react$/, replacement: folio("react.ts") },
			{ find: /^@folio\/editor\/core$/, replacement: folio("core.ts") },
			{ find: /^@folio\/editor$/, replacement: folio("index.ts") },
			{
				find: /^@yumg\/float-glass\/style\.css$/,
				replacement: floatGlass("style.css"),
			},
			{
				find: /^@yumg\/float-glass\/react$/,
				replacement: floatGlass("react.tsx"),
			},
			{ find: /^@yumg\/float-glass$/, replacement: floatGlass("index.ts") },
		],
	},
	plugins: [
		earlyScript(),
		devtools(),
		nitro({
			serverDir: "server",
			routeRules: {
				"/**": {
					headers: getSecurityHeaders(mode === "production"),
				},
			},
			rollupConfig: { external: [/^@sentry\//] },
		}),
		tailwindcss(),
		tanstackStart(
			pagesBase
				? {
						router: { basepath },
						pages: [{ path: "/" }, { path: "/en" }],
						prerender: { enabled: true, crawlLinks: true, failOnError: true },
					}
				: {},
		),
		viteReact(),
	],
}));

export default config;
