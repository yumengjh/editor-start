import { readFileSync } from "node:fs";
import { expect, type Page, test } from "@playwright/test";
import { recordsOf } from "./fixtures/storage";

/* Export and import from the home page's menu. The engine: e2e/storage.spec.ts. */

test.use({ storageState: { cookies: [], origins: [] } });

const blocks = (page: Page) => page.locator(".fo-blocks > .fo-blk");
const menu = (page: Page) => page.locator(".home-menu");
const toast = (page: Page) => page.locator('.ui-toast[data-open="true"]');
const button = (page: Page, name: string) =>
	menu(page).getByRole("button", { name, exact: true });

async function open(page: Page, path = "/") {
	await page.goto(path);
	await blocks(page).first().waitFor();
}
async function go(page: Page, row: string) {
	await page.locator('[data-item="homeMore"]').click();
	await button(page, "文件").click();
	await button(page, row).click();
}
async function write(page: Page, words: string) {
	await blocks(page).nth(1).locator("[data-rich]").first().click();
	await page.keyboard.press("End");
	await page.keyboard.type(words);
}
async function save(page: Page) {
	const download = page.waitForEvent("download");
	await button(page, "导出").click();
	return (await download).path();
}
async function choose(page: Page, file: string | { name: string; mimeType: string; buffer: Buffer }) {
	await menu(page).locator('input[type="file"]').setInputFiles(file);
}

test("the data goes into a file and comes back, and that can be undone", async ({ browser, page }) => {
	await open(page);
	await write(page, "从这里来");
	await go(page, "导出数据");
	await expect(menu(page).getByLabel(/^文档正文/)).toBeChecked();
	const file = await save(page);
	await expect(toast(page)).toHaveText("已经导出成一个文件");
	expect(JSON.parse(readFileSync(file, "utf8")).format).toBe("yueditor-data");

	const other = await (await browser.newContext({ locale: "zh-CN" })).newPage();
	await open(other);
	await write(other, "原来的");
	await go(other, "导入数据");
	await choose(other, file);
	// What is here is only replaced when that is chosen.
	const text = menu(other).getByRole("combobox", { name: "文档正文" });
	await expect(text).toHaveValue("skip");
	await expect(button(other, "导入")).toBeDisabled();
	await text.selectOption("replace");
	await expect(menu(other)).toContainText("换掉现在的正文");
	await button(other, "导入").click();
	await expect(menu(other)).toContainText("导入好了");
	await expect(blocks(other).nth(1)).toContainText("从这里来");

	// Also after the menu was closed.
	await other.keyboard.press("Escape");
	await expect(menu(other)).toHaveCount(0);
	await go(other, "导入数据");
	await button(other, "撤回这次导入").click();
	await expect(menu(other)).toContainText("已经撤回");
	await expect(blocks(other).nth(1)).toContainText("原来的");
	await other.context().close();
});

test("keys need a password, and a sealed file its own", async ({ browser, page }) => {
	await open(page);
	await page.evaluate(
		() =>
			new Promise<void>((resolve, reject) => {
				const request = indexedDB.open("yueditor");
				request.onerror = () => reject(request.error);
				request.onsuccess = () => {
					const tx = request.result.transaction("records", "readwrite");
					tx.objectStore("records").put({
						name: "agent/connections",
						doc: "",
						key: "mine",
						at: Date.now(),
						secret: true,
						value: { id: "mine", provider: "openai", key: "sk-test", model: "m", name: "Mine" },
					});
					tx.oncomplete = () => {
						request.result.close();
						resolve();
					};
				};
			}),
	);
	await go(page, "导出数据");
	const keys = menu(page).getByLabel("模型连接和密钥");
	await expect(keys).not.toBeChecked();
	await menu(page).getByText("模型连接和密钥").click();
	await expect(button(page, "导出")).toBeDisabled();
	await expect(menu(page)).toContainText("要设密码才能导出");
	await menu(page).getByLabel("密码").fill("long enough");
	await menu(page).getByLabel("再输一次").fill("long");
	await expect(button(page, "导出")).toBeDisabled();
	await menu(page).getByLabel("再输一次").fill("long enough");
	// Without the first one there is no second to be the same.
	await menu(page).getByLabel("密码").fill("");
	await menu(page).getByText("模型连接和密钥").click();
	await expect(button(page, "导出")).toBeEnabled();
	await menu(page).getByText("模型连接和密钥").click();
	await menu(page).getByLabel("密码").fill("long enough");
	const file = await save(page);
	expect(readFileSync(file, "utf8")).not.toContain("sk-test");
	expect(readFileSync(file, "utf8")).not.toContain("agent/");

	const other = await (await browser.newContext({ locale: "zh-CN" })).newPage();
	await open(other);
	await go(other, "导入数据");
	await choose(other, file);
	await menu(other).getByLabel("密码").fill("wrong");
	await button(other, "打开").click();
	await expect(menu(other).getByRole("alert")).toContainText("密码不对");
	await menu(other).getByLabel("密码").fill("long enough");
	await button(other, "打开").click();
	await expect(menu(other).getByRole("combobox", { name: "模型连接和密钥" })).toHaveValue("merge");
	await button(other, "导入").click();
	await expect(menu(other)).toContainText("导入好了");
	expect((await recordsOf(other)).map(({ key }) => key)).toContain("mine");
	await other.context().close();
});

test("a conversation comes in at once, and only into the list", async ({ browser, page }) => {
	const side = (of: Page) => of.locator(".fo-side");
	await open(page);
	await page.locator('[data-item="agentChat"]').click();
	await side(page).locator("textarea").first().fill("这是什么");
	await side(page).locator("textarea").first().press("Enter");
	await expect(side(page)).toContainText("可以试试", { timeout: 15_000 });
	await expect
		.poll(async () => (await recordsOf(page)).map(({ name }) => name))
		.toContain("agent/talks");
	await go(page, "导出数据");
	const file = await save(page);

	const other = await (await browser.newContext({ locale: "zh-CN" })).newPage();
	await open(other);
	await other.locator('[data-item="agentChat"]').click();
	await expect(side(other).locator("textarea").first()).toBeVisible();
	await go(other, "导入数据");
	await choose(other, file);
	await button(other, "导入").click();
	await expect(menu(other)).toContainText("导入好了");
	await other.locator('[data-item="homeMore"]').click();
	await expect(menu(other)).toHaveCount(0);
	await expect(side(other)).not.toContainText("可以试试");
	await side(other).getByRole("button", { name: "历史", exact: true }).first().click();
	await expect(other.getByText("这是什么").last()).toBeVisible();
	await other.context().close();
});

test("something else is not taken for exported data", async ({ page }) => {
	await open(page);
	await go(page, "导入数据");
	await choose(page, { name: "a.json", mimeType: "application/json", buffer: Buffer.from("{}") });
	await expect(menu(page).getByRole("alert")).toContainText("这不是导出的数据文件");
	await expect(button(page, "换一个文件")).toBeVisible();
});
