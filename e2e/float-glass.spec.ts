import {
	devices,
	expect,
	type Locator,
	type Page,
	test,
} from "@playwright/test";
import { WITH_HEADER } from "./header";

/* The editor in 浮岛 (`@yumg/float-glass`): islands over a page that is all text. */

// The look comes from the address, whatever the rest of the suite runs in.
test.use({ storageState: WITH_HEADER });

const MOD = process.platform === "darwin" ? "Meta" : "Control";
const header = (page: Page) => page.locator(".fo-topbar");
const tools = (page: Page) => page.locator(".fo-format-toolbar");
const scroller = (page: Page) => page.locator(".fo-editor-scroller");
const paragraph = (page: Page) =>
	page.locator(".fo-blocks .fo-tb-paragraph [data-rich]");

let errors: string[] = [];

async function open(page: Page) {
	page.on("pageerror", (e) => errors.push(e.message));
	await page.goto("/?skin=float-glass");
	await expect(paragraph(page).first()).toBeVisible();
	await expect(page.locator(".folio")).toHaveAttribute(
		"data-skin",
		"float-glass",
	);
}
test.beforeEach(() => {
	errors = [];
});
test.afterEach(() => {
	expect(errors).toEqual([]);
});

const box = async (target: Locator) => {
	const found = await target.boundingBox();
	if (!found) throw new Error("not on the page");
	return { ...found, bottom: found.y + found.height };
};
/** Once nothing moves any more: where it opens to, not where it starts. */
const settled = async (target: Locator) => {
	await target.evaluate((el) =>
		Promise.all(el.getAnimations().map((a) => a.finished)),
	);
	return box(target);
};

/** What floats over the text: every element of the chrome that is glass. */
const islands = (page: Page) =>
	page.evaluate(() =>
		[
			...document.querySelectorAll(
				".fo-topbar-group, .fo-format-toolbar, .fo-statusbar, .fo-outline, .fo-find",
			),
		]
			.filter((el) => {
				const style = getComputedStyle(el);
				return (
					style.backdropFilter !== "none" &&
					style.visibility === "visible" &&
					el.getClientRects().length > 0
				);
			})
			.map((el) => {
				const { left, right, top, bottom } = el.getBoundingClientRect();
				return { name: el.className, left, right, top, bottom };
			}),
	);

test("the tools are over the text in a row of their own, or under it", async ({
	page,
}) => {
	await page.setViewportSize({ width: 1440, height: 900 });
	await open(page);
	const folio = page.locator(".folio");
	await expect(folio).toHaveAttribute("data-toolbar", "top");
	const [top, row] = [await box(header(page)), await box(tools(page))];
	expect(row.y - top.bottom).toBeCloseTo(8, 0);
	expect((await box(page.locator(".fo-blocks > *").first())).y).toBeGreaterThan(
		row.bottom,
	);
	await paragraph(page).first().click();
	await page.locator(".fo-type-select").first().click();
	await expect(page.locator("[data-side]").last()).toHaveAttribute(
		"data-side",
		"below",
	);
	await page.keyboard.press("Escape");
	await page.keyboard.press(`${MOD}+f`);
	expect((await settled(page.locator(".fo-find"))).y).toBeGreaterThanOrEqual(
		row.bottom + 4,
	);
	await page.keyboard.press("Escape");

	// What the look does by itself.
	await folio.evaluate((el) => el.setAttribute("data-toolbar", "bottom"));
	expect((await box(tools(page))).bottom).toBeCloseTo(900 - 14, 0);
	const insert = tools(page).locator(".fo-insert-btn");
	await insert.click();
	const menu = page.locator(".folio-layer .fo-floating:not([data-leaving])");
	expect((await settled(menu)).bottom).toBeCloseTo(
		(await box(insert)).y - 12,
		0,
	);
});

test("code in a line has the text's color, a to-do's box the text's size", async ({
	page,
}) => {
	await open(page);
	const color = (target: Locator) =>
		target.evaluate((el) => getComputedStyle(el).color);
	for (const theme of ["light", "dark"]) {
		await page
			.locator(".folio")
			.evaluate((el, to) => el.setAttribute("data-theme", to), theme);
		expect(await color(page.locator(".fo-blocks .fo-rich code").first())).toBe(
			await color(paragraph(page).first()),
		);
	}

	const todo = page.locator(".fo-blocks .fo-tb-todo").first();
	const mark = todo.locator(".fo-todo-box");
	await todo.scrollIntoViewIfNeeded();
	await page.locator(".fo-workspace").evaluate((el) => {
		(el as HTMLElement).style.fontSize = "24px";
	});
	expect((await box(mark)).height).toBeCloseTo(24, 0);
	const text = await todo.locator("[data-rich]").evaluate((el) => {
		const range = document.createRange();
		range.selectNodeContents(el);
		const { top, height } = range.getClientRects()[0];
		return top + height / 2;
	});
	const at = await box(mark);
	expect(Math.abs(at.y + at.height / 2 - text)).toBeLessThan(3);
});

test("the box and the line through a finished to-do go by the size of the text", async ({
	page,
}) => {
	await open(page);
	const field = paragraph(page).first();
	await field.click();
	const big = (text: string) => `<span style="font-size: 28px">${text}</span>`;
	await field.evaluate(
		(el, text) => {
			const data = new DataTransfer();
			data.setData("text/plain", text);
			el.dispatchEvent(
				new ClipboardEvent("paste", {
					clipboardData: data,
					bubbles: true,
					cancelable: true,
				}),
			);
		},
		[
			`- [x] ${big("all large")}`,
			`- [x] usual ${big("between")} usual`,
			'- [ ] <span style="font-size: 12px">small one</span>',
		].join("\n"),
	);
	const todo = (text: string) =>
		page.locator(".fo-tb-todo.sized", { hasText: text });
	for (const [text, size] of [
		["all large", 28],
		["between", 16],
		["small one", 12],
	] as const) {
		const mark = await box(todo(text).locator(".fo-todo-box"));
		expect(mark.height, text).toBeCloseTo(size, 0);
		const start = await box(todo(text).locator("[data-rich] span").first());
		expect(
			Math.abs(mark.y + mark.height / 2 - start.y - start.height / 2),
			text,
		).toBeLessThan(2);
	}
	// Drawn by each piece itself, not by the line around them.
	const line = (target: Locator) =>
		target.evaluate((el) => getComputedStyle(el).textDecorationLine);
	const mixed = todo("between").locator("[data-rich]");
	expect(await line(mixed)).toBe("none");
	await expect(mixed.locator("span")).toHaveCount(3);
	for (const piece of await mixed.locator("span").all())
		expect(await line(piece)).toBe("line-through");
	expect(await line(todo("small one").locator("[data-rich] span"))).toBe(
		"none",
	);
});

test("the next to-do goes on in the size of the text, also what is composed", async ({
	page,
	context,
}) => {
	await open(page);
	const field = paragraph(page).first();
	await field.click();
	await field.evaluate((el) => {
		const data = new DataTransfer();
		data.setData("text/plain", '- [ ] <span style="font-size: 28px">one</span>\n- [ ] x');
		el.dispatchEvent(
			new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }),
		);
	});
	const one = page.locator(".fo-tb-todo.sized", { hasText: "one" });
	await one.locator("[data-rich]").click();
	await page.keyboard.press("Enter");
	const next = page.locator(".fo-tb-todo:focus-within");
	const height = async () => (await box(next.locator(".fo-todo-box"))).height;
	const size = () =>
		next.locator("[data-rich]").evaluate((el) => {
			const text = el.querySelector("span") ?? el;
			return getComputedStyle(text).fontSize;
		});
	/** The middle of the box from the top of the line, in one go: the page may be scrolling. */
	const middle = () =>
		next.evaluate((el) => {
			const [mark, line] = [".fo-todo-box", "[data-rich]"].map((part) =>
				(el.querySelector(part) as Element).getBoundingClientRect(),
			);
			return mark.top + mark.height / 2 - line.top;
		});
	// Before anything is written, and it does not jump when it is.
	await expect(next.locator("[data-rich]")).toHaveText("");
	expect(await height()).toBeCloseTo(28, 0);
	expect(await size()).toBe("28px");
	const empty = await middle();
	const cdp = await context.newCDPSession(page);
	await cdp.send("Input.imeSetComposition", { text: "er", selectionStart: 2, selectionEnd: 2 });
	expect(await height()).toBeCloseTo(28, 0);
	await cdp.send("Input.insertText", { text: "二" });
	await expect(next.locator("[data-rich] span")).toHaveText("二");
	expect(await size()).toBe("28px");
	expect(Math.abs((await middle()) - empty)).toBeLessThan(1.5);

	// Typed, then all of it deleted and written again.
	await page.keyboard.press("Enter");
	await page.keyboard.type("3");
	await expect(next.locator("[data-rich] span")).toHaveText("3");
	await page.keyboard.press("Backspace");
	await page.keyboard.type("4");
	expect(await size()).toBe("28px");

	// Enter on an empty one ends the list, and the size with it.
	await page.keyboard.press("Enter");
	await page.keyboard.press("Enter");
	await page.keyboard.type("after");
	const after = paragraph(page).filter({ hasText: "after" });
	await expect(after).toHaveText("after");
	await expect(after.locator("span")).toHaveCount(0);
});

test("where the tools do not fit, the wheel slides them", async ({ page }) => {
	await page.setViewportSize({ width: 760, height: 700 });
	await open(page);
	// Saved, as nearly always: not worth a place on the text.
	await expect(page.locator(".fo-save-state")).toBeHidden();
	const last = tools(page).getByRole("button").last();
	const end = async () => {
		const [a, b] = [await box(last), await box(tools(page))];
		return a.x + a.width - (b.x + b.width);
	};
	expect(await end()).toBeGreaterThan(0);
	await tools(page).hover();
	await page.mouse.wheel(0, 2000);
	await expect.poll(end).toBeLessThanOrEqual(0);
	// Over the text the wheel is the text's
	await scroller(page).hover();
	await page.mouse.wheel(0, 300);
	await expect
		.poll(() => scroller(page).evaluate((el) => el.scrollTop))
		.toBeGreaterThan(0);
});

async function expectApart(page: Page, width: number) {
	const all = await islands(page);
	for (const [i, a] of all.entries()) {
		expect(a.left, a.name).toBeGreaterThanOrEqual(11);
		expect(a.right, a.name).toBeLessThanOrEqual(width - 11);
		for (const b of all.slice(i + 1)) {
			const apart =
				a.right <= b.left ||
				b.right <= a.left ||
				a.bottom <= b.top ||
				b.bottom <= a.top;
			expect(apart, `${a.name} and ${b.name} at ${width}`).toBe(true);
		}
	}
	return all;
}

/** Glass within glass blurs what is blurred already. */
const nestedGlass = (page: Page) =>
	page.evaluate(() => {
		const glass = (el: Element) =>
			getComputedStyle(el).backdropFilter !== "none";
		return [...document.querySelectorAll(".folio *, .folio-layer *")]
			.filter(glass)
			.filter((el) => {
				for (let up = el.parentElement; up; up = up.parentElement)
					if (glass(up)) return true;
				return false;
			})
			.map((el) => el.className);
	});

test.describe("on a desktop", () => {
	test.use({ viewport: { width: 1440, height: 900 } });

	test("the chrome is islands that keep clear of each other at every width", async ({
		page,
	}) => {
		await open(page);
		await expect(page.locator(".folio-layer").first()).toHaveAttribute(
			"data-skin",
			"float-glass",
		);
		await paragraph(page).first().click();
		for (const width of [1440, 1280, 1100, 820, 390]) {
			await page.setViewportSize({ width, height: 900 });
			await expect
				.poll(async () => {
					const at = await box(scroller(page));
					return at.x + at.width;
				})
				.toBe(width);
			const all = await expectApart(page, width);
			expect(all.length).toBeGreaterThanOrEqual(3);
			// No bars: the text has the whole height.
			expect(await box(scroller(page))).toMatchObject({ y: 0, height: 900 });
		}
		expect(await nestedGlass(page)).toEqual([]);
	});

	test("text runs behind the islands, and neither end of it stops there", async ({
		page,
	}) => {
		await open(page);
		const top = await box(tools(page));
		const { height } = page.viewportSize() as { height: number };
		expect(
			(await box(page.locator(".fo-blocks .fo-blk").first())).y,
		).toBeGreaterThan(top.bottom);

		// Typing at the end keeps the caret on the page.
		const last = page.locator(".fo-blocks [data-rich]").last();
		await last.click();
		await page.keyboard.press(`${MOD}+End`);
		await page.keyboard.press("End");
		for (let i = 0; i < 12; i++) {
			await page.keyboard.press("Enter");
			await page.keyboard.type(`line ${i}`);
		}
		const line = page
			.locator(".fo-blocks")
			.getByText("line 11", { exact: true });
		await expect(line).toBeVisible();
		await expect
			.poll(async () => (await box(line)).bottom)
			.toBeLessThanOrEqual(height - 20);

		await scroller(page).evaluate((el) => {
			el.scrollTop = el.scrollHeight;
		});
		await expect
			.poll(async () => (await box(page.locator(".fo-blk").last())).bottom)
			.toBeLessThan(height - 20);
		// Something is under the islands now, and shows through.
		const under = await page.locator(".fo-blocks .fo-blk").evaluateAll(
			(all, edge) =>
				all.filter((el) => {
					const { top, bottom } = el.getBoundingClientRect();
					return bottom > 0 && top < edge;
				}).length,
			top.bottom,
		);
		expect(under).toBeGreaterThan(0);

		// A heading that is jumped to stops below them.
		await page.locator(".fo-outline .fo-heading").nth(1).click();
		const heading = page.locator(".fo-blk-heading").nth(1);
		await expect
			.poll(async () => Math.round((await box(heading)).y))
			.toBeGreaterThanOrEqual(top.bottom);
		await expect
			.poll(async () => (await box(heading)).y)
			.toBeLessThan(top.bottom + 60);
	});

	test("a click between the islands of the header reaches the text", async ({
		page,
	}) => {
		await open(page);
		const groups = page.locator(".fo-topbar-group");
		const first = await box(groups.first());
		const second = await box(groups.nth(1));
		const hit = await page.evaluate(
			([x, y]) =>
				Boolean(document.elementFromPoint(x, y)?.closest(".fo-topbar")),
			[(first.x + first.width + second.x) / 2, first.y + first.height / 2],
		);
		expect(hit).toBe(false);
	});

	test("a menu grows out of its button and goes back into it", async ({
		page,
	}) => {
		await open(page);
		await paragraph(page).first().click();
		const button = tools(page).locator(".fo-insert-btn");
		await button.click();
		await expect(button).toHaveAttribute("aria-expanded", "true");
		const menu = page.locator(".folio-layer .fo-floating:not([data-leaving])");
		const from = await box(button);
		const to = await settled(menu);
		expect(to.y).toBeCloseTo(from.bottom + 12, 0);
		const origin = await menu.evaluate((el) =>
			getComputedStyle(el).transformOrigin.split(" ").map(Number.parseFloat),
		);
		expect(to.x + origin[0]).toBeCloseTo(from.x + from.width / 2, 0);
		expect(to.y + origin[1]).toBeCloseTo(from.y + from.height / 2, 0);

		await page.evaluate(() => {
			const seen = window as never as { left: string[] };
			seen.left = [];
			new MutationObserver((all) => {
				for (const { target } of all)
					seen.left.push((target as HTMLElement).className);
			}).observe(document.body, {
				attributeFilter: ["data-leaving"],
				subtree: true,
			});
		});
		await page.keyboard.press("Escape");
		await expect(page.locator(".folio-layer .fo-floating")).toHaveCount(0);
		const left = await page.evaluate(
			() => (window as never as { left: string[] }).left,
		);
		expect(left).toHaveLength(1);
		await expect(button).toHaveAttribute("aria-expanded", "false");
	});

	test("the table size grows away from the tools", async ({
		page,
	}) => {
		await page.setViewportSize({ width: 1280, height: 720 });
		await open(page);
		await paragraph(page).first().click();
		await tools(page)
			.getByRole("button", { name: "表格", exact: true })
			.click();
		const menu = page.locator(".fo-table-menu:not([data-leaving])");
		const before = await settled(menu);
		for (let rows = 1; rows <= 20; rows++)
			await menu
				.getByRole("button", { name: `${rows} 行 × 3 列`, exact: true })
				.hover();
		const after = await box(menu);
		expect(after.height).toBeGreaterThan(before.height + 200);
		expect(after.y).toBeCloseTo(before.y, 0);
		expect(after.bottom).toBeLessThanOrEqual(720 - 8);
		await menu
			.getByRole("button", { name: "20 行 × 3 列", exact: true })
			.click();
		await expect(
			page.locator(".fo-table-block").first().locator("tr"),
		).toHaveCount(20);
	});

	test("with less motion asked for, a menu just goes", async ({ page }) => {
		await page.emulateMedia({ reducedMotion: "reduce" });
		await open(page);
		await tools(page).locator(".fo-insert-btn").click();
		const menu = page.locator(".folio-layer .fo-floating");
		await expect(menu).toHaveCSS("--fo-leave", "0");
		await page.keyboard.press("Escape");
		expect(await menu.count()).toBe(0);
	});

	test("the header's panels open inside the page and below their button", async ({
		page,
	}) => {
		await open(page);
		const button = page.getByRole("button", { name: "显示设置" });
		await button.click();
		const panel = page.locator(".folio-layer .fo-floating:not([data-leaving])");
		const to = await settled(panel);
		expect(to.y).toBeCloseTo((await box(button)).bottom + 12, 0);
		expect(to.x + to.width).toBeLessThanOrEqual(1440 - 8);
		expect(await nestedGlass(page)).toEqual([]);
	});

	test("find has its own island, and what it finds is not under one", async ({
		page,
	}) => {
		await open(page);
		await paragraph(page).first().click();
		await page.keyboard.press(`${MOD}+f`);
		const find = page.locator(".fo-find");
		await expect(find).toBeVisible();
		await settled(find);
		await expectApart(page, 1440);
		const top = await box(find);
		expect(top.y).toBeGreaterThan((await box(tools(page))).bottom);

		await find.locator(".fo-find-input").fill("代码与表格");
		const found = () =>
			page.evaluate(() => {
				const [at] = CSS.highlights.get("fo-find-current") ?? [];
				if (!at) return null;
				const range = document.createRange();
				range.setStart(at.startContainer, at.startOffset);
				range.setEnd(at.endContainer, at.endOffset);
				const { top, bottom } = range.getBoundingClientRect();
				return { top, bottom };
			});
		await expect
			.poll(async () => (await found())?.top ?? 0)
			.toBeGreaterThan(top.y);
		await expect
			.poll(async () => (await found())?.bottom ?? 9999)
			.toBeLessThan(900);
		await page.keyboard.press("Escape");
		await expect(find).toHaveCount(0);
	});

	// Long documents work out themselves where to scroll to.
	for (const long of ["0", "1"])
		test(`a heading picked in the outline stops below the header, in every view (virtual: ${long})`, async ({
			page,
		}) => {
			page.on("pageerror", (e) => errors.push(e.message));
			await page.goto(
				`/?skin=float-glass&virtualize=${long}&virtualSource=${long}&virtualPreview=${long}`,
			);
			const field = paragraph(page).first();
			await field.click();
			await field.evaluate((el) => {
				const data = new DataTransfer();
				const parts = Array.from(
					{ length: 60 },
					(_, i) => `## Part ${i}\n\nOne line.\n\nAnother one.`,
				);
				data.setData("text/plain", parts.join("\n\n"));
				el.dispatchEvent(
					new ClipboardEvent("paste", {
						clipboardData: data,
						bubbles: true,
						cancelable: true,
					}),
				);
			});
			const views = {
				所见即所得: ".fo-blocks .fo-tb-heading",
				源码: long === "1" ? ".cm-line" : ".fo-code-area-layer .fo-ln",
				预览: ".fo-preview h2",
			};
			for (const [mode, lines] of Object.entries(views)) {
				await page.getByRole("tab", { name: mode }).click();
				// The other views load when they are first shown.
				await expect(page.locator(lines).first()).toBeVisible();
				// The preview has no tools.
				const some = (await tools(page).count()) ? tools : header;
				const bar = await box(some(page));
				for (const part of ["Part 40", "Part 9"]) {
					await page
						.locator(".fo-outline")
						.getByRole("button", { name: part, exact: true })
						.click();
					const line = page.locator(lines, { hasText: part }).first();
					const below = async () => {
						const at = await line.boundingBox();
						return at ? at.y - bar.bottom : -1;
					};
					const what = `${part} in ${mode}`;
					await expect.poll(below, what).toBeGreaterThanOrEqual(0);
					await expect.poll(below, what).toBeLessThan(60);
				}
			}
		});

	test("its icons and tools come with it and go with it", async ({ page }) => {
		await open(page);
		const history = page.getByRole("button", { name: /^版本历史|^历史版本/ });
		const drawing = () =>
			page
				.getByRole("button", { name: "显示设置" })
				.locator("svg")
				.evaluate((svg) => svg.innerHTML);
		await expect(history).toBeVisible();
		const own = await drawing();
		// Undo is in the header here, and not a second time in the tools.
		await expect(
			page.locator(".folio").getByRole("button", { name: /^撤销/ }),
		).toHaveCount(1);
		await expect(header(page).locator(".fo-topbar-group")).toHaveCount(3);

		const look = page.getByRole("button", { name: /^外观/ });
		await look.click();
		await expect(page.locator(".folio")).not.toHaveAttribute("data-skin");
		expect(await drawing()).not.toBe(own);
		await expect(header(page)).toHaveCSS("position", "static");
		await look.click();
		await expect(page.locator(".folio")).toHaveAttribute(
			"data-skin",
			"float-glass",
		);
		expect(await drawing()).toBe(own);
	});

	test("without glass the islands are solid", async ({ page }) => {
		await open(page);
		const island = page.locator(".fo-topbar-group").first();
		await expect(island).not.toHaveCSS("backdrop-filter", "none");
		await page.evaluate(() => {
			document.documentElement.dataset.glass = "off";
		});
		await expect(island).toHaveCSS("backdrop-filter", "none");
		await expect(tools(page)).toHaveCSS("backdrop-filter", "none");
		await expect(island).toHaveCSS("background-color", "rgb(255, 255, 255)");
	});

	test("a page that asks for liquid glass gets clearer islands, not without glass", async ({
		page,
	}) => {
		await open(page);
		const island = page.locator(".fo-topbar-group").first();
		const look = () =>
			island.evaluate((el) => {
				const { backgroundColor, backdropFilter, boxShadow } =
					getComputedStyle(el);
				return [backgroundColor, backdropFilter, boxShadow];
			});
		const set = (name: string, value: string) =>
			page.evaluate(([name, value]) => {
				document.documentElement.dataset[name] = value;
			}, [name, value]);
		const frosted = await look();
		await set("liquid", "on");
		const liquid = await look();
		expect(liquid[0]).toBe("rgba(220, 223, 233, 0.56)");
		expect(liquid[1]).toContain("blur(4px)");
		expect(liquid[2]).not.toBe(frosted[2]);
		await set("glass", "off");
		await expect(island).toHaveCSS("backdrop-filter", "none");
		await expect(island).toHaveCSS("background-color", "rgb(255, 255, 255)");
	});

	test("version history is in the look, and comes back to the text", async ({
		page,
	}) => {
		await open(page);
		await paragraph(page).first().click();
		await page.keyboard.type("new ");
		await page.getByRole("button", { name: /^版本历史|^历史版本/ }).click();
		const versions = page.locator(".fo-versions");
		await expect(versions).toBeVisible();
		await page.locator(".fo-versions-save").click();
		await page.locator(".fo-versions-side-head input").first().fill("one");
		await page.keyboard.press("Enter");
		await expect(page.locator(".fo-versions-item")).toHaveCount(1);
		expect(await nestedGlass(page)).toEqual([]);
		await versions.getByRole("button", { name: "返回" }).click();
		await expect(versions).toHaveCount(0);
		await expect(tools(page)).toBeVisible();
	});
});

test.describe("on a phone", () => {
	const { defaultBrowserType: _, ...phone } = devices["iPhone 13"];
	test.use(phone);

	test("the keyboard toolbar takes the place of the tools, as one island", async ({
		page,
	}) => {
		await open(page);
		const size = page.viewportSize() ?? { width: 0, height: 0 };
		await expectApart(page, size.width);
		await paragraph(page).first().tap();
		const dock = page.locator(".fo-dock[data-open]");
		await expect(dock).toBeVisible();
		if (await tools(page).count())
			await expect(tools(page)).toHaveCSS("visibility", "hidden");
		const bar = await settled(page.locator(".fo-dock-bar"));
		expect(bar.height).toBe(48);
		expect(bar.x).toBeGreaterThanOrEqual(12);
		expect(bar.x + bar.width).toBeLessThanOrEqual(size.width - 12);
		// The text goes on behind it.
		expect((await box(scroller(page))).bottom).toBeGreaterThan(bar.y);

		await scroller(page).evaluate((el) => {
			el.scrollTop = el.scrollHeight;
		});
		await expect
			.poll(async () => (await box(page.locator(".fo-blk").last())).bottom)
			.toBeLessThan(bar.y);
	});

	test("what opens from the keyboard toolbar floats, and keeps the focus", async ({
		page,
	}) => {
		await open(page);
		const text = paragraph(page).first();
		await text.tap();
		const dock = page.locator(".fo-dock[data-open]");
		await expect(dock).toBeVisible();
		await dock.locator(".fo-dock-items .fo-icon-btn").first().tap();
		const panel = page.locator(".fo-dock-popover[data-open]");
		await expect(panel).toBeVisible();
		const size = page.viewportSize() ?? { width: 0, height: 0 };
		const at = await settled(panel);
		expect(at.x).toBeGreaterThanOrEqual(8);
		expect(at.x + at.width).toBeLessThanOrEqual(size.width - 8);
		expect(at.bottom).toBeLessThanOrEqual(
			(await box(page.locator(".fo-dock-bar"))).y,
		);
		await expect(text).toBeFocused();
	});

	test("other buttons slide in as those of before slide out", async ({
		page,
	}) => {
		await open(page);
		const text = paragraph(page).first();
		const item = page.locator(".fo-blk-bulleted [data-rich]").first();
		await text.tap();
		await expect(page.locator(".fo-dock[data-open]")).toBeVisible();
		const rows = page.locator(".fo-dock-items");
		await expect(rows).toHaveCount(1);
		/** Where the rows are in every frame, from the bar's left side. */
		const record = () =>
			page.evaluate(() => {
				const frames: { side?: string; x: number }[][] = [];
				const bar = document.querySelector(".fo-dock-bar") as HTMLElement;
				const width = bar.clientWidth;
				const end = performance.now() + 900;
				const tick = () => {
					frames.push(
						[...bar.querySelectorAll<HTMLElement>(".fo-dock-items")].map(
							(row) => ({
								side: row.dataset.side,
								x:
									row.getBoundingClientRect().left -
									bar.getBoundingClientRect().left,
							}),
						),
					);
					if (performance.now() < end) requestAnimationFrame(tick);
				};
				tick();
				return new Promise<{ width: number; frames: typeof frames }>((done) =>
					setTimeout(() => done({ width, frames }), 950),
				);
			});
		for (const [target, side] of [
			[item, "before"],
			[text, "after"],
		] as const) {
			const seen = record();
			await target.tap();
			const { width, frames } = await seen;
			const both = frames.filter((rows) => rows.length === 2);
			expect(both.length).toBeGreaterThan(3);
			for (const pair of both) {
				const old = pair.find((row) => row.side);
				const now = pair.find((row) => !row.side);
				if (!old || !now) throw new Error("no two rows");
				expect(old.side).toBe(side);
				// One strip: nothing between them, nothing over the other.
				expect(Math.abs(Math.abs(now.x - old.x) - width)).toBeLessThan(2);
			}
			// It begins where the old buttons were, and does not jump there.
			expect(Math.abs(both[0].find((row) => row.side)?.x ?? 99)).toBeLessThan(
				width / 3,
			);
			await expect(rows).toHaveCount(1);
			await expect(target).toBeFocused();
		}
	});

	test("with reduced motion the buttons are swapped at once", async ({
		page,
	}) => {
		await page.emulateMedia({ reducedMotion: "reduce" });
		await open(page);
		await paragraph(page).first().tap();
		await expect(page.locator(".fo-dock[data-open]")).toBeVisible();
		await page.locator(".fo-blk-bulleted [data-rich]").first().tap();
		await expect(
			page.locator(".fo-dock-items:not([data-side])").getByRole("button").nth(1),
		).toHaveAccessibleName("无序列表");
		await expect(page.locator(".fo-dock-items")).toHaveCount(1);
	});

	test("find lies over the header, inside the screen", async ({ page }) => {
		await open(page);
		await paragraph(page).first().tap();
		await page.keyboard.press(`${MOD}+f`);
		const find = page.locator(".fo-find");
		await expect(find).toBeVisible();
		const size = page.viewportSize() ?? { width: 0, height: 0 };
		const at = await settled(find);
		expect(at.x).toBeGreaterThanOrEqual(12);
		expect(at.x + at.width).toBeLessThanOrEqual(size.width - 12);
		expect(at.y).toBeLessThanOrEqual((await box(header(page))).y);
		// Smaller, and iOS zooms the page in.
		const text = await find
			.locator(".fo-find-input")
			.evaluate((el) => Number.parseFloat(getComputedStyle(el).fontSize));
		expect(text).toBeGreaterThanOrEqual(16);
	});

	test("the header's buttons slide, and every one is in reach", async ({
		page,
	}) => {
		await open(page);
		const size = page.viewportSize() ?? { width: 0, height: 0 };
		const buttons = page.locator(".fo-topbar button:visible");
		for (const button of await buttons.all()) {
			await button.scrollIntoViewIfNeeded();
			const at = await box(button);
			expect(at.x).toBeGreaterThanOrEqual(8);
			expect(at.x + at.width).toBeLessThanOrEqual(size.width - 8);
		}
		// The page itself never slides sideways.
		expect(
			await page.evaluate(() => document.documentElement.scrollWidth),
		).toBe(size.width);
	});
});

test("the type and the size in the toolbar are as quiet as the icons", async ({
	page,
}) => {
	const type = page.locator(".fo-type-select:not(.fo-size-select)");
	const size = page.locator(".fo-size-select");
	await open(page);
	await paragraph(page).first().click();
	// No words, and as wide as an icon; what it is can still be read out.
	expect((await box(type)).width).toBe(40);
	expect((await box(size)).width).toBeLessThan(44);
	await expect(type.locator(".fo-type-icon svg")).toBeVisible();
	await expect(type.locator(".fo-type-label")).toBeHidden();
	await expect(type).toHaveAccessibleName("转换为  正文");
	expect(await size.innerText()).toMatch(/^\d+$/);

	await type.click();
	const heights = await page
		.locator(".fo-type-menu:not([data-leaving])")
		.locator('[data-look="h1"], [data-look="h2"], [data-look="h3"]')
		.evaluateAll((all) =>
			all.map((el) => Number.parseFloat(getComputedStyle(el).fontSize)),
		);
	expect(heights).toEqual([24, 20, 17]);
	await page.getByRole("menuitem", { name: "二级标题" }).click();
	await expect(type).toHaveAccessibleName("转换为  二级标题");

	await size.click();
	const sizes = page.locator(".fo-size-menu:not([data-leaving])");
	await settled(sizes);
	const [first, second] = [
		await settled(sizes.getByRole("menuitem", { name: "12px" })),
		await settled(sizes.getByRole("menuitem", { name: "13px" })),
	];
	expect(second.y).toBe(first.y);
	await sizes.getByRole("menuitem", { name: "40px" }).click();
	await expect(size).toHaveAccessibleName("字号  40px");
	expect(await size.innerText()).toBe("40");
});
