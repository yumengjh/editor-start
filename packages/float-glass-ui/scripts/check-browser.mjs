import { chromium, expect } from "@playwright/test";
import { preview } from "vite";

async function verify(browser, width, url) {
	const page = await browser.newPage({
		viewport: { width, height: 844 },
		hasTouch: width < 720,
		permissions: ["clipboard-write", "clipboard-read"],
		reducedMotion: width < 720 ? "reduce" : "no-preference",
	});
	const errors = [];
	page.on("pageerror", (error) => errors.push(error.message));
	page.setDefaultTimeout(5000);
	await page.goto(url + "?demo=TextField");
	const stage = page.frameLocator('iframe[title="交互示例"]');
	const select = page.getByRole("combobox", { name: "选择组件" });
	const button = (name) => page.getByRole("button", { name, exact: true });
	async function show(name) {
		if (width < 720) await select.selectOption({ label: name });
		else await button(name).click();
	}
	const input = stage.getByRole("textbox");
	await input.fill("");
	await expect(stage.getByRole("alert")).toBeVisible();
	await expect(input).toHaveAttribute("aria-invalid", "true");
	await input.fill("湖畔");
	await expect(stage.getByRole("alert")).toHaveCount(0);
	await button("查看代码").click();
	await button("复制代码").click();
	await expect(button("已复制")).toBeVisible();
	expect(await page.evaluate(() => navigator.clipboard.readText())).toContain(
		"<UI.TextField",
	);
	await button("返回预览").click();
	await expect(input).toHaveValue("湖畔");
	await button("查看代码").click();
	await show("表单弹窗");
	await expect(page.locator(".recipe code")).toContainText("UI.FormDialog");
	await page.reload();
	await button("返回预览").click();
	const save = stage.getByRole("button", { name: "保存" });
	await input.fill("  ");
	await save.click();
	await expect(stage.getByRole("alert")).toBeVisible();
	await expect(input).toBeFocused();
	await input.fill("旅行");
	await save.click();
	await expect(stage.locator("dialog")).toHaveCount(0);
	await expect(stage.getByRole("heading", { name: "旅行" })).toBeVisible();
	await show("下拉选择");
	const album = stage.getByRole("combobox", { name: "切换相册" });
	const arrow = () =>
		album.evaluate((el) => {
			const icon = getComputedStyle(el, "::picker-icon");
			return [icon.transform, icon.backgroundColor, icon.width, icon.height];
		});
	const closedArrow = await arrow();
	if (width < 720) await album.tap();
	else await album.click();
	await expect(stage.locator("select:open")).toHaveCount(1);
	await expect(album).toHaveCSS("appearance", "base-select");
	expect(await arrow()).toEqual(closedArrow);
	const durations = await album.evaluate(
		(el) => getComputedStyle(el, "::picker(select)").transitionDuration,
	);
	if (width < 720) {
		expect(durations).toBe("0s");
		await stage.getByRole("option", { name: "星空" }).tap();
	} else {
		expect(durations).not.toBe("0s");
		await page.keyboard.press("ArrowDown");
		await page.keyboard.press("Escape");
		await expect(album).toHaveValue("lake");
		await album.click();
		await page.keyboard.press("End");
		await page.keyboard.press("Enter");
	}
	await expect(stage.locator("select:open")).toHaveCount(0);
	await expect(album).toHaveValue("night");
	expect(await arrow()).toEqual(closedArrow);
	await expect(stage.locator(".stage-photo")).toHaveAttribute(
		"data-photo",
		"night",
	);
	await show("图标按钮");
	const pin = stage.locator(".stage-sample button");
	const glyph = () =>
		pin.locator("svg").evaluate((el) => {
			const box = el.getBoundingClientRect();
			return [el.innerHTML, getComputedStyle(el).color, box.width, box.height];
		});
	await pin.hover();
	const before = await glyph();
	await page.mouse.down();
	await page.waitForTimeout(120);
	expect(await glyph()).toEqual(before);
	await page.mouse.up();
	await expect(pin).toHaveAttribute("aria-label", "取消置顶");
	expect(await glyph()).toEqual(before);
	await show("复选框");
	await stage.getByRole("checkbox").uncheck();
	await expect(stage.locator(".stage-caption p")).toHaveCount(0);
	await show("多行输入");
	await input.fill("test");
	await expect(stage.getByText("4 / 120")).toBeVisible();
	await show("按钮");
	await save.click();
	await expect(stage.getByRole("button", { name: "保存中" })).toBeDisabled();
	await expect(save).toBeEnabled();
	await button("深色").click();
	const catalog = await page
		.locator(".catalog-select option")
		.evaluateAll((options) => options.map((o) => o.value));
	for (let i = 0; i < catalog.length; i++) {
		await button("下一个").click();
		const id = catalog[(catalog.indexOf("Button") + i + 1) % catalog.length];
		await expect(stage.locator(".stage")).toHaveAttribute("data-example", id);
		await expect(stage.locator(".stage-sample > *").first()).toBeAttached();
		expect(
			await page.evaluate(() => document.documentElement.scrollWidth),
		).toBeLessThanOrEqual(width);
	}
	expect(errors).toEqual([]);
	console.log(
		`${width}px: ${catalog.length} demos, form retry, code sharing, input and loading states passed`,
	);
	await page.close();
}

const server = await preview({
	root: "examples",
	configFile: false,
	preview: { host: "127.0.0.1", port: 0 },
});
let browser;
try {
	browser = await chromium.launch({
		executablePath: process.env.CHROMIUM_PATH,
	});
	const url = server.resolvedUrls.local[0];
	for (const width of [1366, 390]) await verify(browser, width, url);
} finally {
	await browser?.close();
	await server.close();
}
