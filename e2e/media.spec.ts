/** Images, attachments and the emoji panel, on the package's own build. */
import { existsSync, readFileSync } from "node:fs";
import { expect, type Page, test } from "@playwright/test";

const dist = new URL("../packages/folio/dist/", import.meta.url);

test.beforeEach(({ page }) => {
	test.skip(
		!existsSync(new URL("folio.standalone.js", dist)),
		"run `pnpm --dir packages/folio build` first",
	);
	page.on("pageerror", (error) => {
		throw error;
	});
});

/** A page with one editor; `options` is the source of its options object. */
async function open(page: Page, options: string) {
	await page.route("http://folio.test/**", (route) => {
		const name = new URL(route.request().url()).pathname.slice(1);
		if (name === "")
			return route.fulfill({
				contentType: "text/html",
				body: `<!doctype html><html><head><meta charset="utf-8"><link rel="stylesheet" href="/style.css"></head><body style="margin:0"><div id="a" style="height:700px"></div>
<script type="module">
import { createEditor } from "/folio.standalone.js";
window.uploads = [];
const hold = (file) => new Promise((resolve, reject) => window.uploads.push({ file, name: file.name, resolve, reject }));
window.a = createEditor("#a", Object.assign({ locale: "zh", versions: false }, ${options}));
</script></body></html>`,
			});
		if (name.endsWith(".svg"))
			return route.fulfill({
				contentType: "image/svg+xml",
				body: '<svg xmlns="http://www.w3.org/2000/svg" width="600" height="300"><rect width="600" height="300" fill="#48f"/></svg>',
			});
		if (!existsSync(new URL(name, dist)))
			return route.fulfill({ status: 404, body: "" });
		return route.fulfill({
			contentType: name.endsWith(".css") ? "text/css" : "text/javascript",
			body: readFileSync(new URL(name, dist)),
		});
	});
	await page.goto("http://folio.test/");
	await expect(page.locator(".fo-blocks .fo-blk").first()).toBeVisible();
}

interface TestFile {
	name: string;
	type: string;
	/** Draw a noisy image of this size; otherwise the file holds "hi". */
	size?: [number, number];
	bytes?: number;
}

/** Dispatch a paste or drop with files on the element. */
async function give(
	page: Page,
	event: "paste" | "drop",
	selector: string,
	files: TestFile[],
) {
	await page.locator(selector).first().evaluate(
		async (target, { event, files }) => {
			const data = new DataTransfer();
			for (const { name, type, size, bytes } of files) {
				let content: BlobPart = bytes ? new Uint8Array(bytes) : "hi";
				if (size) {
					const canvas = new OffscreenCanvas(...size);
					const context = canvas.getContext("2d");
					if (!context) throw new Error("no canvas");
					const pixels = context.createImageData(...size);
					for (let i = 0; i < pixels.data.length; i++)
						pixels.data[i] = i % 4 === 3 ? 255 : (i * 7919) % 251;
					context.putImageData(pixels, 0, 0);
					content = await canvas.convertToBlob({ type });
				}
				data.items.add(new File([content], name, { type }));
			}
			const box = target.getBoundingClientRect();
			target.dispatchEvent(
				event === "paste"
					? new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true })
					: new DragEvent("drop", {
							dataTransfer: data,
							bubbles: true,
							cancelable: true,
							clientX: box.x + 5,
							clientY: box.y + 5,
						}),
			);
		},
		{ event, files },
	);
}

const png = (name: string): TestFile => ({ name, type: "image/png", size: [40, 30] });
// biome-ignore lint/suspicious/noExplicitAny: the page's test globals
const run = <T>(page: Page, fn: (w: any) => T) =>
	page.evaluate(`(${fn.toString()})(window)`) as Promise<T>;
const markdown = (page: Page) => run(page, (w) => w.a.getMarkdown() as string);
const waiting = (page: Page, count: number) =>
	expect.poll(() => run(page, (w) => w.uploads.length)).toBe(count);
const rich = ".fo-blocks [data-rich]";

test("without uploadImage a pasted image is embedded and visible everywhere", async ({ page }) => {
	await open(page, "{}");
	await page.locator(rich).first().click();
	await give(page, "paste", rich, [png("shot.png")]);
	const image = page.locator(".fo-image-frame img");
	await expect.poll(() => markdown(page)).toContain("![shot](data:image/");
	await expect(image).toHaveAttribute("src", /^data:image\//);
	await expect(image).toHaveJSProperty("naturalWidth", 40);
	// The image's own size, not stretched.
	expect((await image.boundingBox())?.width).toBeCloseTo(40, 0);
	expect(await run(page, (w) => w.a.getHTML())).toContain('src="data:image/');
	await run(page, (w) => w.a.setMode("preview"));
	await expect(page.locator(".fo-preview img")).toHaveJSProperty("naturalWidth", 40);
});

test("large images are shrunk before they are embedded, unless turned off", async ({ page }) => {
	const photo: TestFile = { name: "p.png", type: "image/png", size: [2600, 1300] };
	await open(page, "{ compressImages: { maxSize: 1000 } }");
	await page.locator(rich).first().click();
	await give(page, "paste", rich, [photo]);
	const image = page.locator('.fo-image-frame img[src^="data:"]');
	await expect(image).toHaveJSProperty("naturalWidth", 1000, { timeout: 15_000 });
	await expect(image).toHaveAttribute("src", /^data:image\/webp/);

	await open(page, "{ compressImages: false }");
	await page.locator(rich).first().click();
	await give(page, "paste", rich, [photo]);
	await expect(image).toHaveJSProperty("naturalWidth", 2600, { timeout: 15_000 });
});

test("several images: each uploads on its own, a failure can be retried or removed", async ({ page }) => {
	await open(page, '{ uploadImage: hold, defaultValue: "text" }');
	await give(page, "drop", rich, [png("one.png"), png("two.png"), png("three.png")]);
	const blocks = page.locator(".fo-blk-image");
	await expect(blocks).toHaveCount(3);
	await expect(page.getByText("正在上传…")).toHaveCount(3);
	// The picture is there before the upload ends.
	await expect(blocks.first().locator("img")).toHaveJSProperty("naturalWidth", 40);
	expect(await run(page, (w) => w.a.isUploading())).toBe(true);
	await waiting(page, 3);

	await run(page, (w) => {
		w.uploads[0].resolve("/one.svg");
		w.uploads[1].reject(new Error("offline"));
		w.uploads[2].reject(new Error("offline"));
	});
	await expect(blocks.nth(0).locator("img")).toHaveAttribute("src", "/one.svg");
	await expect(page.getByRole("alert")).toHaveCount(2);
	await blocks.nth(1).getByRole("button", { name: "重试" }).click();
	await waiting(page, 4);
	await run(page, (w) => w.uploads[3].resolve("/two.svg"));
	await expect(blocks.nth(1).locator("img")).toHaveAttribute("src", "/two.svg");
	await blocks.nth(2).getByRole("button", { name: "移除" }).click();
	await expect(blocks).toHaveCount(2);
	expect(await markdown(page)).toBe("text\n\n![one](/one.svg)\n\n![two](/two.svg)\n");
	expect(await run(page, (w) => w.a.isUploading())).toBe(false);
});

test("an upload is one undo step, and redo brings back the finished image", async ({ page }) => {
	await open(page, '{ uploadImage: hold, defaultValue: "text" }');
	await page.locator(rich).first().click();
	await give(page, "paste", rich, [png("one.png")]);
	await waiting(page, 1);
	await run(page, (w) => w.a.undo());
	await expect(page.locator(".fo-blk-image")).toHaveCount(0);
	await run(page, (w) => w.uploads[0].resolve("/one.svg"));
	await run(page, (w) => w.a.redo());
	await expect(page.locator(".fo-image-frame img")).toHaveAttribute("src", "/one.svg");
	await run(page, (w) => w.a.undo());
	expect(await markdown(page)).toBe("text\n");
});

test("pasting files over selected blocks replaces them", async ({ page }) => {
	await open(page, '{ uploadImage: hold, defaultValue: "one\\n\\ntwo" }');
	await run(page, (w) => w.a.store.selectAllBlocks());
	await expect(page.locator(".fo-block-list")).toBeFocused();
	await give(page, "paste", ".fo-block-list", [png("a.png"), png("b.png")]);
	await waiting(page, 2);
	await run(page, (w) => w.uploads.forEach((u: { resolve(s: string): void; name: string }) => u.resolve(`/${u.name}`)));
	await expect.poll(() => markdown(page)).toBe("![a](/a.png)\n\n![b](/b.png)\n");
});

test("an image takes the user's own address, as a link or a Markdown snippet", async ({ page }) => {
	await open(page, "{}");
	await run(page, (w) => w.a.insertBlock("image"));
	const field = page.getByPlaceholder("粘贴图片链接");
	await field.fill("![](http://folio.test/mine.svg)");
	await field.press("Enter");
	const image = page.locator(".fo-image-frame img");
	await expect(image).toHaveAttribute("src", "http://folio.test/mine.svg");

	await image.click();
	await page.getByRole("button", { name: "更换图片" }).click();
	const address = page.locator(".fo-image-toolbar input");
	await expect(address).toHaveValue("http://folio.test/mine.svg");
	await address.fill("http://folio.test/other.svg");
	await address.press("Enter");
	await expect(image).toHaveAttribute("src", "http://folio.test/other.svg");
	await page.keyboard.press("ControlOrMeta+z");
	await expect(image).toHaveAttribute("src", "http://folio.test/mine.svg");
});

test("image toolbar: alignment, alt text, large view, and a custom button", async ({ page }) => {
	await open(
		page,
		`{ defaultValue: "![cat](/cat.svg)\\n\\nend", imageToolbar: ["alignLeft", "alignCenter", "alignRight", "|", "alt", "view",
			{ key: "x", title: "自定义", label: "X", onClick: (editor, event, block) => { window.clicked = block.props.src; } }] }`,
	);
	const image = page.locator(".fo-image-frame img");
	const bar = page.locator(".fo-image-toolbar");
	await expect(bar).toHaveCount(0);
	await image.click();
	await expect(bar).toBeVisible();
	await expect(bar.getByRole("button", { name: "存储图片" })).toHaveCount(0);
	const [barBox, imageBox] = [await bar.boundingBox(), await image.boundingBox()];
	if (!barBox || !imageBox) throw new Error("not visible");
	expect(Math.abs(barBox.x + barBox.width / 2 - imageBox.x - imageBox.width / 2)).toBeLessThan(2);

	await bar.getByRole("button", { name: "右对齐" }).click();
	expect(await markdown(page)).toContain('<p align="right"><img src="/cat.svg" alt="cat"></p>');
	await bar.getByRole("button", { name: "居中对齐" }).click();

	// Alt text is set apart; the caption keeps what it showed.
	await bar.getByRole("button", { name: "替代文字" }).click();
	await bar.getByRole("textbox").fill("a sleeping cat");
	await page.keyboard.press("Backspace");
	await page.keyboard.press("Enter");
	expect(await markdown(page)).toContain('![a sleeping ca](/cat.svg "cat")');
	await expect(page.locator(".fo-caption")).toHaveValue("cat");

	await bar.getByRole("button", { name: "自定义" }).click();
	expect(await run(page, (w) => w.clicked)).toBe("/cat.svg");

	await bar.getByRole("button", { name: "查看大图" }).click();
	const dialog = page.locator(".fo-lightbox");
	await expect(dialog.locator("img")).toBeVisible();
	await page.keyboard.press("Escape");
	await expect(dialog).toHaveCount(0);
	await expect(image).toBeVisible();
});

test("a resized image keeps its width in Markdown, HTML and preview", async ({ page }) => {
	await open(page, '{ defaultValue: "![](/wide.svg)\\n\\nend" }');
	const image = page.locator(".fo-image-frame img");
	await expect(image).toHaveJSProperty("naturalWidth", 600);
	await image.hover();
	const handle = page.locator(".fo-resize-handle.right");
	const box = await handle.boundingBox();
	if (!box) throw new Error("no handle");
	await page.mouse.move(box.x + 3, box.y + 10);
	await page.mouse.down();
	await page.mouse.move(box.x - 97, box.y + 10, { steps: 4 });
	await page.mouse.up();
	const width = Number(/width="(\d+)%"/.exec(await markdown(page))?.[1]);
	expect(width).toBeGreaterThan(20);
	expect(width).toBeLessThan(80);
	const edited = (await image.boundingBox())?.width ?? 0;
	expect(await run(page, (w) => w.a.getHTML())).toContain(`<figure style="width: ${width}%;`);
	await run(page, (w) => w.a.setMarkdown(w.a.getMarkdown()));
	await expect.poll(async () => (await image.boundingBox())?.width).toBeCloseTo(edited, 0);
	await run(page, (w) => w.a.setMode("preview"));
	const preview = page.locator(".fo-preview figure");
	const ratio = await preview.evaluate(
		(el) => el.getBoundingClientRect().width / (el.parentElement?.clientWidth ?? 1),
	);
	expect(ratio * 100).toBeCloseTo(width, 0);
});

test("attachments: drop, progress, rename, download", async ({ page }) => {
	await open(page, '{ uploadFile: hold, defaultValue: "text" }');
	await give(page, "drop", rich, [{ name: "报告.pdf", type: "application/pdf", bytes: 2048 }]);
	const card = page.locator(".fo-attachment");
	await expect(card).toContainText("正在上传…");
	await waiting(page, 1);
	await run(page, (w) => w.uploads[0].resolve("/files/1.pdf"));
	await expect(card).toContainText("2 KB");
	const name = card.getByRole("textbox", { name: "文件名" });
	await expect(name).toHaveValue("报告.pdf");
	await name.fill("年报.pdf");
	await expect(card.getByRole("link", { name: "下载" })).toHaveAttribute("download", "年报.pdf");
	expect(await markdown(page)).toBe(
		'text\n\n<a href="/files/1.pdf" download="年报.pdf" data-size="2048">年报.pdf</a>\n',
	);
	await run(page, (w) => w.a.setMode("preview"));
	await expect(page.locator(".fo-preview .attachment a")).toHaveAttribute("href", "/files/1.pdf");
});

test("embedded attachments download with their content; large ones are refused", async ({ page }) => {
	await open(page, "{ attachments: { maxSize: 1000 } }");
	await page.locator(rich).first().click();
	await give(page, "paste", rich, [{ name: "page.html", type: "text/html" }]);
	const link = page.locator(".fo-attachment a");
	await expect(link).toHaveAttribute("href", "data:application/octet-stream;base64,aGk=");
	const [download] = await Promise.all([page.waitForEvent("download"), link.click()]);
	expect(download.suggestedFilename()).toBe("page.html");
	expect(readFileSync((await download.path()) as string, "utf8")).toBe("hi");
	await give(page, "drop", ".fo-attachment", [{ name: "big.zip", type: "application/zip", bytes: 2000 }]);
	await expect(page.getByRole("alert")).toContainText("文件超过 1000 B");
});

test("attachments and emoji can be turned off", async ({ page }) => {
	await open(page, "{ attachments: false, emojis: false }");
	await expect(page.getByRole("button", { name: "图片", exact: true })).toBeVisible();
	await expect(page.getByRole("button", { name: "附件", exact: true })).toHaveCount(0);
	await expect(page.getByRole("button", { name: "表情", exact: true })).toHaveCount(0);
	await give(page, "drop", rich, [{ name: "a.pdf", type: "application/pdf" }]);
	await expect(page.locator(".fo-attachment")).toHaveCount(0);
	await page.locator(rich).first().click();
	await page.keyboard.type("/");
	await expect(page.locator(".fo-slash-menu")).toContainText("图片");
	await expect(page.locator(".fo-slash-menu")).not.toContainText("附件");
});

test("emoji: inserts at the caret, searches in two languages, remembers recent ones", async ({ page }) => {
	await open(page, '{ defaultValue: "ab" }');
	await page.locator(rich).first().click();
	await page.keyboard.press("Home");
	await page.keyboard.press("ArrowRight");
	const button = page.getByRole("button", { name: "表情", exact: true });
	const panel = page.locator(".fo-emoji-panel");
	await button.click();
	await expect(panel.getByRole("searchbox")).toBeFocused();
	await page.keyboard.type("火箭");
	await expect(panel.locator("[data-emoji]")).toHaveCount(1);
	await page.keyboard.press("Enter");
	await expect(panel).toHaveCount(0);
	// The caret follows the emoji.
	await page.keyboard.type("!");
	expect(await markdown(page)).toBe("a🚀!b\n");

	await button.click();
	await expect(panel.locator('[data-section="recent"]')).toContainText("🚀");
	await page.keyboard.type("thumbs up");
	await panel.getByRole("button", { name: /^👍/ }).click();
	expect(await markdown(page)).toBe("a🚀!👍b\n");

	await button.click();
	await page.keyboard.press("Escape");
	await expect(panel).toHaveCount(0);
	await page.keyboard.type("?");
	expect(await markdown(page)).toBe("a🚀!👍?b\n");
});

test("emoji: from the slash menu, in source mode, and with custom groups", async ({ page }) => {
	await open(
		page,
		'{ defaultValue: "ab", emojis: [{ label: "团队", emojis: ["(๑•̀ㅂ•́)و", { emoji: "🐳", keywords: "docker" }] }] }',
	);
	await page.locator(rich).first().click();
	await page.keyboard.press("End");
	await page.keyboard.type(" /表情");
	await page.keyboard.press("Enter");
	const panel = page.locator(".fo-emoji-panel");
	await expect(panel.locator("[data-emoji]")).toHaveCount(2);
	await panel.locator("[data-emoji]").last().click();
	expect(await markdown(page)).toBe("ab 🐳\n");

	await page.getByRole("tab", { name: "源码" }).click();
	const source = page.locator(".fo-md-source textarea");
	await source.focus();
	await source.evaluate((el: HTMLTextAreaElement) => el.setSelectionRange(2, 2));
	await page.getByRole("button", { name: "表情", exact: true }).click();
	await panel.locator(`[data-section="group-0"] [data-emoji]`).first().click();
	await expect(source).toHaveValue("ab(๑•̀ㅂ•́)و 🐳\n");
});

test("read-only images open large; nothing else can be changed", async ({ page }) => {
	await open(page, '{ readOnly: true, defaultValue: "![cat](/cat.svg)" }');
	await page.locator(".fo-image-zoom").click();
	await expect(page.locator(".fo-lightbox img")).toBeVisible();
	await page.locator(".fo-lightbox-close").click();
	await expect(page.locator(".fo-lightbox")).toHaveCount(0);
	await expect(page.locator(".fo-image-toolbar, .fo-resize-handle")).toHaveCount(0);
});

test("the viewer goes through the images, zooms, and leaves the page at the last one", async ({ page }) => {
	await open(page, '{ defaultValue: "![one](/one.svg)\\n\\ntext\\n\\n![two](/two.svg)\\n\\n![three](/three.svg)" }');
	const images = page.locator(".fo-image-frame img");
	await images.first().dblclick();
	const viewer = page.locator(".fo-lightbox");
	const shown = viewer.locator("[data-current] img");
	await expect(shown).toHaveAttribute("src", "/one.svg");
	await expect(viewer.locator(".fo-lightbox-count")).toHaveText("1 / 3");
	await expect(viewer.locator(".fo-lightbox-caption")).toHaveText("one");
	await expect(viewer.getByRole("button", { name: "上一张" })).toBeHidden();

	await page.keyboard.press("ArrowRight");
	await expect(shown).toHaveAttribute("src", "/two.svg");
	await viewer.getByRole("button", { name: "下一张" }).click();
	await expect(shown).toHaveAttribute("src", "/three.svg");
	await page.keyboard.press("ArrowRight");
	await expect(viewer.locator(".fo-lightbox-count")).toHaveText("3 / 3");

	await expect.poll(async () => Math.round((await shown.boundingBox())?.width ?? 0)).toBe(600);
	await page.mouse.move(640, 360);
	await page.mouse.wheel(0, -100);
	await expect(viewer).toHaveAttribute("data-zoomed", "");
	expect((await shown.boundingBox())?.width).toBeGreaterThan(800);
	await page.keyboard.press("0");
	await expect(viewer).not.toHaveAttribute("data-zoomed", "");

	await page.keyboard.press("Escape");
	await expect(viewer).toHaveCount(0);
	const chosen = await run(page, (w) => w.a.store.selectedIds().map((id: string) => w.a.store.get(id).props.src));
	expect(chosen).toEqual(["/three.svg"]);
	// None of them is left out of sight.
	for (const image of await images.all()) await expect(image).toBeVisible();
});

for (const virtual of [false, true]) {
	test(`the preview${virtual ? " of a long document" : ""} opens images large, but does not change them`, async ({ page }) => {
		await open(page, `{ virtualPreview: ${virtual}, defaultValue: "![one](/one.svg)\\n\\n" + "text\\n\\n".repeat(40) + "![two](/two.svg)" }`);
		await run(page, (w) => w.a.setMode("preview"));
		const images = page.locator(".fo-preview figure > img");
		await images.first().click();
		const viewer = page.locator(".fo-lightbox");
		await expect(viewer.locator(".fo-lightbox-count")).toHaveText("1 / 2");
		await expect(viewer.getByRole("button", { name: "裁剪和旋转" })).toHaveCount(0);
		await page.keyboard.press("ArrowRight");
		await page.keyboard.press("Escape");
		await expect(viewer).toHaveCount(0);
		await expect(page.locator('.fo-preview img[src="/two.svg"]')).toBeInViewport();
	});
}

test("an image is cropped and turned, stored anew, and that is one undo step", async ({ page }) => {
	await open(page, "{ uploadImage: hold }");
	await page.locator(rich).first().click();
	await give(page, "paste", rich, [png("shot.png")]);
	await waiting(page, 1);
	await run(page, async (w) => {
		const canvas = new OffscreenCanvas(400, 200);
		const context = canvas.getContext("2d") as OffscreenCanvasRenderingContext2D;
		// Red on the left, blue on the right.
		context.fillStyle = "#f00";
		context.fillRect(0, 0, 200, 200);
		context.fillStyle = "#00f";
		context.fillRect(200, 0, 200, 200);
		w.first = URL.createObjectURL(await canvas.convertToBlob({ type: "image/png" }));
		w.uploads[0].resolve(w.first);
	});
	const image = page.locator(".fo-image-frame img");
	await expect(image).toHaveJSProperty("naturalWidth", 400);
	await image.click();
	await page.getByRole("button", { name: "裁剪和旋转" }).click();
	const sheet = page.locator(".fo-st");
	const size = sheet.locator(".fo-st-top output");
	await expect(size).toHaveText("400 × 200");
	await sheet.getByRole("button", { name: "1:1" }).click();
	await expect(size).toHaveText("200 × 200");
	await sheet.getByRole("button", { name: "自由" }).click();
	await sheet.getByRole("button", { name: "还原" }).click();
	await expect(size).toHaveText("400 × 200");
	// The right side to the middle: only the red is left.
	const side = await sheet.locator('[data-corner="e"]').boundingBox();
	const frame = await sheet.locator(".fo-st-frame").boundingBox();
	if (!side || !frame) throw new Error("no frame");
	const y = frame.y + frame.height / 2;
	await page.mouse.move(frame.x + frame.width, y);
	await page.mouse.down();
	await page.mouse.move(frame.x + frame.width / 2, y, { steps: 5 });
	await page.mouse.up();
	await expect(size).toHaveText("200 × 200");
	await sheet.getByRole("button", { name: "左右翻转" }).click();
	await sheet.getByRole("button", { name: "向左旋转" }).click();
	await sheet.getByRole("button", { name: "完成" }).click();
	await waiting(page, 2);
	await expect(sheet).toHaveCount(0);
	await run(page, (w) => {
		w.second = URL.createObjectURL(w.uploads[1].file);
		w.uploads[1].resolve(w.second);
	});
	await expect.poll(() => run(page, (w) => w.a.isUploading())).toBe(false);
	await expect(image).toHaveJSProperty("naturalWidth", 200);
	const color = await image.evaluate(async (img: HTMLImageElement) => {
		await img.decode();
		const canvas = new OffscreenCanvas(1, 1);
		const context = canvas.getContext("2d") as OffscreenCanvasRenderingContext2D;
		context.drawImage(img, 0, 0, 1, 1);
		return [...context.getImageData(0, 0, 1, 1).data];
	});
	expect(color[0]).toBeGreaterThan(230);
	expect(color[2]).toBeLessThan(25);
	// Its words are as they were.
	await expect(page.locator(".fo-caption")).toHaveValue("shot");
	await run(page, (w) => w.a.undo());
	expect(await run(page, (w) => w.a.getBlocks().find((b: { type: string }) => b.type === "image").props.src === w.first)).toBe(true);
});

test("a vector image is not edited, and Escape leaves that screen", async ({ page }) => {
	await open(page, '{ defaultValue: "![cat](/cat.svg)" }');
	await page.locator(".fo-image-frame img").click();
	await page.getByRole("button", { name: "裁剪和旋转" }).click();
	await expect(page.getByText("动图和矢量图只能保持原样")).toBeVisible();
	await expect(page.getByRole("button", { name: "完成" })).toBeDisabled();
	await page.keyboard.press("Escape");
	await expect(page.locator(".fo-st")).toHaveCount(0);
});

test("the host saves images and hears of what covers the page", async ({ page }) => {
	await open(
		page,
		`{ defaultValue: "![cat](/cat.svg)", images: {
			saveFile: (file) => { window.saved = [file.name, file.type]; },
			onOpen: (close) => { window.back = close; },
			onClose: () => { window.left = (window.left ?? 0) + 1; },
		} }`,
	);
	await page.locator(".fo-image-frame img").dblclick();
	const viewer = page.locator(".fo-lightbox");
	await viewer.getByRole("button", { name: "存储图片" }).click();
	await expect.poll(() => run(page, (w) => w.saved)).toEqual(["cat.svg", "image/svg+xml"]);
	await viewer.getByRole("button", { name: "裁剪和旋转" }).click();
	await expect(page.locator(".fo-st")).toBeVisible();
	// One step at a time: the screen on top, then the viewer.
	expect(await run(page, (w) => w.back())).toBe(false);
	await expect(page.locator(".fo-st")).toHaveCount(0);
	await expect(viewer).toBeVisible();
	expect(await run(page, (w) => w.left)).toBeUndefined();
	expect(await run(page, (w) => w.back())).toBe(true);
	await expect(viewer).toHaveCount(0);
	expect(await run(page, (w) => w.left)).toBe(1);
});

test("sizes and places are in the toolbar; the same size again is its own", async ({ page }) => {
	await open(page, '{ defaultValue: "![cat](/cat.svg)" }');
	await page.locator(".fo-image-frame img").click();
	const bar = page.locator(".fo-image-toolbar");
	await bar.getByRole("button", { name: "大小和位置" }).click();
	await bar.getByRole("button", { name: "小图" }).click();
	await bar.getByRole("button", { name: "左对齐" }).click();
	expect(await markdown(page)).toContain('<p align="left"><img src="/cat.svg" alt="cat" width="33%"></p>');
	await bar.getByRole("button", { name: "小图" }).click();
	expect(await markdown(page)).toContain('<p align="left"><img src="/cat.svg" alt="cat"></p>');
	await bar.getByRole("button", { name: "返回" }).click();
	await expect(bar.getByRole("button", { name: "查看大图" })).toBeVisible();
});

test("opened again, the text below pictures does not move while they load", async ({
	page,
}) => {
	// The same for both visits: every height that the last line was at.
	await page.addInitScript(() => {
		const tops: number[] = [];
		Object.assign(window, { tops });
		const look = () => {
			requestAnimationFrame(look);
			const last = document.querySelector(".fo-blocks > .fo-blk:last-child");
			const top = last && Math.round(last.getBoundingClientRect().top);
			if (top && tops[tops.length - 1] !== top) tops.push(top);
		};
		look();
	});
	// Its own size, a part of the width, wider than the page, none at all, and
	// an address that another page has made: it fails for ever.
	const text =
		'![](/a.svg)\n\n<img src="/b.svg" alt="" width="50%">\n\n![](/wide.svg)\n\n![gone](/gone.png)\n\n![ended](blob:http://folio.test/3b0f4d3c-7f5e-4f0e-9d0e-2f8a5b0c1d2e)\n\nlast';
	const visit = async () => {
		await open(page, JSON.stringify({ defaultValue: text }));
		await expect(page.locator(".fo-image-failed")).toHaveCount(2);
		await expect
			.poll(() =>
				page
					.locator(".fo-image-frame img")
					.evaluateAll((all) =>
						all.map((img) => (img as HTMLImageElement).naturalWidth),
					),
			)
			.toEqual([600, 600, 2000]);
		await page.waitForTimeout(400);
		return run(page, (w) => w.tops as number[]);
	};
	await page.route(/\.test\/(\w+\.svg|gone\.png)$/, async (route) => {
		await new Promise((done) => setTimeout(done, 300));
		const url = route.request().url();
		if (url.endsWith(".png")) return route.fulfill({ status: 404, body: "" });
		const [width, height] = url.includes("wide") ? [2000, 500] : [600, 300];
		return route.fulfill({
			contentType: "image/svg+xml",
			headers: { "cache-control": "no-store" },
			body: `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><rect width="100%" height="100%" fill="#48f"/></svg>`,
		});
	});
	// open() has a route of its own, and the last one that is added comes first.
	const slow = page.route.bind(page);
	page.route = async (url, handler, options) =>
		slow(
			url,
			(route, request) =>
				/\.(svg|png)$/.test(request.url())
					? route.fallback()
					: handler(route, request),
			options,
		);
	const first = await visit();
	expect(first.length).toBeGreaterThan(1);
	const again = await visit();
	expect(again).toEqual([first[first.length - 1]]);

	// Only the sizes are kept, by a short name and not by the address.
	const kept = await page.evaluate(
		() => localStorage.getItem("folio:pictures") ?? "",
	);
	expect(JSON.parse(kept)).toHaveLength(5);
	expect(kept).not.toContain("svg");
});
