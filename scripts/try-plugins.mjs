// Put the packed plugins into a new project, with the editor from npm, as their
// READMEs say; build it, and open it in a browser. Usage: node scripts/try-plugins.mjs <folder with .tgz>
import { execFileSync } from "node:child_process";
import { mkdtempSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { chromium } from "@playwright/test";

const packed = resolve(process.argv[2]);
const files = readdirSync(packed).filter((name) => name.endsWith(".tgz"));
const has = (name) => files.some((file) => file.startsWith(`yumg-${name}-`));
const project = mkdtempSync(join(tmpdir(), "try-plugins-"));
const run = (command, ...args) =>
	execFileSync(command, args, { cwd: project, stdio: "inherit" });

/** What a page writes for each: lines to import, and what goes into the options. */
const USES = {
	yueagent: {
		lines: `import { createAgent } from "@yumg/yueagent";\nimport "@yumg/yueagent/style.css";`,
		plugin: "createAgent({ chat: true })",
	},
	yuetodo: {
		lines: `import { todoPlugin } from "@yumg/yuetodo";\nimport "@yumg/yuetodo/style.css";\nimport { collectTasks } from "@yumg/yuetodo/tasks";\nconsole.log(typeof collectTasks);`,
		plugin: "todoPlugin()",
		shown: ".yt-date, [class*='yt-']",
	},
	yueboard: {
		lines: `import { boardBlock } from "@yumg/yueboard/block";\nimport { pageInk } from "@yumg/yueboard/page";\nimport "@yumg/yueboard/style.css";\ndefineBlock(boardBlock());`,
		plugin: "pageInk()",
	},
	"float-glass": {
		lines: `import { floatGlass } from "@yumg/float-glass";\nimport "@yumg/float-glass/style.css";`,
		skin: "floatGlass",
		shown: "[data-skin='float-glass']",
	},
};
const used = Object.keys(USES)
	.filter(has)
	.map((name) => USES[name]);
const skin = used.find((use) => use.skin)?.skin;

writeFileSync(
	join(project, "package.json"),
	JSON.stringify({ private: true, type: "module" }),
);
writeFileSync(
	join(project, "index.html"),
	`<!doctype html><div id="editor" style="height:600px"></div><script type="module" src="/main.ts"></script>`,
);
writeFileSync(
	join(project, "main.ts"),
	`import { createEditor, defineBlock } from "@yumg/yueditor";
import "@yumg/yueditor/style.css";
${used.map((use) => use.lines).join("\n")}
void defineBlock;
createEditor("#editor", {
	defaultValue: "# 你好\\n\\n试一试。\\n\\n- [ ] 浇水 📅 2030-01-01 ⏫\\n",
	locale: "zh",
	plugins: [${used.flatMap((use) => use.plugin ?? []).join(", ")}],
	${skin ? `skin: ${skin},` : ""}
});
`,
);
writeFileSync(
	join(project, "tsconfig.json"),
	JSON.stringify({
		compilerOptions: {
			target: "ES2022",
			module: "ESNext",
			moduleResolution: "bundler",
			strict: true,
			noEmit: true,
			skipLibCheck: true,
			types: ["vite/client"],
			lib: ["ES2022", "DOM", "DOM.Iterable"],
		},
		include: ["main.ts"],
	}),
);
run(
	"npm",
	"install",
	"--no-audit",
	"--no-fund",
	"--ignore-scripts",
	"@yumg/yueditor@latest",
	"react",
	"react-dom",
	"@types/react",
	"vite",
	"typescript",
	...files.map((file) => join(packed, file)),
);
run("npx", "tsc");
run("npx", "vite", "build");

const { preview } = await import(
	join(project, "node_modules/vite/dist/node/index.js")
);
const server = await preview({ root: project, preview: { port: 4319 } });
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1200, height: 700 } });
const errors = [];
page.on("pageerror", (error) => errors.push(error.message));
await page.goto("http://localhost:4319/");
await page.getByText("试一试").waitFor({ timeout: 15_000 });
await page.waitForTimeout(1500);
await page.screenshot({ path: join(packed, "tried.png") });
for (const { shown } of used) {
	if (shown && !(await page.locator(shown).count()))
		errors.push(`Nothing on the page is ${shown}`);
}
// The conversation is downloaded when it opens.
if (has("yueagent")) {
	await page.keyboard.press("Escape");
	const button = page.getByRole("button", { name: /对话|助手/ }).first();
	if (await button.count()) await button.click();
	else errors.push("No button for the conversation");
	await page.waitForTimeout(2500);
	await page.screenshot({ path: join(packed, "tried-chat.png") });
}
await browser.close();
await server.close();
if (errors.length) throw new Error(errors.join("\n"));
console.log(`Used together: ${files.join(", ")}`);
process.exit(0);
