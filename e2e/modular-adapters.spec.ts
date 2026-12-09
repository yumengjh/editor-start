import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { expect, test } from "@playwright/test";
import { build } from "vite";

for (const [framework, component] of [["React", "modular-react"], ["Vue", "vue"]]) {
	test(`${framework} adapter binds HTML and tears down from built package`, async ({ page }) => {
		const dist = new URL(`../packages/folio/dist/${component}.js`, import.meta.url);
		test.skip(!existsSync(dist), "Build the package first.");
		const bundle = await build({
			configFile: false,
			define: {"process.env.NODE_ENV": JSON.stringify("production")},
			logLevel: "silent",
			resolve: { alias: { [`@folio/editor/${component}`]: fileURLToPath(dist) } },
			build: {
				write: false,
				lib: {
					entry: fileURLToPath(new URL(`./fixtures/modular/${framework.toLowerCase()}.mjs`, import.meta.url)),
					formats: ["iife"],
					name: "FolioAdapterTest",
				},
			},
		});
		if (!Array.isArray(bundle)) throw new Error("Vite did not return a library bundle");
		const chunk = bundle[0].output.find((part) => part.type === "chunk");
		if (!chunk) throw new Error("No browser fixture bundle");
		if (framework === "Vue") {
			expect(Object.keys(chunk.modules).some((path) => /node_modules\/(react|react-dom)\//.test(path))).toBe(false);
		}
		const pageErrors: string[] = [];
		page.on("pageerror", (error) => pageErrors.push(error.message));
		await page.setContent('<div id="editor"></div><button id="unmount">Unmount</button>');
		await page.addScriptTag({ content: chunk.code });
		expect(pageErrors).toEqual([]);
		const textbox = page.getByRole("textbox", {name:`${framework} editor`});
		await expect(textbox).toHaveText("Alpha");
		await textbox.fill("Beta");
		await expect(page.locator("output")).toHaveText("Beta");
		await page.getByRole("button", {name:"Replace"}).click();
		await expect(textbox).toHaveText("External");
		await page.getByRole("button", {name:"Unmount"}).click();
		await expect(textbox).toHaveCount(0);
	});
}
