/** Pictures that go to a place of the user's own; GitHub and S3 are played here. */
import { readFileSync } from "node:fs";
import { expect, type Page, test } from "@playwright/test";

const dists: Record<string, URL> = {
	"": new URL("../packages/folio/dist/", import.meta.url),
	images: new URL("../packages/images/dist/", import.meta.url),
	glass: new URL("../packages/float-glass/dist/", import.meta.url),
};
const DOT = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";
const RAW = "https://raw.githubusercontent.com/me/pictures/main/images/";
const GLASS = process.env.E2E_SKIN === "float-glass";
const KEPT = `{ github: { repo: "me/pictures", branch: "main", folder: "images", address: "" }, use: "github" }`;
const CORS = { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "access-control-allow-methods": "*" };

interface Github {
	/** Paths of what was sent, in order. */
	sent: string[];
	/** Another answer than that all is well. */
	fail: { status: number; message: string } | null;
	/** Sending waits for this. */
	gate: Promise<void> | null;
	/** What is in the repository, by name. */
	files: Map<string, string>;
	/** Cleanings and what was brought back. */
	commits: string[];
	/** Changes wait for this, while one can look. */
	hold: Promise<void> | null;
	/** What it says is there, where that is not the truth. */
	stale: Map<string, string> | null;
}

/** As far as a repository is asked for its files, and for a commit that changes them. */
function answerGit(github: Github, path: string, method: string, body: { message?: string; tree?: { path: string; sha: string | null }[] } | null) {
	if (path.startsWith("ref/")) return { object: { sha: "head" } };
	if (method === "GET" && path.startsWith("commits/")) return { tree: { sha: "root" } };
	// By the name of the branch, when one only looks.
	if (path.startsWith("trees/root") || path.startsWith("trees/main")) return { tree: [{ path: "images", type: "tree", sha: "images" }] };
	if (path.startsWith("trees/images")) return { tree: [...(github.stale ?? github.files)].map(([path, sha]) => ({ path, sha, type: "blob", size: 200_000 })) };
	if (path === "trees")
		for (const { path, sha } of body?.tree ?? [])
			if (sha) github.files.set(path.replace("images/", ""), sha);
			else github.files.delete(path.replace("images/", ""));
	if (path === "commits") github.commits.push(body?.message ?? "");
	return { sha: "next" };
}

async function open(page: Page, { note = "上面\n\n下面", setUp = true, before = "", options = "" } = {}): Promise<Github> {
	const github: Github = { sent: [], fail: null, gate: null, files: new Map(), commits: [], hold: null, stale: null };
	const picture = { contentType: "image/png", headers: CORS, body: Buffer.from(DOT, "base64") };
	await page.route("https://api.github.com/**", async (route) => {
		const request = route.request();
		if (request.method() === "OPTIONS") return route.fulfill({ status: 204, headers: CORS });
		await github.gate;
		if (github.fail) return route.fulfill({ status: github.fail.status, headers: CORS, json: { message: github.fail.message } });
		const git = new URL(request.url()).pathname.split("/git/")[1];
		if (git && request.method() !== "GET") await github.hold;
		if (git) return route.fulfill({ headers: CORS, json: answerGit(github, git, request.method(), request.postDataJSON()) });
		if (request.method() === "HEAD") return route.fulfill({ status: github.files.has(new URL(request.url()).pathname.split("/contents/images/")[1]) ? 200 : 404, headers: CORS });
		if (request.method() === "GET") return route.fulfill({ headers: CORS, json: { private: false, permissions: { push: true } } });
		const name = new URL(request.url()).pathname.replace("/repos/me/pictures/contents/images/", "");
		github.sent.push(name);
		github.files.set(name, `sha-${name}`);
		return route.fulfill({ status: 201, headers: CORS, json: {} });
	});
	await page.route("https://raw.githubusercontent.com/**", (route) => route.fulfill(picture));
	await page.route("https://folio.test/**", (route) => {
		const [, dir, file] = new URL(route.request().url()).pathname.match(/^\/(?:(images|glass)\/)?(.*)$/) ?? [];
		if (file)
			return route.fulfill({
				contentType: file.endsWith(".css") ? "text/css" : "text/javascript",
				body: readFileSync(new URL(file, dists[dir ?? ""])),
			});
		return route.fulfill({
			contentType: "text/html",
			body: `<!doctype html><html lang="zh"${GLASS ? ' data-skin="float-glass"' : ""}><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><link rel="stylesheet" href="/style.css"><link rel="stylesheet" href="/glass/style.css"><link rel="stylesheet" href="/images/style.css"><style>body{margin:0;font-family:system-ui}</style></head><body><div id="a" style="height:100vh"></div><script type="module">
import { createEditor } from "/folio.standalone.js";
import { floatGlass } from "/glass/index.js";
import { imageHosting } from "/images/index.js";
import { github } from "/images/github.js";
import { s3 } from "/images/s3.js";
const hosting = imageHosting({ providers: [github(), s3()], ${options} });
let first;
const plugins = [{ name: "look", setup(editor) { window.inner = editor; } }, hosting];
const make = (setUp) => {
	window.a = createEditor("#a", { locale: "zh", versions: false, storageKey: "note", skin: ${GLASS ? "floatGlass" : "undefined"}, plugins, defaultValue: ${JSON.stringify(note)} });
};
window.hosting = hosting;
// What was filled in on an earlier day.
if (${setUp} && !localStorage.getItem("set")) {
	localStorage.setItem("set", "1");
	const { browserStorage } = await import("/storage.js");
	const storage = browserStorage();
	await storage.collection("images/secrets", { secret: true }).put({ key: "github", value: { token: "t" } });
	await storage.collection("images/settings").put(...Object.entries(${KEPT}).map(([key, value]) => ({ key, value })));
}
${before}
make();
</script></body></html>`,
		});
	});
	await page.goto("https://folio.test/");
	await expect(page.locator(".folio, .fo-editor, .fo-block-list").first()).toBeVisible();
	await page.waitForFunction(() => Boolean((window as never as { inner: unknown }).inner));
	return github;
}

/** A picture on the clipboard, each number another one. */
async function paste(page: Page, shade = 1) {
	// Not with the mouse: the toolbar of a picture may lie over the words.
	await page.evaluate(() => (window as never as { a: { focus(at: string): void } }).a.focus("start"));
	await expect(page.locator(".fo-rich:focus")).toHaveCount(1);
	await page.evaluate(async (shade) => {
		const canvas = document.createElement("canvas");
		canvas.width = canvas.height = 40;
		const context = canvas.getContext("2d") as CanvasRenderingContext2D;
		context.fillStyle = `rgb(${shade * 40}, 90, 160)`;
		context.fillRect(0, 0, 40, 40);
		const blob = (await new Promise((done) => canvas.toBlob((made) => done(made as Blob)))) as Blob;
		const data = new DataTransfer();
		data.items.add(new File([blob], "IMG_我的照片.png", { type: "image/png" }));
		document.activeElement?.dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }));
	}, shade);
}
const sources = (page: Page) =>
	page.evaluate(() =>
		(window as never as { a: { getBlocks(): { type: string; props: { src: string } }[] } }).a
			.getBlocks()
			.filter(({ type }) => type === "image")
			.map(({ props }) => (props.src.startsWith("data:") ? "data" : props.src)),
	);
const run = (page: Page, code: string) => page.evaluate(code);

test("a picture is in the document first, and then only its address", async ({ page }) => {
	const github = await open(page);
	let go = () => {};
	github.gate = new Promise((done) => { go = done; });
	await paste(page);
	await expect.poll(() => sources(page)).toEqual(["data"]);
	go();
	await expect.poll(() => sources(page)).toEqual([expect.stringMatching(/^https:\/\/raw\.githubusercontent\.com\/me\/pictures\/main\/images\/[0-9a-f]{2}\/[0-9a-f]{32}\.png$/)]);
	expect(github.sent).toHaveLength(1);
	expect(github.sent[0]).not.toContain("IMG");
	// Neither a step of its own nor something that undo brings back.
	const [address] = await sources(page);
	await run(page, "a.undo()");
	expect(await sources(page)).toEqual([]);
	await run(page, "a.redo()");
	expect(await sources(page)).toEqual([address]);
	// The same one once more is there already.
	await paste(page);
	await expect.poll(() => sources(page)).toEqual([address, address]);
	expect(github.sent).toHaveLength(1);
});

test("its settings are with those of the editor, and not where one adds blocks", async ({ page }) => {
	await open(page);
	await page.getByRole("button", { name: "设置" }).first().click();
	const row = page.locator(".fo-setting-leads", { hasText: "图片存放" });
	await expect(row).toContainText("GitHub");
	await row.click();
	await expect(page.locator(".im-panel")).toBeVisible();
	await expect(row).toHaveCount(0);
	await run(page, "a.focus('end')");
	await page.keyboard.press("Enter");
	await page.keyboard.type("/图");
	await expect(page.locator(".fo-menu, .fo-slash").getByText("图片", { exact: true }).first()).toBeVisible();
	await expect(page.locator(".fo-menu, .fo-slash").getByText("图片存放")).toHaveCount(0);
});

test("without a place of one's own nothing leaves the document", async ({ page }) => {
	const github = await open(page, { setUp: false });
	await paste(page);
	await expect.poll(() => sources(page)).toEqual(["data"]);
	await page.waitForTimeout(500);
	expect(github.sent).toEqual([]);
	await page.locator(".fo-image-frame img").first().click();
	await expect(page.getByRole("button", { name: "传到图床" })).toHaveCount(0);
});

test("only what the user adds is sent: not what was there, nor what others write", async ({ page }) => {
	const github = await open(page, { note: `上面\n\n![a](data:image/png;base64,${DOT})\n\n下面` });
	await paste(page, 2);
	await expect.poll(async () => (await sources(page)).filter((src) => src.startsWith(RAW)).length).toBe(1);
	expect(await sources(page)).toContain("data");
	expect(github.sent).toHaveLength(1);
	// Until all are asked for.
	await run(page, "hosting.sendAll(inner)");
	await expect.poll(() => sources(page)).toEqual([expect.stringContaining(RAW), expect.stringContaining(RAW)]);
});

test("one that did not get there stays, says why, and goes later", async ({ page }) => {
	const github = await open(page);
	github.fail = { status: 401, message: "Bad credentials" };
	await paste(page);
	const line = page.locator(".im-trouble");
	await expect(line).toContainText("还存在文档里。密钥不对，或者过期了。");
	expect(await sources(page)).toEqual(["data"]);
	github.fail = null;
	await line.getByRole("button", { name: "再试" }).click();
	await expect.poll(() => sources(page)).toEqual([expect.stringContaining(RAW)]);
	await expect(line).toHaveCount(0);
});

test("what was on its way when the page closed goes the next time", async ({ page }) => {
	const github = await open(page);
	github.gate = new Promise(() => {});
	await paste(page);
	await expect.poll(() => sources(page)).toEqual(["data"]);
	await page.waitForTimeout(900);
	github.gate = null;
	await page.reload();
	await expect.poll(() => sources(page), { timeout: 10_000 }).toEqual([expect.stringContaining(RAW)]);
});

test("a picture is sent and taken back with its buttons", async ({ page }) => {
	const github = await open(page, { note: `上面\n\n![a](data:image/png;base64,${DOT})\n\n下面` });
	const image = page.locator(".fo-image-frame img").first();
	await image.click();
	await page.getByRole("button", { name: "传到图床" }).click();
	await expect.poll(() => sources(page)).toEqual([expect.stringContaining(RAW)]);
	await page.getByRole("button", { name: "收回到文档里" }).click();
	await expect.poll(() => sources(page)).toEqual(["data"]);
	// It is not sent again by itself; undo gives the address back.
	await page.waitForTimeout(400);
	expect(await sources(page)).toEqual(["data"]);
	expect(github.sent).toHaveLength(1);
	await run(page, "a.undo()");
	expect(await sources(page)).toEqual([expect.stringContaining(RAW)]);
	// One that the other side does not give away says so.
	await page.route("https://raw.githubusercontent.com/**", (route) => route.abort());
	await page.getByRole("button", { name: "收回到文档里" }).click();
	await expect(page.locator(".im-trouble")).toContainText("没有收回来。");
	expect(await sources(page)).toEqual([expect.stringContaining(RAW)]);
});

test("its button is a ring while a picture is on its way", async ({ page }) => {
	const github = await open(page, { note: `上面\n\n![a](data:image/png;base64,${DOT})\n\n下面` });
	let go = () => {};
	github.gate = new Promise((done) => { go = done; });
	await page.locator(".fo-image-frame img").first().click();
	const bar = page.locator(".fo-image-toolbar");
	const button = bar.locator('[data-item="imageSend"]');
	await expect(button).toHaveAccessibleName("传到图床");
	await expect(button.locator(".fo-busy-ring")).toHaveCount(0);
	await button.click();
	await expect(button).toHaveAccessibleName(/^正在传/);
	await expect(button).toHaveAttribute("aria-busy", "true");
	await expect(button.locator(".fo-busy-ring")).toBeVisible();
	// It does not fade like one that cannot be used.
	await expect(button).toHaveCSS("opacity", "1");
	await button.click({ force: true });
	go();
	await expect(button).toHaveCount(0);
	await expect(bar.locator('[data-item="imageTakeBack"]')).toBeVisible();
	expect(github.sent).toHaveLength(1);
});

test("the ring says how much of a picture has left", async ({ page }) => {
	await open(page, { note: `上面\n\n![a](data:image/png;base64,${DOT})\n\n下面` });
	// The network is played here, so there is nothing that takes time.
	await page.evaluate(() => {
		const send = XMLHttpRequest.prototype.send;
		XMLHttpRequest.prototype.send = function (body) {
			Object.assign(window, {
				told: (loaded: number) => this.upload.dispatchEvent(new ProgressEvent("progress", { lengthComputable: true, loaded, total: 100 })),
				finish: () => send.call(this, body),
			});
		};
	});
	await page.locator(".fo-image-frame img").first().click();
	const button = page.locator('.fo-image-toolbar [data-item="imageSend"]');
	await button.click();
	await expect(button).toHaveAccessibleName("正在传");
	await run(page, "told(40)");
	await expect(button).toHaveAccessibleName("正在传，40%");
	await expect(button.locator("circle").last()).toHaveAttribute("stroke-dasharray", "40 100");
	await run(page, "told(100)");
	await expect(button).toHaveAccessibleName("传完了，正在看能不能打开");
	await expect(button.locator("[data-turns]")).toBeVisible();
	await run(page, "finish()");
	await expect.poll(() => sources(page)).toEqual([expect.stringContaining(RAW)]);
});

test("a picture is made smaller before it is sent, unless one does not want it", async ({ page, browserName }) => {
	const github = await open(page);
	const big = (seed: number) =>
		page.evaluate(async (seed) => {
			(window as never as { a: { focus(at: string): void } }).a.focus("start");
			const canvas = document.createElement("canvas");
			canvas.width = canvas.height = 260;
			const context = canvas.getContext("2d") as CanvasRenderingContext2D;
			const noise = context.createImageData(260, 260);
			let last = seed;
			for (let i = 0; i < noise.data.length; i++) {
				last = (last * 48271) % 2147483647;
				noise.data[i] = i % 4 === 3 ? 255 : last % 256;
			}
			context.putImageData(noise, 0, 0);
			const blob = (await new Promise((done) => canvas.toBlob((made) => done(made as Blob)))) as Blob;
			const data = new DataTransfer();
			data.items.add(new File([blob], "a.png", { type: "image/png" }));
			await new Promise((done) => setTimeout(done, 100));
			document.activeElement?.dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }));
			return blob.size;
		}, seed);
	expect(await big(3)).toBeGreaterThan(50 * 1024);
	// Safari does not write WebP; this one has nothing to be seen through.
	const smaller = browserName === "webkit" ? /\.jpg$/ : /\.webp$/;
	await expect.poll(() => github.sent).toEqual([expect.stringMatching(smaller)]);
	await run(page, "hosting.openSettings(inner)");
	const toggle = page.getByRole("switch", { name: "上传前把图片压小" });
	await expect(toggle).toHaveAttribute("aria-checked", "true");
	await toggle.click();
	await expect(toggle).toHaveAttribute("aria-checked", "false");
	await run(page, "inner.closeSide()");
	await big(5);
	await expect.poll(() => github.sent[1]).toMatch(/\.png$/);
});

test.describe("cleaning up", () => {
	const nameOf = (sign: string) => `${sign}${sign}/${sign.repeat(32)}.png`;
	const DAY = 24 * 3600_000;
	/** a: in the document, b: old and used by nobody, c: just sent, d: from who knows where, e: in the other document. */
	async function fill(page: Page, options = "documents: window.docs") {
		const github = await open(page, {
			note: `上面\n\n![a](${RAW}${nameOf("a")})`,
			options,
			before: `{
				const storage = (await import("/storage.js")).browserStorage();
				const at = (sign, days) => ({ key: "me/pictures@main/images/" + sign + sign + "/" + sign.repeat(32) + ".png", value: Date.now() - days * ${DAY} });
				if (!localStorage.getItem("noted")) { localStorage.setItem("noted", "1"); await storage.collection("images/sent").put(at("b", 9), at("c", 2), at("e", 30)); }
			}`,
		});
		for (const sign of "abcde") github.files.set(nameOf(sign), `sha-${sign}`);
		return github;
	}
	const DOCS = `documents: (window.docs = { list: async () => [{ id: "note", title: "这一篇" }, { id: "other", title: "另一篇" }], read: async (id) => { if (window.broken && id === "other") throw new Error("broken"); return id === "note" ? window.inner.getBlocks() : [{ props: { src: "https://cdn.example/${nameOf("e")}" } }, ...(window.more ?? [])]; } })`;
	const manage = async (page: Page) => {
		await run(page, "hosting.openManager(inner)");
		return page.locator(".fo-side");
	};

	test("removes what nobody uses, in one go, and brings it back", async ({ page }) => {
		const github = await fill(page, DOCS);
		const panel = await manage(page);
		await expect(panel).toContainText("5 张图，共 1.0 MB");
		for (const words of ["在用 2", "没人用 2", "不确定 1"]) await expect(panel.getByRole("button", { name: words })).toBeVisible();
		await panel.getByRole("button", { name: "清理没人用的 1 张（200 KB）" }).click();
		// Only what goes is shown while it asks.
		await expect(panel.locator(".im-grid button")).toHaveCount(1);
		expect(github.files.size).toBe(5);
		await panel.getByRole("button", { name: "取消" }).click();
		await expect(panel.locator(".im-grid button")).toHaveCount(2);
		await panel.getByRole("button", { name: /^清理没人用的/ }).click();
		await panel.getByRole("button", { name: "删掉", exact: true }).click();
		await expect(panel.locator(".im-one")).toContainText("删掉了。");
		await expect(panel).toContainText("清理了 1 张，200 KB");
		expect([...github.files.keys()]).toEqual(["a", "c", "d", "e"].map(nameOf));
		expect(github.commits).toEqual(["Remove 1 picture"]);
		await expect(panel).toContainText("没有要清理的。");
		await panel.getByRole("button", { name: "恢复" }).first().click();
		await expect(panel.locator(".im-one")).toContainText("恢复了。");
		await expect(panel).toContainText("5 张图");
		expect(github.files.get(nameOf("b"))).toBe("sha-b");
		// As if it were new: not offered at once again.
		await expect(panel).toContainText("没有要清理的。");
		await expect(panel.getByRole("button", { name: "恢复" })).toHaveCount(0);
	});

	test("says what it does while it removes, also when the page is left", async ({ page }) => {
		const github = await fill(page, DOCS);
		const panel = await manage(page);
		await panel.getByRole("button", { name: /^不确定/ }).click();
		await panel.getByRole("button", { name: nameOf("d") }).click();
		await panel.getByRole("button", { name: "删掉" }).click();
		let go = () => {};
		github.hold = new Promise((done) => { go = done; });
		await panel.getByRole("button", { name: "删掉" }).click();
		await expect(panel.locator(".im-one")).toHaveText("正在从图床删掉…");
		await expect(panel.locator(".im-one .im-ring")).toBeVisible();
		await expect(panel.locator(".im-grid [data-going] .im-ring")).toBeVisible();
		// Closed and opened again: it still goes on.
		await run(page, "inner.closeSide()");
		await manage(page);
		await expect(panel.locator(".im-one")).toHaveText("接着做上次没做完的…");
		go();
		await expect(panel).toContainText("4 张图");
		await expect(panel.locator(".im-one")).toBeHidden();
		expect(github.commits).toEqual(["Remove 1 picture"]);
	});

	test("goes on after a reload with what was half done", async ({ page }) => {
		const github = await fill(page, DOCS);
		const panel = await manage(page);
		await panel.getByRole("button", { name: /^清理没人用的/ }).click();
		github.hold = new Promise(() => {});
		await panel.getByRole("button", { name: "删掉", exact: true }).click();
		await expect(panel.locator(".im-one")).toHaveText("正在从图床删掉…");
		await page.reload();
		await page.waitForFunction(() => Boolean((window as never as { inner: unknown }).inner));
		expect(github.files.size).toBe(5);
		github.hold = null;
		await manage(page);
		await expect(panel.locator(".im-one")).toContainText("删掉了。");
		expect([...github.files.keys()]).toEqual(["a", "c", "d", "e"].map(nameOf));
		expect(github.commits).toEqual(["Remove 1 picture"]);
		// GitHub does not know it everywhere at once: what is gone does not come back.
		github.stale = new Map([...github.files, [nameOf("b"), "sha-b"]]);
		await page.reload();
		await page.waitForFunction(() => Boolean((window as never as { inner: unknown }).inner));
		await manage(page);
		await expect(panel.locator(".im-ring")).toHaveCount(0);
		await expect(panel).toContainText("4 张图");
		await expect(panel.getByRole("button", { name: "恢复" })).toHaveCount(1);
	});

	test("shows at once what was there the last time", async ({ page }) => {
		const github = await fill(page, DOCS);
		const panel = await manage(page);
		await expect(panel.getByRole("button", { name: "在用 2" })).toBeVisible();
		await page.reload();
		await page.waitForFunction(() => Boolean((window as never as { inner: unknown }).inner));
		let go = () => {};
		github.gate = new Promise((done) => { go = done; });
		github.files.delete(nameOf("d"));
		await manage(page);
		await expect(panel).toContainText("5 张图，共 1.0 MB");
		await expect(panel).toContainText("正在更新…");
		await expect(panel.getByRole("button", { name: "不确定 1" })).toBeVisible();
		go();
		await expect(panel).toContainText("4 张图");
		await expect(panel).not.toContainText("正在更新…");
		// The names and sizes only: it is synced.
		const kept = await run(page, `inner.storage.collection("images/seen").all().then((all) => JSON.stringify(all))`);
		expect(kept).toContain(nameOf("a"));
		expect(kept).not.toContain("这一篇");
	});

	test("is a row of its own in the settings", async ({ page }) => {
		await fill(page, DOCS);
		await page.getByRole("button", { name: "设置" }).first().click();
		await page.locator(".fo-setting-leads", { hasText: "管理图片" }).click();
		await expect(page.locator(".fo-side")).toContainText("5 张图");
		await run(page, "hosting.openSettings(inner)");
		await page.locator(".fo-side").getByRole("button", { name: "文档里", exact: true }).click();
		await run(page, "inner.closeSide()");
		await page.getByRole("button", { name: "设置" }).first().click();
		await expect(page.locator(".fo-setting-leads", { hasText: "图片存放" })).toBeVisible();
		await expect(page.locator(".fo-setting-leads", { hasText: "管理图片" })).toHaveCount(0);
	});

	test("says where a picture is used, and lets one go that one has looked at", async ({ page }) => {
		const github = await fill(page, DOCS);
		const panel = await manage(page);
		await panel.getByRole("button", { name: "在用 2" }).click();
		await panel.getByRole("button", { name: nameOf("e") }).click();
		await expect(panel).toContainText("用在：另一篇");
		await expect(panel.getByRole("button", { name: "删掉" })).toHaveCount(0);
		await panel.getByRole("button", { name: "不确定 1" }).click();
		await expect(panel).toContainText("看过一张再删一张");
		await panel.getByRole("button", { name: nameOf("d") }).click();
		await panel.getByRole("button", { name: "删掉" }).click();
		await expect(panel).toContainText("删掉这张图？");
		expect(github.files.size).toBe(5);
		await panel.getByRole("button", { name: "删掉" }).click();
		await expect.poll(() => github.files.has(nameOf("d"))).toBe(false);
	});

	test("keeps what was written in meanwhile, and what undo can bring back", async ({ page }) => {
		const github = await fill(page, DOCS);
		const panel = await manage(page);
		await panel.getByRole("button", { name: /^清理没人用的/ }).click();
		await page.evaluate((src) => Object.assign(window, { more: [{ props: { src } }] }), RAW + nameOf("b"));
		await panel.getByRole("button", { name: "删掉", exact: true }).click();
		await expect(panel.getByRole("button", { name: "在用 3" })).toBeVisible();
		expect(github.files.size).toBe(5);
		await run(page, "a.setBlocks([])");
		await run(page, "inner.closeSide()");
		await manage(page);
		await expect(panel.getByRole("button", { name: "在用 3" })).toBeVisible();
	});

	test("removes nothing where a document could not be read, or none are known", async ({ page }) => {
		await fill(page, DOCS);
		await run(page, "window.broken = true");
		const panel = await manage(page);
		await expect(panel.getByRole("alert")).toContainText("“另一篇”没有读出来");
		await expect(panel.locator(".im-grid button")).toHaveCount(5);
		await expect(panel.getByRole("button", { name: /清理|删掉/ })).toHaveCount(0);
		await run(page, "window.broken = false");
		await panel.getByRole("button", { name: "再试" }).click();
		await expect(panel.getByRole("button", { name: /^清理没人用的/ })).toBeVisible();
	});

	test("without documents one can only look", async ({ page }) => {
		await fill(page, "");
		const panel = await manage(page);
		await expect(panel).toContainText("这里只能看，不能删");
		await panel.getByRole("button", { name: nameOf("b") }).click();
		await expect(panel.getByRole("link", { name: "打开" })).toHaveAttribute("href", RAW + nameOf("b"));
		await expect(panel.getByRole("button", { name: /清理|删掉/ })).toHaveCount(0);
	});

	test("what was removed is sent again when it is pasted again", async ({ page }) => {
		const github = await fill(page, DOCS);
		await paste(page);
		await expect.poll(() => github.sent.length).toBe(1);
		const [name] = github.sent;
		await run(page, "a.undo()");
		// Seen in this editor, so it is not offered; removed elsewhere, it is gone.
		github.files.delete(name);
		await page.evaluate(async () => {
			const { browserStorage } = await import("/storage.js" as string);
			await browserStorage().collection("images/cleaned").put({ key: "1", value: { place: "elsewhere", pictures: [] } });
		});
		await paste(page);
		await expect.poll(() => github.sent.length).toBe(2);
	});
});

test("one that was taken back is not sent twice", async ({ page }) => {
	const github = await open(page);
	// Not the dot: that is what a place is tried with, and is never noted.
	const other = "iVBORw0KGgoAAAANSUhEUgAAAAQAAAAECAIAAAAmkwkpAAAAEElEQVR4nGNQmJAARwzEcQC2QxEB2M13NQAAAABJRU5ErkJggg==";
	await page.route("https://raw.githubusercontent.com/**", (route) => route.fulfill({ contentType: "image/png", headers: CORS, body: Buffer.from(other, "base64") }));
	await paste(page);
	await expect.poll(() => sources(page)).toEqual([expect.stringContaining(RAW)]);
	const again = async () => {
		const back = page.locator('[data-item="imageTakeBack"]');
		// Selected, so small a one is all beneath its handles.
		if (!(await back.isVisible())) await page.locator(".fo-image-frame img").first().click();
		await back.click();
		await expect.poll(() => sources(page)).toEqual(["data"]);
		await page.locator('[data-item="imageSend"]').click();
		await expect.poll(() => sources(page)).toEqual([expect.stringContaining(RAW)]);
	};
	// Here it is the same for every address, so the first time it is another picture.
	await again();
	expect(github.sent).toHaveLength(2);
	await again();
	expect(github.sent).toHaveLength(2);
	// Nor on another day, when only what was kept is known; asked, GitHub has it.
	await page.waitForTimeout(900); // It is saved.
	await page.reload();
	await page.waitForFunction(() => Boolean((window as never as { inner: unknown }).inner));
	await again();
	expect(github.sent).toHaveLength(2);
	// Removed there by hand: it is sent, and not only its old address put in.
	github.files.clear();
	await page.waitForTimeout(900); // It is saved.
	await page.reload();
	await page.waitForFunction(() => Boolean((window as never as { inner: unknown }).inner));
	await again();
	expect(github.sent).toHaveLength(3);
});

test.describe("the panel", () => {
	const side = (page: Page) => page.locator(".fo-side");
	const settings = (page: Page) => run(page, "hosting.openSettings(inner)");

	test("tries a place before it is used, and keeps the key to itself", async ({ page }) => {
		const github = await open(page, { setUp: false });
		await settings(page);
		const panel = side(page);
		await expect(panel.getByRole("button", { name: "文档里", exact: true })).toHaveAttribute("aria-pressed", "true");
		await panel.getByRole("button", { name: "GitHub", exact: true }).click();
		await expect(panel).toContainText("拿到地址的人都能看");
		const save = panel.getByRole("button", { name: "试一下，然后用它" });
		await save.click();
		await expect(panel.getByRole("alert")).toHaveText("仓库: 有一项没有填，或者填得不对。");
		await expect(panel.getByLabel("仓库")).toBeFocused();
		await panel.getByLabel("仓库").fill("https://github.com/me/pictures");
		await panel.getByLabel("令牌").fill("secret-token");
		github.fail = { status: 404, message: "Not Found" };
		await save.click();
		await expect(panel.getByRole("alert")).toContainText("找不到它");
		await expect(panel.getByRole("alert")).toContainText("(Not Found)");
		// What was typed stays.
		await expect(panel.getByLabel("令牌")).toHaveValue("secret-token");
		github.fail = null;
		await save.click();
		await expect(panel).toContainText("正在使用");
		expect(github.sent).toHaveLength(1);
		// What works is only said, until one wants to change it.
		await expect(panel.getByLabel("仓库")).toHaveCount(0);
		await expect(panel.locator(".im-facts")).toContainText("me/pictures");
		await panel.getByRole("button", { name: "更改" }).click();
		await expect(panel.getByLabel("仓库")).toHaveValue("me/pictures");
		await expect(panel.getByLabel("令牌")).toHaveValue("");
		await expect(panel.getByLabel("令牌")).toHaveAttribute("placeholder", "已保存，要换再填");
		const kept = await run(page, "inner.storage.records({}).then((all) => JSON.stringify(all))");
		expect(kept).toContain("me/pictures");
		expect(kept).not.toContain("secret-token");
		// Saved once more without the key: the old one is still good.
		await panel.getByRole("button", { name: "试一下，然后保存" }).click();
		await expect(panel).toContainText("正在使用");
		await paste(page);
		await expect.poll(() => sources(page)).toEqual([expect.stringContaining(RAW)]);
		// Off again, at once.
		await panel.getByRole("button", { name: "文档里", exact: true }).click();
		await paste(page, 3);
		await expect.poll(async () => (await sources(page)).includes("data")).toBe(true);
	});

	test("sends all of a document, stops, and leaves one out", async ({ page }) => {
		const pictures = [1, 2, 3].map((n) => `![${n}](data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="${n * 20}" height="20"/>`)})`).join("\n\n");
		const github = await open(page, { note: `上面\n\n${pictures}` });
		await settings(page);
		const panel = side(page);
		await expect(panel).toContainText("3 张图存在文档里");
		let go = () => {};
		github.gate = new Promise((done) => { go = done; });
		await panel.getByRole("button", { name: "传到图床" }).click();
		await expect(panel).toContainText("已传 0 / 3");
		await panel.getByRole("button", { name: "停下" }).click();
		await expect(panel).toContainText("3 张图存在文档里");
		go();
		await page.waitForTimeout(300);
		expect(await sources(page)).toEqual(["data", "data", "data"]);
		await panel.getByRole("button", { name: "传到图床" }).click();
		await expect(panel).toContainText("没有图片存在文档里");
		const out = panel.getByRole("switch", { name: "这一篇的图片只存在文档里" });
		await out.click();
		await expect(out).toHaveAttribute("aria-checked", "true");
		await paste(page);
		await expect(panel).toContainText("1 张图存在文档里");
		await page.reload();
		await page.waitForFunction(() => Boolean((window as never as { inner: unknown }).inner));
		await settings(page);
		await expect(out).toHaveAttribute("aria-checked", "true");
	});

	test("S3: signs what it sends, and tells when a page is not let in", async ({ page, browserName }) => {
		await open(page, { setUp: false });
		const heads: Record<string, string>[] = [];
		let isOpen = false;
		await page.route("https://b.example.com/**", (route) => {
			if (!isOpen) return route.abort();
			const request = route.request();
			if (request.method() === "PUT") heads.push(request.headers());
			return route.fulfill({ status: request.method() === "OPTIONS" ? 204 : 200, contentType: "image/png", headers: CORS, body: Buffer.from(DOT, "base64") });
		});
		await settings(page);
		const panel = side(page);
		await panel.getByRole("button", { name: "S3", exact: true }).click();
		await panel.getByLabel("存储桶地址").fill("https://b.example.com");
		await panel.getByLabel("Access Key").fill("AK");
		await panel.getByLabel("Secret Key").fill("SK");
		await panel.getByRole("button", { name: "试一下，然后用它" }).click();
		await expect(panel.getByRole("alert")).toContainText("跨域");
		isOpen = true;
		await panel.getByRole("button", { name: "试一下，然后用它" }).click();
		await expect(panel).toContainText("正在使用");
		expect(heads[0].authorization).toContain("Credential=AK/");
		// WebKit changes it, but only where a test looks at what is sent.
		if (browserName !== "webkit") expect(heads[0]["cache-control"]).toContain("immutable");
	});
});

test("the toolbar of a picture goes along when a panel beside it closes", async ({ page }) => {
	await open(page, { note: `上面\n\n![a](data:image/png;base64,${DOT})` });
	await run(page, "hosting.openSettings(inner)");
	await page.locator(".fo-image-frame img").click({ force: true });
	const off = () =>
		page.evaluate(() => {
			const middle = (selector: string) => {
				const { left, width } = (document.querySelector(selector) as Element).getBoundingClientRect();
				return left + width / 2;
			};
			return Math.abs(middle(".fo-image-toolbar") - middle(".fo-image-frame"));
		});
	await expect.poll(off).toBeLessThan(2);
	await run(page, "inner.closeSide()");
	await expect(page.locator(".fo-side")).toHaveCount(0);
	await expect.poll(off).toBeLessThan(2);
});

test.describe("with a finger", () => {
	test.use({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 } });

	test("the panel comes from below, and one can fill it in", async ({ page }) => {
		await open(page, { setUp: false });
		await run(page, "hosting.openSettings(inner)");
		const panel = page.locator(".fo-side");
		await panel.getByRole("button", { name: "GitHub", exact: true }).tap();
		const repo = panel.getByLabel("仓库");
		await repo.tap();
		await expect(repo).toBeFocused();
		await repo.fill("me/pictures");
		await panel.getByLabel("令牌").fill("t");
		await panel.getByRole("button", { name: "jsDelivr" }).tap();
		await expect(panel.getByLabel("图片地址")).toHaveValue(/cdn\.jsdelivr\.net/);
		await panel.getByLabel("图片地址").fill("");
		await panel.getByRole("button", { name: "试一下，然后用它" }).tap();
		await expect(panel).toContainText("正在使用");
		for (const input of await panel.locator("input").all())
			expect(await input.evaluate((el) => Number.parseFloat(getComputedStyle(el).fontSize))).toBeGreaterThanOrEqual(16);
	});

	test("the ring is there on a phone as well", async ({ page }) => {
		const github = await open(page, { note: `上面\n\n![a](data:image/png;base64,${DOT})\n\n下面` });
		let go = () => {};
		github.gate = new Promise((done) => { go = done; });
		await page.locator(".fo-image-frame img").first().tap();
		const button = page.locator('[data-item="imageSend"]');
		await button.tap();
		await expect(button.locator(".fo-busy-ring")).toBeVisible();
		go();
		await expect.poll(() => sources(page)).toEqual([expect.stringContaining(RAW)]);
	});

	test("a picture that did not get there is tried again with a tap", async ({ page }) => {
		const github = await open(page);
		github.fail = { status: 403, message: "Resource not accessible" };
		await paste(page);
		await expect(page.locator(".im-trouble")).toContainText("这个密钥不能往里写。");
		github.fail = null;
		await page.locator(".im-trouble button").tap();
		await expect.poll(() => sources(page)).toEqual([expect.stringContaining(RAW)]);
	});
});

test("pictures in a block of another plugin go as well, each of them", async ({ page }) => {
	// Two in one block: it says which, and puts an address in the place of one.
	const github = await open(page, {
		before: `plugins.push({ name: "pair", blocks: [{ type: "pair", defaults: () => ({ all: [] }), schema: { pictures: {
	of: (b) => b.props.all.filter((src) => src !== "waits"),
	swap: (b, from, to) => b.props.all.includes(from) ? { all: b.props.all.map((src) => src === from ? to : src) } : null,
} }, render(el, { block }) { const show = ({ block }) => { el.textContent = block.props.all.length; }; show({ block }); return { update: show }; } }] });`,
	});
	await run(page, `a.insertBlock("pair", { all: ["data:image/png;base64,${DOT}", "waits", "data:image/gif;base64,R0lGODlhAQABAAAAACw="] })`);
	const all = () => page.evaluate(() => (window as never as { a: { getBlocks(): { type: string; props: { all: string[] } }[] } }).a.getBlocks().find(({ type }) => type === "pair")?.props.all);
	const there = (type: string) => expect.stringMatching(new RegExp(`^https://raw\\.githubusercontent.*\\.${type}$`));
	await expect.poll(all).toEqual([there("png"), "waits", there("gif")]);
	expect(github.sent).toHaveLength(2);
	// Whatever arrives later is in the place of what stood there.
	await run(page, `inner.replacePicture("waits", "https://e.com/late.png")`);
	expect((await all())?.[1]).toBe("https://e.com/late.png");
});
