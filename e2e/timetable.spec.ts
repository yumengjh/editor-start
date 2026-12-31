import { readFileSync } from "node:fs";
import { devices, expect, type Page, test } from "@playwright/test";

/*
 * The timetable (packages/timetable): by itself, filling a page, and as a block
 * of a document, with a mouse and with a finger. It is always the same moment:
 * Tuesday of the sixth week, 9:20.
 */

const { defaultBrowserType: _, ...phone } = devices["iPhone 13"];
const NOW = "2027-04-06T09:20:00";
const dists: Record<string, URL> = {
	timetable: new URL("../packages/timetable/dist/", import.meta.url),
	glass: new URL("../packages/float-glass/dist/", import.meta.url),
	"": new URL("../packages/folio/dist/", import.meta.url),
};

const LESSONS = `start: 2027-03-01
weeks: 18
periods: 08:00-08:45, 08:55-09:40, 10:00-10:45, 10:55-11:40, 14:00-14:45, 14:55-15:40, 16:00-16:45, 16:55-17:40, 19:00-19:45, 19:55-20:40
Mon 1-2 | 高等数学 | A201 | 张老师 | 1-16
Tue 1-2 | 大学物理 | 实验楼 305 | 陈老师 | 2-16 even
Tue 3-4 | 英语 | B104 | 周老师
Tue 5-6 | 程序设计 | 机房 2 | 林老师
Wed 3-4 | 高等数学 | A201 | 张老师 | 1-16
Thu 1-2 | 英语 | B104 | 周老师
Fri 3-4 | 体育 | 操场`;
const NOTE = `上面一段\n\n\`\`\`timetable\n${LESSONS}\n\`\`\`\n\n下面一段`;

interface Setup {
	/** Lines of a table by itself, or a whole document. */
	lines?: string;
	note?: string;
	glass?: boolean;
	options?: string;
	now?: string;
}

async function open(page: Page, setup: Setup = {}) {
	const { lines = LESSONS, note, glass = false, options = "{}", now = NOW } = setup;
	const skin = glass ? ' data-skin="float-glass"' : "";
	const own = `window.view = createTimetable(document.querySelector("#a"), { table: readTimetable(${JSON.stringify(lines)}), locale: "zh", fill: true, now, onChange: (table) => { window.table = table; }, ...(${options}) });`;
	const editor = `window.a = createEditor("#a", { locale: "zh", versions: false, ${glass ? "skin: floatGlass," : ""} plugins: [timetablePlugin({ now })], defaultValue: ${JSON.stringify(note)}, ...(${options}) });`;
	await page.route("http://folio.test/**", (route) => {
		const [, dir, file] =
			new URL(route.request().url()).pathname.match(
				/^\/(?:(timetable|glass)\/)?(.*)$/,
			) ?? [];
		if (file)
			return route.fulfill({
				contentType: file.endsWith(".css") ? "text/css" : "text/javascript",
				body: readFileSync(new URL(file, dists[dir ?? ""])),
			});
		return route.fulfill({
			contentType: "text/html",
			body: `<!doctype html><html lang="zh"${skin}><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><link rel="stylesheet" href="/style.css"><link rel="stylesheet" href="/glass/style.css"><link rel="stylesheet" href="/timetable/style.css"><style>body{margin:0;background:var(--ui-paper,#fff);font-family:system-ui}</style></head><body><div id="a" style="height:100vh;${note === undefined ? "padding:10px;box-sizing:border-box" : ""}"></div><script type="module">
import { createEditor } from "/folio.standalone.js";
${glass ? 'import { floatGlass } from "/glass/index.js";' : ""}
import { createTimetable, propsOf, readTimetable, timetablePlugin } from "/timetable/index.js";
Object.assign(window, { propsOf, readTimetable });
const now = () => new Date("${now}");
${note === undefined ? own : editor}
</script></body></html>`,
		});
	});
	await page.goto("http://folio.test/");
	await page.locator(".tt-header").waitFor();
}

// biome-ignore lint/suspicious/noExplicitAny: the page's globals
const run = <T>(page: Page, fn: (w: any) => T) =>
	page.evaluate(`(${fn.toString()})(window)`) as Promise<T>;
const course = (page: Page, name: string) =>
	page.locator(".tt-course", { hasText: name });
const cell = (page: Page, at: string) =>
	page.locator(`.tt-cell[data-do="cell:${at}"]`);
const press = (page: Page, name: string) =>
	page.getByRole("button", { name, exact: true }).click();
const settled = (page: Page) =>
	page.waitForFunction(() =>
		document.getAnimations().every((a) => a.playState !== "running"),
	);

/** A finger across the week. */
async function swipe(page: Page, by: number) {
	const box = await page.locator(".tt-week, .tt-moves").first().boundingBox();
	if (!box) throw new Error("nothing to swipe");
	const at = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
	await page.evaluate(
		({ x, y, by }) => {
			const target = document.elementFromPoint(x, y) as Element;
			const send = (type: string, at: number) =>
				target.dispatchEvent(
					new PointerEvent(type, {
						bubbles: true,
						pointerType: "touch",
						pointerId: 7,
						clientX: at,
						clientY: y,
					}),
				);
			send("pointerdown", x);
			for (let i = 1; i <= 6; i++) send("pointermove", x + (by * i) / 6);
			send("pointerup", x + by);
		},
		{ ...at, by },
	);
}

const paste = (page: Page, data: { html?: string; text?: string }) =>
	page.locator(".tt-card textarea").evaluate((el, { html, text }) => {
		const clipboardData = new DataTransfer();
		if (html) clipboardData.setData("text/html", html);
		if (text) clipboardData.setData("text/plain", text);
		el.dispatchEvent(
			new ClipboardEvent("paste", {
				clipboardData,
				bubbles: true,
				cancelable: true,
			}),
		);
	}, data);

test.describe("on a computer", () => {
	test.use({ viewport: { width: 1280, height: 800 } });

	test("shows the week, and the day that is chosen beside it", async ({
		page,
	}) => {
		await open(page);
		await expect(page.locator(".tt-title")).toContainText("第 6 周");
		await expect(page.locator(".tt")).toHaveAttribute("data-size", "l");
		await expect(page.locator(".tt-course")).toHaveCount(7);
		await expect(page.locator(".tt-side .tt-lesson")).toHaveCount(3);
		await expect(page.locator(".tt-side")).toContainText(
			"正在上，还有 20 分钟",
		);
		await expect(page.locator(".tt-side")).toContainText("40 分钟后");
		await expect(page.locator(".tt-side")).toContainText("空 2 小时 20 分钟");
		await page.locator('.tt-day[data-do="day:1"]').click();
		await expect(page.locator(".tt-side .tt-lesson")).toHaveCount(1);
		// Over already; and physics is not in odd weeks.
		await expect(course(page, "高等数学").first()).toHaveAttribute(
			"data-past",
			"",
		);
		await press(page, "下一周");
		await expect(page.locator(".tt-title")).toContainText("第 7 周");
		await expect(page.locator(".tt-course")).toHaveCount(6);
		await page.keyboard.press("t");
		await expect(page.locator(".tt-title")).toContainText("第 6 周");
		await page.keyboard.press("ArrowLeft");
		await expect(page.locator(".tt-title")).toContainText("第 5 周");
	});

	test("marks the present time only while there are lessons", async ({
		page,
	}) => {
		const line = page.locator(".tt-now");
		await open(page);
		await expect(line).toHaveCount(1);
		for (const time of ["00:05", "07:59", "22:00"]) {
			await open(page, { now: `2027-04-06T${time}:00` });
			await expect(line).toHaveCount(0);
		}
	});

	test("draws over periods with the mouse to add a lesson", async ({
		page,
	}) => {
		await open(page);
		const from = await cell(page, "3,5,5").boundingBox();
		const to = await cell(page, "3,7,7").boundingBox();
		if (!from || !to) throw new Error("no cells");
		await page.mouse.move(from.x + 40, from.y + 20);
		await page.mouse.down();
		await page.mouse.move(to.x + 40, to.y + 30, { steps: 6 });
		await page.mouse.up();
		const card = page.locator(".tt-card");
		await expect(card).toContainText("5–7 节 14:00–16:45");
		await expect(card.locator("[name=name]")).toBeFocused();
		await page.keyboard.type("摄影");
		await page.keyboard.press("Enter");
		await expect(course(page, "摄影")).toHaveCount(1);
		await expect(page.locator(".tt-toast")).toContainText("加了「摄影」");
		expect(await run(page, (w) => w.table.courses.at(-1).times)).toEqual([
			{ day: 3, from: 5, to: 7 },
		]);
		await press(page, "撤回");
		await expect(course(page, "摄影")).toHaveCount(0);
		expect(await run(page, (w) => w.table.courses.length)).toBe(5);
	});

	test("does not save two at the same time, and says which", async ({
		page,
	}) => {
		await open(page);
		await cell(page, "3,1,1").click();
		const card = page.locator(".tt-card");
		// Two periods are offered, as most lessons have two.
		await expect(card).toContainText("1–2 节");
		await press(page, "存");
		await expect(card.locator(".tt-wrong")).toHaveText("先写课名");
		await card.locator("[name=name]").fill("英语");
		// The teacher of the course that is there already comes along.
		await expect(card.locator("[name=teacher]")).toHaveValue("周老师");
		await card.locator('[data-part="day"] button').nth(1).click();
		await press(page, "存");
		await expect(card.locator(".tt-wrong")).toHaveText(
			"和「大学物理」撞了：周二 1–2 节，2–16 双周",
		);
		// In the other weeks there is room.
		await press(page, "单周");
		await expect(card.locator(".tt-wrong")).toBeHidden();
		await press(page, "存");
		await expect(page.locator(".tt-toast")).toContainText("加了「英语」");
		// It is shown in the next week that has it.
		await expect(page.locator(".tt-title")).toContainText("第 7 周");
	});

	test("changes a lesson, adds another time and deletes", async ({ page }) => {
		await open(page);
		await course(page, "体育").click();
		const card = page.locator(".tt-card");
		await card.locator("[name=place]").fill("体育馆");
		await press(page, "存");
		await expect(course(page, "体育")).toContainText("体育馆");
		await expect(card).toHaveCount(0);
		await course(page, "体育").click();
		await press(page, "再加一次");
		await expect(card.last().locator("[name=name]")).toHaveValue("体育");
		// The one before it may still be on its way out.
		await expect(card).toHaveCount(1);
		await press(page, "存");
		await expect(page.locator(".tt-toast")).toContainText("加了「体育」");
		expect(
			await run(page, (w) => w.table.courses.at(-1).times.length),
		).toBe(2);
		await expect(card).toHaveCount(0);
		await course(page, "程序设计").click();
		await press(page, "删除这次课");
		await expect(course(page, "程序设计")).toHaveCount(0);
		await page.keyboard.press("Escape");
	});

	test("is set up: first day, times and rows", async ({ page }) => {
		await open(page, { lines: "Mon 1-2 | 语文" });
		await press(page, "设开学日期");
		const card = page.locator(".tt-card");
		await expect(card).toContainText("没有它就不知道是第几周");
		await card.locator("[name=start]").fill("2027-03-03");
		await expect(card).toContainText("3月1日（周一）");
		await card.locator('[data-step="weeks"] [data-by="1"]').click();
		await press(page, "两节");
		await expect(card.locator(".tt-clock")).toBeHidden();
		await card.getByRole("button", { name: "作息时间" }).click();
		await card.locator('[data-at="0"][data-end="to"]').fill("07:00");
		await press(page, "存");
		await expect(card.locator(".tt-wrong")).toContainText("第 1 节的时间不对");
		await card.locator('[data-at="0"][data-end="to"]').fill("08:40");
		await press(page, "存");
		await expect(page.locator(".tt-title")).toContainText("第 6 周");
		await expect(page.locator(".tt-period").first()).toContainText("1–2");
		expect(
			await run(page, ({ table: { start, weeks, group, periods } }) => [
				start,
				weeks,
				group,
				periods[0].to,
			]),
		).toEqual(["2027-03-01", 19, 2, "08:40"]);
	});

	test("only shows what is there when it is read only", async ({ page }) => {
		await open(page, { options: "{ readOnly: true }" });
		await expect(page.locator(".tt-cell, .tt-actions")).toHaveCount(0);
		await course(page, "大学物理").click();
		const card = page.locator(".tt-card");
		await expect(card).toContainText("实验楼 305");
		await expect(card).toContainText("2–16 双周");
		await expect(card.locator("input")).toHaveCount(0);
		await page.keyboard.press("Escape");
		await expect(card).toHaveCount(0);
	});

	test("keeps two at the same time apart, and lines it cannot read", async ({
		page,
	}) => {
		await open(page, {
			lines: `${LESSONS}\nTue 3-4 | 讲座\nTue 3 | 答疑\n- | 社会实践 | | | 1-8\nFri 40 | 坏的`,
		});
		await expect(page.locator(".tt-course[data-beside]")).toHaveCount(2);
		await expect(page.locator(".tt-course em")).toHaveText("+1");
		await expect(page.locator(".tt-loose")).toContainText("社会实践");
		await expect(page.locator(".tt-lost")).toContainText("Fri 40 | 坏的");
		for (let i = 0; i < 3; i++) await press(page, "下一周");
		await expect(page.locator(".tt-loose")).toHaveCount(0);
	});
});

/** The eighteenth week of a school that counts in double lessons. */
const SCHOOL = (() => {
	const days = "一二三四五六日";
	const dates = "12-28 12-29 12-30 12-31 01-01 01-02 01-03".split(" ");
	const item = (name: string, span: string, when: string, place: string) =>
		`<ul><li><div>${name}</div><div style="display:none"></div><div>教师：某某</div><div>${span}节</div><div>${when}</div><div>${place}</div></li></ul>`;
	const row = (nth: string, span: string, time: string, on: string[]) =>
		`<tr><td><div>第${nth}大节</div><div>(${span}小节)</div><div>${time}</div></td>${on.map((inside) => (inside === "-" ? "" : `<td rowspan="${inside.includes("09~12") ? 2 : 1}">${inside}</td>`)).join("")}</tr>`;
	return `<table><thead><tr><th>节次</th>${dates.map((d, i) => `<th>周${days[i]}<br>${d}</th>`).join("")}</tr></thead><tbody>
${row("一", "01、02", "08:30~10:00", ["", "", item("农业概论", "01~02", "[16-18周] 星期三", "实验楼实302"), "", "", "", ""])}
${row("二", "03、04", "10:20~11:50", ["", "", "", "", "", "", ""])}
${row("三", "05、06", "14:00~15:20", ["", "", "", item("信息技术", "05~06", "[11-12,14-18周] 星期四", "图书馆图书馆206电子阅览室"), "", "", ""])}
${row("四", "07、08", "15:30~16:50", ["", "", "", item("信息技术", "07~08", "[11-12,14-18周] 星期四", "图书馆图书馆206电子阅览室"), "", "", ""])}
${row("五", "09、10", "18:30~19:50", [item("程序设计", "09~12", "[17-18周] 星期一", "综合楼综-210"), "", "", "", "", "", ""])}
${row("六", "11、12", "20:00~21:20", ["-", "", "", "", "", "", ""])}
</tbody><tfoot><tr><td>备注</td><td colspan="7">社会实践 1-8周;</td></tr></tfoot></table>`;
})();

test("reads a school's table that is pasted, and asks before it adds", async ({
	page,
}) => {
	await open(page, { lines: "weeks: 18" });
	await press(page, "从教务系统导入");
	const card = page.locator(".tt-card");
	await paste(page, { text: "不是课表" });
	await expect(card).toContainText("没有看出课表");
	await paste(page, { html: SCHOOL, text: "农业概论" });
	await expect(card).toContainText("读到 3 次课");
	await expect(card).toContainText("贴的是第几周？");
	await card.getByRole("button", { name: "第 18 周" }).click();
	await expect(card).toContainText("第一周从 8月31日 开始");
	await expect(card).toContainText("只有第 18 周的");
	await press(page, "放到课表里看看");
	await expect(page.locator(".tt-title")).toContainText("第 18 周");
	await expect(page.locator(".tt-course[data-new]")).toHaveCount(3);
	// One row for two periods, as the school has it.
	await expect(page.locator(".tt-period")).toHaveCount(6);
	await expect(course(page, "信息技术")).toContainText("图书馆206");
	await expect(course(page, "信息技术")).not.toContainText("阅览");
	expect(await run(page, (w) => w.table)).toBeUndefined();
	// One by itself, then the rest.
	await course(page, "程序设计").click();
	await press(page, "加入");
	await expect(page.locator(".tt-course[data-new]")).toHaveCount(2);
	await press(page, "全部加入");
	await expect(page.locator(".tt-course[data-new], .tt-found")).toHaveCount(0);
	expect(
		await run(page, ({ table }) => [
			table.start,
			table.group,
			table.periods.length,
			table.courses.map((c: { name: string }) => c.name).sort(),
		]),
	).toEqual([
		"2026-08-31",
		2,
		12,
		["信息技术", "农业概论", "社会实践", "程序设计"].sort(),
	]);
	// The same once more: nothing is there twice.
	await run(page, (w) => w.view.importSchool());
	await paste(page, { html: SCHOOL });
	await press(page, "放到课表里看看");
	await expect(card.last()).toContainText("这些课都已经有了");
});

test.describe("on a phone", () => {
	test.use(phone);

	test("has the whole week on one screen", async ({ page }) => {
		await open(page, { glass: true });
		const main = page.locator(".tt-main");
		expect(
			await main.evaluate((el) => [
				el.scrollWidth - el.clientWidth,
				el.scrollHeight - el.clientHeight,
			]),
		).toEqual([0, 0]);
		await expect(page.locator(".tt-day")).toHaveCount(5);
		await expect(page.locator(".tt-fold")).toHaveText("晚上没有课");
		// A name of four characters is on one line, and nothing is cut off.
		for (const lesson of await page.locator(".tt-course").all())
			expect(
				await lesson.evaluate(
					(el) => el.scrollHeight - el.clientHeight + el.scrollWidth - el.clientWidth,
				),
			).toBe(0);
		const line = await course(page, "程序设计")
			.locator("b")
			.evaluate((el) => el.getBoundingClientRect().height);
		expect(line).toBeLessThan(20);
		await page.locator(".tt-fold").tap();
		await expect(page.locator(".tt-period")).toHaveCount(10);
	});

	test("goes to the next week with a finger, and by days", async ({ page }) => {
		await open(page);
		await swipe(page, -140);
		await expect(page.locator(".tt-title")).toContainText("第 7 周");
		await expect(page.locator(".tt-layer")).toHaveCount(0);
		await swipe(page, 30);
		await expect(page.locator(".tt-title")).toContainText("第 7 周");
		await swipe(page, 140);
		await expect(page.locator(".tt-title")).toContainText("第 6 周");
		await page.getByRole("button", { name: "日", exact: true }).tap();
		await expect(page.locator(".tt-lesson")).toHaveCount(3);
		await swipe(page, -140);
		await expect(page.locator(".tt-lesson")).toHaveCount(1);
		await expect(
			page.locator('.tt-days [aria-pressed="true"]'),
		).toContainText("周三");
	});

	test("puts the card above the keyboard", async ({ page }) => {
		await page.addInitScript(() => {
			const view = new EventTarget() as EventTarget & Record<string, number>;
			let covered = 0;
			Object.assign(view, { offsetTop: 0, offsetLeft: 0, scale: 1 });
			Object.defineProperty(view, "width", { get: () => innerWidth });
			Object.defineProperty(view, "height", {
				get: () => innerHeight - covered,
			});
			Object.defineProperty(window, "visualViewport", { value: view });
			Object.assign(window, {
				keyboard: (height: number) => {
					covered = height;
					view.dispatchEvent(new Event("resize"));
				},
			});
		});
		await open(page);
		await cell(page, "3,5,5").tap();
		await run(page, (w) => w.keyboard(300));
		await settled(page);
		const box = await page.locator(".tt-card").boundingBox();
		const height = page.viewportSize()?.height ?? 0;
		expect((box?.y ?? 0) + (box?.height ?? 0)).toBeCloseTo(height - 300, 0);
		expect(box?.y).toBeGreaterThanOrEqual(20);
		const size = await page
			.locator(".tt-card [name=name]")
			.evaluate((el) => Number.parseFloat(getComputedStyle(el).fontSize));
		expect(size).toBeGreaterThanOrEqual(16);
	});

	test("paints weeks and periods with a finger", async ({ page }) => {
		await open(page);
		await cell(page, "3,5,5").tap();
		const card = page.locator(".tt-card");
		await settled(page);
		await card.locator('[data-part="period"] [data-n="8"]').tap();
		await expect(card).toContainText("第 8 节 16:55–17:40");
		await card.locator('[data-part="period"] [data-n="6"]').tap();
		await expect(card).toContainText("6–8 节 14:55–17:40");
		await press(page, "自己选");
		await expect(card.locator('[data-part="week"] button')).toHaveCount(18);
		await card.locator('[data-part="week"] [data-n="3"]').tap();
		await expect(
			card.locator('[data-part="week"] [aria-pressed="true"]'),
		).toHaveCount(17);
		await card.locator("[name=name]").fill("书法");
		await press(page, "存");
		expect(await run(page, (w) => w.table.courses.at(-1).times)).toEqual([
			{ day: 3, from: 6, to: 8, weeks: "1-2,4-18" },
		]);
	});

	test("its buttons and lessons answer the first tap, and the rest selects", async ({
		page,
	}) => {
		await open(page, { note: NOTE });
		const block = page.locator(".fo-blk:has(.tt)");
		const title = page.locator(".tt-title");
		await page.getByRole("button", { name: "下一周" }).tap();
		await expect(title).toContainText("第 7 周");
		await title.tap();
		await expect(title).toContainText("第 6 周");
		await page.getByRole("button", { name: "日", exact: true }).tap();
		await expect(page.locator(".tt-lesson")).toHaveCount(3);
		await page.getByRole("button", { name: "周", exact: true }).tap();
		await expect(block).not.toHaveClass(/selected/);
		// An empty place: first the block, then a lesson there.
		await cell(page, "5,1,1").tap();
		await expect(block).toHaveClass(/selected/);
		await expect(page.locator(".tt-layer")).toHaveCount(0);
		await cell(page, "5,1,1").tap();
		await expect(page.locator(".tt-card")).toContainText("1–2 节");
		await press(page, "取消");
		await expect(page.locator(".tt-card")).toHaveCount(0);
		await course(page, "体育").tap();
		const card = page.locator(".tt-card");
		await card.locator("[name=place]").fill("体育馆");
		await press(page, "存");
		expect(await run(page, (w) => w.a.getMarkdown())).toContain(
			"Fri 3-4 | 体育 | 体育馆",
		);
		await expect(page.locator(".tt-toast")).toContainText("改了「体育」");
		await run(page, (w) => w.a.undo());
		await expect(course(page, "体育")).toContainText("操场");
	});

	test("has a small menu that comes out of its button, and no jump of a card", async ({
		page,
	}) => {
		await open(page, { note: NOTE });
		// Where each is seen, picture by picture.
		await page.evaluate(() => {
			const seen: number[] = [];
			Object.assign(window, { seen });
			const look = () => {
				const card = document.querySelector(".tt-card");
				if (card) seen.push(card.getBoundingClientRect().top);
				requestAnimationFrame(look);
			};
			look();
		});
		await page.getByRole("button", { name: "更多" }).tap();
		const menu = page.getByRole("menu");
		await settled(page);
		const box = await menu.boundingBox();
		const button = await page.locator('[data-do="more"]').boundingBox();
		if (!box || !button) throw new Error("no menu");
		expect(box.width).toBeLessThan(260);
		// Drawn by the editor, like its own.
		await expect(menu).toHaveClass(/fo-asked-menu/);
		expect(box.y).toBeCloseTo(button.y + button.height + 6, 0);
		await expect(menu.getByRole("menuitem")).toHaveText([
			"从教务系统导入",
			"课程表设置",
		]);
		await menu.getByRole("menuitem", { name: "课程表设置" }).tap();
		await expect(page.locator(".tt-card")).toContainText("开学日期");
		await settled(page);
		await expect(menu).toHaveCount(0);
		const seen = await run(page, (w) => w.seen as number[]);
		// From below, and never up further than where it stays.
		expect(seen[0]).toBeGreaterThan((page.viewportSize()?.height ?? 0) - 60);
		const end = seen[seen.length - 1];
		expect(Math.min(...seen)).toBeGreaterThanOrEqual(end - 1);
	});

	test("tells the host of the small menu, for the back button", async ({
		page,
	}) => {
		await open(page, {
			note: NOTE,
			options:
				"{ plugins: [timetablePlugin({ now, onOpen: (close) => { window.back = close; }, onClose: () => { window.back = null; } })] }",
		});
		const more = page.getByRole("button", { name: "更多" });
		await more.tap();
		await expect(page.getByRole("menu")).toBeVisible();
		await run(page, (w) => w.back());
		await expect(page.getByRole("menu")).toHaveCount(0);
		expect(await run(page, (w) => w.back)).toBeNull();
		// A tap on a lesson closes it, and only the next one opens the lesson.
		await more.tap();
		await expect(page.getByRole("menu")).toBeVisible();
		await course(page, "大学物理").tap();
		await expect(page.getByRole("menu")).toHaveCount(0);
		await page.waitForTimeout(300);
		await expect(page.locator(".tt-card")).toHaveCount(0);
		await course(page, "大学物理").tap();
		await expect(page.locator(".tt-card")).toBeVisible();
		await page.locator(".tt-card [data-do=close]").tap();
		await expect(page.locator(".tt-card")).toHaveCount(0);
		// Again from the start, and its own button closes it, too.
		await more.tap();
		await expect(page.getByRole("menu")).toBeVisible();
		await more.tap();
		await expect(page.getByRole("menu")).toHaveCount(0);
		await expect(page.locator('[data-do="more"]')).not.toHaveAttribute(
			"data-on",
		);
	});

	test("can be moved and deleted with a finger", async ({ page }) => {
		await open(page, { note: NOTE });
		await cell(page, "5,1,1").tap();
		await page.getByRole("button", { name: "上移" }).first().tap();
		expect(await run(page, (w) => w.a.getMarkdown())).toMatch(/^```timetable/);
		await page.getByRole("button", { name: "删除" }).first().tap();
		await expect(page.locator(".tt")).toHaveCount(0);
		expect(await run(page, (w) => w.a.getMarkdown())).not.toContain("体育");
	});

	test("works at once in a document that is only read", async ({ page }) => {
		await open(page, { note: NOTE, options: "{ readOnly: true }" });
		await course(page, "体育").tap();
		await expect(page.locator(".tt-card")).toContainText("操场");
	});
});

test("is put in with the slash menu, and stays the same through Markdown", async ({
	page,
}) => {
	await open(page, { note: NOTE });
	const before = await run(page, (w) => w.a.getMarkdown());
	expect(before).toContain(`\`\`\`timetable\n${LESSONS}\n\`\`\``);
	await run(page, (w) => w.a.setMarkdown(w.a.getMarkdown()));
	expect(await run(page, (w) => w.a.getMarkdown())).toBe(before);
	expect(await run(page, (w) => w.a.getHTML())).toContain("<td>高等数学</td>");
	await page.locator(".fo-blocks [data-rich]").last().click();
	await page.keyboard.press("End");
	await page.keyboard.press("Enter");
	await page.keyboard.type("/课程表");
	await page.keyboard.press("Enter");
	await expect(page.locator(".tt")).toHaveCount(2);
	await expect(page.locator(".tt-begin")).toBeVisible();
	// The editor's keys are for the editor, not for the timetable.
	await expect(page.locator(".tt-title").last()).toContainText("课程表");
});

/* What an assistant proposes: drawn on the table itself, in the review. */

const PROPOSED = LESSONS.replace("Tue 3-4 | 英语 | B104", "Tue 3-4 | 英语 | C201")
	.replace("Tue 5-6 | 程序设计 | 机房 2 | 林老师\n", "")
	.replace("weeks: 18", "weeks: 20")
	.concat("\nWed 5-6 | 化学 | D301 | 吴老师\nThu 5-6 | 美术 | E101 | | 1-3");

const propose = (page: Page, lines = PROPOSED) =>
	page.evaluate(`(async (w) => {
		const block = w.a.getBlocks().find((each) => each.type === "timetable");
		const props = w.propsOf(w.readTimetable(${JSON.stringify(lines)}));
		w.decided = [];
		await w.a.review.show([{ id: "s", by: "助手", changes: [{ id: "x", group: "x", before: block, after: { ...block, props } }] }], { onDecide: (each) => w.decided.push(each) });
	})(window)`);
const courses = (page: Page) =>
	run(page, (w) => w.a.getBlocks().find((b: { type: string }) => b.type === "timetable").props.courses.map((c: { name: string }) => c.name));
const review = (page: Page) => page.locator(".fo-review-row .tt");

test.describe("proposed", () => {
	test("draws what is different on one table, and takes all of it", async ({ page }) => {
		await open(page, { note: NOTE });
		await propose(page);
		await expect(review(page)).toHaveCount(1);
		await expect(page.locator(".tt")).toHaveCount(1);
		const told = review(page).locator(".tt-told");
		await expect(told).toContainText("加 2 次");
		await expect(told).toContainText("改 1 次");
		await expect(told).toContainText("去掉 1 次");
		await expect(told).toContainText("一共几周：18 → 20");
		await expect(review(page).locator('[data-new="new"]:has-text("化学")')).toHaveAccessibleName(/^新加，化学/);
		// Not in this week: only its frame, but one sees it.
		await expect(review(page).locator('.tt-course[data-off]:has-text("美术")')).toBeVisible();
		await expect(review(page).locator('[data-new="gone"]:has-text("程序设计")')).toBeVisible();
		await expect(review(page).locator('.tt-course[data-new="changed"]')).toContainText("C201");
		// The weeks can be turned; nothing is added there.
		await review(page).getByRole("button", { name: "下一周" }).click();
		await expect(review(page).locator(".tt-title")).toContainText("第 7 周");
		await expect(review(page).locator(".tt-cell, .tt-actions, .tt-modes")).toHaveCount(0);
		expect(await courses(page)).not.toContain("化学");
		await page.locator(".fo-review-accept:visible").first().click();
		await expect(page.locator(".fo-review-row")).toHaveCount(0);
		expect(await courses(page)).toEqual(["高等数学", "大学物理", "英语", "体育", "化学", "美术"]);
		expect(await run(page, (w) => w.decided.at(-1).accepted)).toBe(true);
	});

	test("one lesson of it is put right first", async ({ page }) => {
		await open(page, { note: NOTE });
		await propose(page);
		await review(page).locator('.tt-course:has-text("化学")').click();
		await page.locator(".tt-card [name=name]").fill("有机化学");
		await page.locator(".tt-card [data-do=save]").click();
		await expect(review(page).locator('[data-new="new"]:has-text("有机化学")')).toBeVisible();
		// Another is not wanted at all.
		await review(page).locator('.tt-course:has-text("美术")').click();
		await page.locator(".tt-card [data-do=remove]").click();
		await expect(review(page).locator(".tt-told")).toContainText("加 1 次");
		await expect(page.locator(".fo-review-accept:visible").first()).toBeVisible();
		await page.locator(".fo-review-accept:visible").first().click();
		await expect(page.locator(".fo-review-row")).toHaveCount(0);
		const now = await courses(page);
		expect(now).toContain("有机化学");
		expect(now).not.toContain("美术");
		expect(now).not.toContain("程序设计");
	});

	test("turned down after something was changed in it, all is as before", async ({ page }) => {
		await open(page, { note: NOTE });
		const before = await courses(page);
		await propose(page);
		await review(page).locator('.tt-course:has-text("美术")').click();
		await page.locator(".tt-card [data-do=remove]").click();
		await expect(review(page).locator(".tt-told")).toContainText("加 1 次");
		await page.locator(".fo-review-reject:visible").first().click();
		await expect(page.locator(".fo-review-row")).toHaveCount(0);
		expect(await courses(page)).toEqual(before);
	});

	test("what is gone can be looked at, not changed", async ({ page }) => {
		await open(page, { note: NOTE });
		await propose(page);
		await review(page).locator('.tt-course[data-new="gone"]').click();
		await expect(page.locator(".tt-card")).toContainText("机房 2");
		await expect(page.locator(".tt-card input")).toHaveCount(0);
	});

	test("between two versions it is drawn the same, only to look at", async ({
		page,
	}) => {
		await open(page, { note: NOTE, options: "{ versions: { auto: false } }" });
		await run(page, (w) => w.a.saveVersion("以前"));
		await page.evaluate(`(() => {
			const block = window.a.getBlocks().find((each) => each.type === "timetable");
			window.a.updateBlocks([block.id], { props: window.propsOf(window.readTimetable(${JSON.stringify(PROPOSED)})) });
		})()`);
		await run(page, (w) => w.a.openHistory());
		const drawn = page.locator(".fo-versions .tt");
		await page.locator(".fo-versions").getByText("以前").first().click();
		// Side by side each is as it was.
		await expect(drawn).toHaveCount(2);
		await page
			.locator(".fo-versions")
			.getByRole("button", { name: "单栏" })
			.click();
		await expect(drawn).toHaveCount(1);
		await expect(drawn.locator(".tt-told")).toContainText(/(加|去掉) \d 次/);
		await drawn.locator('.tt-course:has-text("化学")').click();
		await expect(page.locator(".tt-card input")).toHaveCount(0);
	});

	test("read-only, nothing in it can be changed", async ({ page }) => {
		await open(page, { note: NOTE, options: "{ readOnly: true }" });
		await propose(page);
		await review(page).locator('.tt-course:has-text("化学")').click();
		await expect(page.locator(".tt-card")).toContainText("D301");
		await expect(page.locator(".tt-card input")).toHaveCount(0);
	});

	test.describe("with a finger", () => {
		test.use(phone);
		test("the first tap opens a lesson, and it is taken", async ({ page }) => {
			await open(page, { note: NOTE, glass: true });
			await propose(page);
			const lesson = review(page).locator('.tt-course:has-text("化学")');
			await lesson.scrollIntoViewIfNeeded();
			await lesson.tap();
			await expect(page.locator(".tt-card [name=name]")).toHaveValue("化学");
			await page.locator(".tt-card [data-do=close]").tap();
			await page.locator(".fo-review-accept:visible").first().tap();
			await expect(page.locator(".fo-review-row")).toHaveCount(0);
			expect(await courses(page)).toContain("化学");
		});

		test("a selected one: the tools make way for the review, and come back", async ({
			page,
		}) => {
			await open(page, { note: NOTE });
			await page.locator(".fo-blk-body:has(.tt)").first().tap({ position: { x: 16, y: 150 } });
			const tools = page.locator(".fo-dock[data-open]");
			await expect(tools).toBeVisible();
			await propose(page);
			await expect(review(page)).toBeVisible();
			await expect(tools).toHaveCount(0);
			await expect(page.locator(".fo-review-switch:visible")).toHaveCount(1);
			await page.locator(".fo-review-reject:visible").first().tap();
			await expect(page.locator(".fo-review-row")).toHaveCount(0);
			await expect(tools).toBeVisible();
		});
	});
});

test.describe("handed to an assistant", () => {
	const options = "{ plugins: [timetablePlugin({ now, onAsk: ({ block, text, prompt }) => { window.asked = { block, text, prompt }; } })] }";

	test("what is pasted goes to it with the table it is for", async ({ page }) => {
		await open(page, { note: NOTE, options });
		await press(page, "更多");
		await page.getByRole("menuitem", { name: "让 AI 整理" }).click();
		const send = page.getByRole("button", { name: "交给助手" });
		await expect(send).toBeDisabled();
		await page.locator(".tt-card textarea").evaluate((area) => {
			const data = new DataTransfer();
			data.setData("text/html", "<table><tr><th></th><th>周一</th><th>周二</th></tr><tr><td>1-2</td><td rowspan=2>物理<br>A201</td><td>英语</td></tr><tr><td>3-4</td><td>体育</td></tr></table>");
			data.setData("text/plain", "物理");
			area.dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }));
		});
		// Each lesson is in the column of its day.
		await expect(page.locator(".tt-card textarea")).toHaveValue(" | 周一 | 周二\n1-2 | 物理 / A201 | 英语\n3-4 | 物理 / A201 | 体育");
		await send.click();
		await expect(page.locator(".tt-card")).toHaveCount(0);
		const asked = await run(page, (w) => w.asked);
		const id = await run(page, (w) => w.a.getBlocks().find((b: { type: string }) => b.type === "timetable").id);
		expect(asked.block).toBe(id);
		expect(asked.prompt).toContain(asked.text);
		expect(asked.prompt).toContain(id);
	});

	test("without words of the host it goes to whichever plugin is an assistant", async ({ page }) => {
		// After the timetable, and one that is none in this editor goes before it.
		const helpers =
			"{ plugins: [timetablePlugin({ now }), { name: 'off', provides: { assistant: () => undefined } }, { name: 'helper', provides: { assistant: (editor) => ({ ask: (what) => { window.asked = { ...what, same: editor.store === window.a.store }; } }) } }] }";
		await open(page, { note: NOTE, options: helpers });
		await press(page, "更多");
		await page.getByRole("menuitem", { name: "让 AI 整理" }).click();
		await page.locator(".tt-card textarea").fill("周五下午没有课了");
		await page.getByRole("button", { name: "交给助手" }).click();
		const asked = await run(page, (w) => w.asked);
		expect(asked).toMatchObject({ text: "周五下午没有课了", same: true });
		expect(asked.prompt).toContain(asked.text);
	});

	test("an empty one has a button for it, and without an assistant there is none", async ({ page }) => {
		await open(page, { note: "```timetable\nweeks: 18\n```", options });
		await expect(page.locator(".tt-begin button")).toHaveText(["加第一节课", "从教务系统导入", "让 AI 整理"]);
		await open(page, { note: NOTE });
		await expect(page.locator('[data-do="ask"]')).toHaveCount(0);
	});
});
