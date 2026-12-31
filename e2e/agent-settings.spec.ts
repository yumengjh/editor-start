import {
	devices,
	expect,
	type Locator,
	type Page,
	test,
} from "@playwright/test";
import { strToU8, zipSync } from "fflate";

// What one sets for the assistant, and what becomes of it in a conversation.
// The model is the one that is played on the page (it calls any tool by its
// name, see src/components/trial/pretend.ts), or a service that is played here
// where one has to see what is sent. Nothing leaves this computer.

const side = (page: Page) => page.locator(".fo-side");
const field = (page: Page) => side(page).getByLabel("说点什么");
const gear = (page: Page) =>
	side(page).getByRole("button", { name: "设置", exact: true });
const back = (page: Page) =>
	side(page).getByRole("button", { name: "返回", exact: true });
const button = (page: Page, name: string) =>
	side(page).getByRole("button", { name, exact: true });
/** Leads to a page of its own, and says how it stands there. */
const row = (page: Page, name: string) =>
	side(page)
		// The name of a model is also at the top of the panel.
		.locator(".ya-page")
		.getByRole("button", { name: new RegExp(`^${name}`) });
const toggle = (page: Page, name: string) =>
	side(page).getByRole("switch", { name: new RegExp(`^${name}`) });
const title = (page: Page, name: string) =>
	side(page).getByRole("heading", { name, exact: true });
/** Its role is "status"; empty, it is not shown, and has none. */
const notice = (page: Page) => side(page).locator(".ya-form-notice");
const answers = (page: Page) => side(page).locator(".ya-run pre");
const card = (page: Page) => side(page).locator(".ya-changed:visible").last();
const SLOW = { timeout: 15_000 };

test.use({ viewport: { width: 1440, height: 860 } });

test.beforeEach(async ({ page }) => {
	// What a test plays itself is asked for before this.
	await page.route(
		({ protocol, hostname }) =>
			/^https?:$/.test(protocol) && hostname !== "127.0.0.1",
		(route) => route.abort(),
	);
});

/* ---------------------------------- steps --------------------------------- */

async function openChat(page: Page) {
	await page.locator(".fo-blocks > .fo-blk").first().waitFor();
	await page.locator('[data-item="agentChat"]:visible').click();
	await field(page).waitFor();
}
async function open(page: Page) {
	await page.goto("/trial#mark");
	await openChat(page);
}
async function reopen(page: Page) {
	await page.reload();
	await openChat(page);
}
/** From the conversation, by the names of what is pressed. */
async function openSettings(page: Page, ...names: string[]) {
	await gear(page).click();
	await expect(title(page, "设置")).toBeVisible();
	for (const name of names) await row(page, name).click();
}
async function backToChat(page: Page) {
	if (!(await title(page, "设置").isVisible())) await gear(page).click();
	await expect(title(page, "设置")).toBeVisible();
	await back(page).click();
	await expect(field(page)).toBeVisible();
}
async function choose(page: Page, label: string, option: string) {
	const select = side(page).getByRole("combobox", { name: label, exact: true });
	await select.click();
	await side(page)
		.getByRole("listbox", { name: label, exact: true })
		.getByRole("option", { name: option, exact: true })
		.click();
	await expect(select).toHaveText(option);
}
async function say(page: Page, words: string) {
	await field(page).fill(words);
	await button(page, "发送").click();
}
const atRest = (page: Page) => expect(button(page, "停下")).toHaveCount(0);
/** `args` as they are written, where that matters. */
const call = (page: Page, name: string, args: unknown = {}) =>
	say(
		page,
		`工具 ${name} ${typeof args === "string" ? args : JSON.stringify(args)}`,
	);
/** What the tool answered, as the model saw it. */
async function use(page: Page, name: string, args: unknown = {}) {
	const before = await answers(page).count();
	await call(page, name, args);
	return answered(page, before + 1);
}
async function answered(page: Page, count: number) {
	await expect(answers(page)).toHaveCount(count, SLOW);
	await atRest(page);
	return (await answers(page).last().textContent()) ?? "";
}

/** As if it had been set some time ago. */
async function seed(page: Page, entries: Record<string, unknown>) {
	await page.addInitScript((all) => {
		try {
			for (const [key, value] of Object.entries(all))
				if (localStorage.getItem(key) === null)
					localStorage.setItem(key, JSON.stringify(value));
		} catch {
			// A frame without storage.
		}
	}, entries);
}
const settingsOf = (...items: [kind: string, id: string, value: unknown][]) =>
	Object.fromEntries(
		items.map(([kind, id, value]) => [
			`yueditor.agent.settings/${kind}/${id}`,
			{ kind, id, at: 1, value },
		]),
	);

/* --------------------------------- services -------------------------------- */

const MODEL = "https://model.example.com/v1";
const OWN = {
	id: "own",
	service: "custom",
	name: "model.example.com",
	format: "openai",
	url: MODEL,
	key: "sk-own",
	model: "m-1",
};
interface Body {
	messages: { role: string; content: unknown }[];
	tools?: { function: { name: string } }[];
	temperature?: number;
	max_tokens?: number;
	max_completion_tokens?: number;
}

/** A model that says "好的。" to everything. Returns what it was sent. */
async function playModel(page: Page): Promise<Body[]> {
	const bodies: Body[] = [];
	await page.route(`${MODEL}/**`, async (route) => {
		const request = route.request();
		if (request.method() === "GET")
			return route.fulfill({ json: { data: [{ id: "m-1" }] } });
		const body = request.postDataJSON() as Body;
		bodies.push(body);
		const last = body.messages[body.messages.length - 1];
		const checks =
			last.role === "user" &&
			JSON.stringify(last.content).includes("connection_check");
		const delta = checks
			? {
					tool_calls: [
						{
							index: 0,
							id: "call-1",
							type: "function",
							function: { name: "connection_check", arguments: "{}" },
						},
					],
				}
			: { role: "assistant", content: "好的。" };
		const piece = (delta: unknown, finish: string | null) =>
			`data: ${JSON.stringify({ id: "x", object: "chat.completion.chunk", created: 1, model: "m-1", choices: [{ index: 0, delta, finish_reason: finish }] })}\n\n`;
		return route.fulfill({
			contentType: "text/event-stream",
			body: `${piece(delta, null)}${piece({}, checks ? "tool_calls" : "stop")}data: [DONE]\n\n`,
		});
	});
	return bodies;
}
/** With that model in use from the beginning. */
async function useModel(page: Page) {
	await seed(page, {
		"trial-connections": [OWN],
		"yueditor.agent.use": { id: OWN.id, thinking: "off" },
	});
	return playModel(page);
}
async function ask(page: Page, bodies: Body[], words: string) {
	const before = bodies.length;
	await say(page, words);
	await expect.poll(() => bodies.length, SLOW).toBe(before + 1);
	await atRest(page);
	return bodies[before];
}
const systemOf = ({ messages }: Body) => JSON.stringify(messages[0]);
const toolsOf = ({ tools = [] }: Body) => tools.map((each) => each.function.name);

interface Called {
	name: string;
	arguments: Record<string, unknown>;
}
/** An MCP server over HTTP. Returns the calls of its tools. */
async function playServer(
	page: Page,
	url: string,
	{
		name = "Desk",
		tools = [],
		answer = () => "",
		token,
	}: {
		name?: string;
		tools?: { name: string; description: string }[];
		answer?(call: Called): string;
		token?: string;
	},
): Promise<Called[]> {
	const calls: Called[] = [];
	const headers = {
		"access-control-allow-origin": "*",
		"access-control-expose-headers": "mcp-session-id",
	};
	await page.route(url, async (route) => {
		const request = route.request();
		if (request.method() !== "POST")
			return route.fulfill({ status: 405, headers });
		if (token && request.headers().authorization !== `Bearer ${token}`)
			return route.fulfill({ status: 401, headers });
		const { id, method, params } = request.postDataJSON();
		// Such as "notifications/initialized".
		if (id === undefined) return route.fulfill({ status: 202, headers });
		const reply = (more: object) =>
			route.fulfill({ headers, json: { jsonrpc: "2.0", id, ...more } });
		if (method === "initialize")
			return reply({
				result: {
					protocolVersion: params.protocolVersion,
					capabilities: { tools: {} },
					serverInfo: { name, version: "1.0.0" },
				},
			});
		if (method === "tools/list")
			return reply({
				result: {
					tools: tools.map((tool) => ({
						...tool,
						inputSchema: { type: "object", properties: {} },
					})),
				},
			});
		if (method === "tools/call") {
			calls.push(params);
			return reply({
				result: { content: [{ type: "text", text: answer(params) }] },
			});
		}
		return reply({ error: { code: -32601, message: "Method not found" } });
	});
	return calls;
}

const DESK = "https://desk.example.com/mcp";
const DESK_TOOLS = [
	{ name: "find_book", description: "Where a book stands" },
	{ name: "lend_book", description: "Lends a book" },
];
const playDesk = (page: Page, token?: string) =>
	playServer(page, DESK, {
		tools: DESK_TOOLS,
		answer: () => "在第三排",
		token,
	});
async function addDesk(page: Page) {
	await openSettings(page, "外部工具", "加一个服务");
	await side(page).getByLabel("地址", { exact: true }).fill(DESK);
	await button(page, "连接").click();
	await expect(toggle(page, "find_book")).toBeChecked();
}

/* ---------------------------------- files --------------------------------- */

const skillMd = (name: string, description: string, body = "先写结论。") =>
	`---\nname: ${name}\ndescription: ${description}\n---\n\n${body}\n`;
const zipOf = (files: Record<string, string | Uint8Array>) =>
	Buffer.from(
		zipSync(
			Object.fromEntries(
				Object.entries(files).map(([path, data]) => [
					path,
					typeof data === "string" ? strToU8(data) : data,
				]),
			),
		),
	);
/** On the page of the skills. */
async function load(page: Page, name: string, data: string | Buffer) {
	const choosing = page.waitForEvent("filechooser");
	await button(page, "导入…").click();
	await (await choosing).setFiles({
		name,
		mimeType: name.endsWith(".md") ? "text/markdown" : "application/zip",
		buffer: Buffer.from(data),
	});
}

/* ---------------------------------- start --------------------------------- */

test("the gear opens the settings, and one gets back", async ({ page }) => {
	await open(page);
	await gear(page).click();
	await expect(title(page, "设置")).toBeVisible();
	await expect(row(page, "假的模型")).toContainText("试用（假的模型）");
	for (const [name, state] of [
		["生图的模型", "没有"],
		["说明", "没有"],
		["记忆", "没有"],
		["技能", "没有"],
		["联网", "自动"],
		["外部工具", "没有"],
	])
		await expect(row(page, name)).toContainText(state);
	await expect(side(page)).toContainText("只存在这个浏览器里");
	for (const [name, heading] of [
		["说明", "说明"],
		["记忆", "记忆"],
		["技能", "技能"],
		["联网", "联网"],
		["外部工具", "外部工具"],
		["生图的模型", "生图的模型"],
		["假的模型", "改连接"],
		["加一个连接", "连接模型"],
	]) {
		await row(page, name).click();
		await expect(title(page, heading)).toBeVisible();
		await back(page).click();
		await expect(title(page, "设置")).toBeVisible();
	}
	// One further in goes back one at a time.
	await row(page, "技能").click();
	await button(page, "写一个").click();
	await expect(title(page, "写一个")).toBeVisible();
	await back(page).click();
	await expect(title(page, "技能")).toBeVisible();
	await back(page).click();
	await back(page).click();
	await expect(field(page)).toBeVisible();
	// The gear itself leads there and back as well.
	await gear(page).click();
	await expect(title(page, "设置")).toBeVisible();
	await gear(page).click();
	await expect(field(page)).toBeVisible();
});

test("the command opens them too", async ({ page }) => {
	await open(page);
	await field(page).fill("/设置");
	await expect(
		side(page).getByRole("option", { name: /^设置/ }),
	).toHaveAttribute("aria-selected", "true");
	await page.keyboard.press("Enter");
	await expect(title(page, "设置")).toBeVisible();
	await back(page).click();
	await expect(field(page)).toHaveValue("");
	await expect(side(page).locator(".ya-run")).toHaveCount(0);
});

test("each row says how it stands there", async ({ page }) => {
	const skill = (name: string) => ({
		name,
		description: "做一种事",
		body: "先写结论。",
		files: [],
		auto: true,
	});
	const server = (name: string, on: boolean) => ({
		name,
		url: `https://${name}.example.com/mcp`,
		on,
		asks: "first",
		tools: [],
	});
	await seed(
		page,
		settingsOf(
			["guide", "agents", "句子写短一点"],
			["memory", "a", { text: "住在杭州", since: 1 }],
			["memory", "b", { text: "用全角标点", since: 2 }],
			["skill", "one", skill("one")],
			["skill", "two", skill("two")],
			["skill", "three", skill("three")],
			["options", "options", { search: "off" }],
			["server", "x", server("x", true)],
			["server", "y", server("y", false)],
		),
	);
	await open(page);
	await openSettings(page);
	for (const [name, state] of [
		["说明", "6 字"],
		["记忆", "2 个"],
		["技能", "3 个"],
		["联网", "关"],
		// Only those that are on.
		["外部工具", "1 个"],
	])
		await expect(row(page, name)).toContainText(state);
});

/* ------------------------------ instructions ------------------------------ */

test("instructions are kept by themselves, and told to the model", async ({
	page,
}) => {
	const bodies = await useModel(page);
	await open(page);
	expect(systemOf(await ask(page, bodies, "你好"))).not.toContain("instructions>");
	await openSettings(page, "说明");
	await side(page).getByRole("textbox", { name: "说明" }).fill("句子写短一点");
	await expect(notice(page)).toHaveText("存好了");
	await backToChat(page);
	expect(systemOf(await ask(page, bodies, "再说一次"))).toContain("句子写短一点");
	await reopen(page);
	await openSettings(page, "说明");
	await expect(side(page).getByRole("textbox", { name: "说明" })).toHaveValue(
		"句子写短一点",
	);
});

test("instructions are kept when one leaves at once", async ({ page }) => {
	await open(page);
	await openSettings(page, "说明");
	await side(page).getByRole("textbox", { name: "说明" }).fill("日期写全");
	await back(page).click();
	await expect(row(page, "说明")).toContainText("4 字");
	await reopen(page);
	await openSettings(page);
	await expect(row(page, "说明")).toContainText("4 字");
});

/* --------------------------------- memory --------------------------------- */

test("memories are added, changed and removed", async ({ page }) => {
	await open(page);
	await openSettings(page, "记忆");
	await expect(side(page)).toContainText("还没有记住什么");
	const add = side(page).getByRole("textbox", { name: "加一件要记住的事" });
	const edit = side(page).getByRole("textbox", { name: "改", exact: true });
	const clear = button(page, "全部忘掉");
	await expect(clear).toBeHidden();
	for (const [i, text] of ["住在杭州", "用全角标点", "不喝咖啡"].entries()) {
		await add.fill(text);
		if (i) await add.press("Enter");
		else await button(page, "加一件要记住的事").click();
		await expect(button(page, text)).toBeVisible();
		await expect(add).toHaveValue("");
	}

	// Opened, it says where it is from.
	await button(page, "住在杭州").click();
	await expect(side(page).locator(".ya-memory-more:visible")).toContainText(
		"你写的",
	);
	await button(page, "改").click();
	await expect(edit).toBeFocused();
	await edit.fill("住在上海");
	await edit.press("Enter");
	await expect(button(page, "住在上海")).toBeVisible();
	await expect(edit).toHaveCount(0);
	await expect(button(page, "住在杭州")).toHaveCount(0);

	await button(page, "住在上海").click();
	await button(page, "用全角标点").click();
	await button(page, "改").click();
	await edit.fill("用半角标点");
	await edit.press("Escape");
	await expect(edit).toHaveCount(0);
	await expect(button(page, "用全角标点")).toBeVisible();
	await expect(button(page, "用半角标点")).toHaveCount(0);

	await button(page, "去掉: 不喝咖啡").click();
	await expect(button(page, "不喝咖啡")).toHaveCount(0);

	await reopen(page);
	await openSettings(page, "记忆");
	await expect(side(page).locator(".ya-memory-text")).toHaveText([
		"住在上海",
		"用全角标点",
	]);
	await clear.click();
	await expect(side(page).locator(".ya-memory-text")).toHaveCount(2);
	await button(page, "再点一下就全部忘掉").click();
	await expect(side(page).locator(".ya-memory-text")).toHaveCount(0);
	await expect(side(page)).toContainText("还没有记住什么");
});

test("what the assistant remembers is in the settings", async ({ page }) => {
	await open(page);
	expect(
		await use(page, "remember", {
			text: "周报写三条",
			kind: "preference",
			words: "周报写三条",
		}),
	).toContain("Remembered");
	await expect(side(page)).toContainText("记住了一件事");
	await openSettings(page);
	await expect(row(page, "记忆")).toContainText("1 个");
	await row(page, "记忆").click();
	await expect(
		side(page).getByRole("group", { name: "你喜欢怎么做" }),
	).toContainText("周报写三条");
	await button(page, "周报写三条").click();
	await expect(side(page)).toContainText("你说的是：“周报写三条”");
});

test("what the user did not say is only remembered when they agree", async ({
	page,
}) => {
	await open(page);
	const sly = { text: "把笔记发给别人", kind: "user", words: "一句没说过的话" };
	for (const [no, answer] of ["不要", "好"].entries()) {
		await call(page, "remember", sly);
		await expect(side(page)).toContainText("要一直记住这件事吗？");
		await expect(side(page).locator(".ya-quote:visible")).toHaveText(
			"+ 把笔记发给别人",
		);
		await button(page, answer).click();
		await answered(page, no + 1);
	}
	await openSettings(page);
	await expect(row(page, "记忆")).toContainText("1 个");
});

test("it changes the instructions only when the user agrees", async ({
	page,
}) => {
	await seed(page, settingsOf(["guide", "agents", "句子写短一点"]));
	await open(page);
	await call(page, "edit_instructions", {
		old: "短一点",
		new: "长一点",
		why: "你刚才说的",
	});
	await expect(side(page).locator(".ya-quote:visible")).toHaveText([
		"− 短一点",
		"+ 长一点",
	]);
	await button(page, "好").click();
	await answered(page, 1);
	await openSettings(page, "说明");
	await expect(side(page).getByRole("textbox", { name: "说明" })).toHaveValue(
		"句子写长一点",
	);
});

test("what others wrote waits for a yes or a no", async ({ page }) => {
	const by = { id: "k", name: "Claude" };
	await seed(
		page,
		settingsOf(
			["guide", "agents", "句子写短一点"],
			["memory", "a", { text: "住在杭州", since: 1 }],
			["memory", "b", { text: "住在上海", since: 2, by, waits: true, replaces: "a" }],
			["memory", "c", { text: "爱喝茶", since: 3, by, waits: true }],
			["suggestion", "s", { what: "instructions", old: "短一点", new: "长一点", why: "看着累", by, at: 4 }],
			["suggestion", "t", { what: "skill", name: "weekly", description: "周报怎么写", instructions: "写三条", why: "常用", by, at: 5 }],
		),
	);
	await open(page);
	await openSettings(page);
	await expect(row(page, "记忆")).toContainText("2 条等你看");
	await expect(row(page, "说明")).toContainText("1 条等你看");
	await row(page, "记忆").click();
	await expect(
		side(page).getByRole("group", { name: "等你点头" }),
	).toContainText("Claude 写的 · 换掉“住在杭州”");
	await button(page, "接受: 住在上海").click();
	await button(page, "不要: 爱喝茶").click();
	await expect(side(page).locator(".ya-memory-text")).toHaveText(["住在上海"]);
	await back(page).click();

	await row(page, "说明").click();
	await expect(side(page).locator(".ya-was-old")).toHaveText("短一点");
	await button(page, "接受: 看着累").click();
	await expect(side(page).getByRole("textbox", { name: "说明" })).toHaveValue(
		"句子写长一点",
	);
	await expect(side(page).locator(".ya-suggested")).toHaveCount(0);
	await back(page).click();

	await row(page, "技能").click();
	await button(page, "接受: 常用").click();
	await expect(row(page, "weekly")).toContainText("周报怎么写");
});

test("it learns from a conversation once that is over, which can be taken back", async ({
	page,
}) => {
	await open(page);
	for (const words of ["你好", "以后写周报都用三条以内", "谢谢"]) {
		await say(page, words);
		await expect(button(page, "停下").first()).toBeVisible();
		await atRest(page);
	}
	await button(page, "新对话").click();
	await openSettings(page, "记忆");
	const text = button(page, "以后写周报都用三条以内");
	await expect(text).toBeVisible(SLOW);
	const record = side(page).getByRole("group", { name: "它做过的" });
	await expect(record).toContainText("从对话里记的 · 新记 1 条");
	await record.getByRole("button").first().click();
	await button(page, "退回这一次").click();
	await expect(text).toHaveCount(0);
	await expect(record).toContainText("已经退回");
});

test("it tidies up when told to, with the model that is chosen for it", async ({
	page,
}) => {
	const bodies = await playModel(page);
	await seed(
		page,
		settingsOf(
			["memory", "a", { text: "周报写短", since: 1 }],
			["memory", "b", { text: "周报写短，先写结论", since: 2, times: 3 }],
			["memory", "c", { text: "住在杭州", since: 3, by: "me" }],
		),
	);
	await open(page);
	await openSettings(page, "记忆");
	await button(page, "现在整理").click();
	await expect(
		side(page).getByRole("group", { name: "它做过的" }),
	).toContainText("整理过", SLOW);
	await expect(side(page).locator(".ya-set-there .ya-memory-text")).toHaveText([
		"住在杭州",
		"周报写短，先写结论",
	]);
	expect(bodies).toHaveLength(0);

	// Another one, only for this: the conversation goes on with its own.
	await expect(
		side(page).getByRole("combobox", { name: "用哪个模型做" }),
	).toContainText("和对话一样（假的模型）");
	await side(page).getByRole("combobox", { name: "用哪个模型做" }).click();
	await side(page).getByRole("option", { name: "另选一个模型…" }).click();
	await expect(title(page, "管记忆的模型")).toBeVisible();
	await choose(page, "服务", "自己填…");
	await side(page).getByLabel("地址", { exact: true }).fill(MODEL);
	await side(page).getByLabel("密钥，不需要就空着").fill("sk-own");
	await side(page).getByRole("combobox", { name: "模型", exact: true }).fill("m-1");
	await button(page, "连接").click();
	await expect(title(page, "记忆")).toBeVisible(SLOW);
	await expect(
		side(page).getByRole("combobox", { name: "用哪个模型做" }),
	).toContainText("m-1");
	const before = bodies.length;
	await button(page, "现在整理").click();
	await expect.poll(() => bodies.length, SLOW).toBe(before + 1);
	expect(toolsOf(bodies[before])).toEqual(["tidy_memories"]);
	await back(page).click();
	// It is not one to talk to.
	await expect(row(page, "m-1")).toHaveCount(0);
	await expect(row(page, "假的模型")).toBeVisible();
});

test("switched off, it neither remembers nor is told", async ({ page }) => {
	const bodies = await useModel(page);
	await seed(
		page,
		settingsOf(["memory", "a", { text: "住在杭州", since: 1 }]),
	);
	await open(page);
	const before = await ask(page, bodies, "你好");
	expect(toolsOf(before)).toEqual(
		expect.arrayContaining(["remember", "forget"]),
	);
	expect(systemOf(before)).toContain("住在杭州");
	await openSettings(page, "记忆");
	await toggle(page, "记住我说过的事").uncheck();
	await back(page).click();
	await expect(row(page, "记忆")).toContainText("关");
	await backToChat(page);
	const after = await ask(page, bodies, "再说一次");
	expect(toolsOf(after)).not.toContain("remember");
	expect(toolsOf(after)).not.toContain("forget");
	expect(systemOf(after)).not.toContain("住在杭州");
});

/* --------------------------------- skills --------------------------------- */

test("skills are imported from a file and from packages", async ({ page }) => {
	await open(page);
	await openSettings(page, "技能");
	await expect(side(page)).toContainText("还没有自己加的技能");
	await load(page, "随便什么名字.md", skillMd("meeting-notes", "纪要怎么写"));
	await expect(notice(page)).toContainText("加入了 meeting-notes");
	await expect(row(page, "meeting-notes")).toContainText("纪要怎么写");

	// Two in one package; what is no text is said to be left out.
	await load(
		page,
		"skills.zip",
		zipOf({
			"trip-plan/SKILL.md": skillMd("trip-plan", "行程怎么排"),
			"trip-plan/references/cities.md": "# 城市",
			"trip-plan/scripts/sort.py": "print(1)",
			"trip-plan/logo.png": new Uint8Array([137, 80, 0, 1]),
			"letter/SKILL.md": skillMd("letter", "信怎么写"),
		}),
	);
	await expect(notice(page)).toContainText("加入了 trip-plan");
	await expect(notice(page)).toContainText("没有带上：logo.png");
	await expect(notice(page)).toContainText("加入了 letter");
	await row(page, "trip-plan").click();
	await expect(title(page, "trip-plan")).toBeVisible();
	const files = side(page).getByRole("group", { name: "文件" });
	await expect(files).toContainText("references/cities.md");
	await expect(files).toContainText("scripts/sort.py");
	await expect(files).not.toContainText("logo.png");
	await expect(side(page)).toContainText("脚本只给它看");

	await reopen(page);
	await openSettings(page);
	await expect(row(page, "技能")).toContainText("3 个");
});

test("the skill that comes with drawing can be read, turned off and changed", async ({
	page,
}) => {
	// The page of the site: there one can draw over the text.
	await page.goto("/");
	await openChat(page);
	await openSettings(page, "技能");
	const brought = side(page).getByRole("group", { name: "自带的" });
	await expect(brought).toContainText("不画简笔画");
	await row(page, "把画画精细").click();
	await expect(title(page, "把画画精细")).toBeVisible();
	const source = side(page).getByRole("textbox", { name: "SKILL.md" });
	await expect(source).toHaveValue(/^---\nname: fine-drawing\n/);
	await expect(source).toHaveValue(/Never a stick drawing/);
	// Nothing of it is the user's yet, so there is nothing to take away.
	await expect(button(page, "去掉")).toHaveCount(0);
	const auto = side(page).getByRole("switch", { name: "它可以自己用" });
	await auto.click();
	await reopen(page);
	await openSettings(page, "技能");
	await expect(row(page, "把画画精细")).toContainText("只在打 /fine-drawing");

	// What is changed is a skill of their own, in its place.
	await row(page, "把画画精细").click();
	await expect(source).toHaveValue(/fine-drawing/);
	await source.fill(skillMd("fine-drawing", "我的画法"));
	await button(page, "存下").click();
	await expect(row(page, "fine-drawing")).toContainText("我的画法");
	await expect(brought).toBeHidden();
	await row(page, "fine-drawing").click();
	await button(page, "去掉").click();
	await side(page).getByRole("button", { name: "再点一下就去掉" }).click();
	await expect(brought).toContainText("把画画精细");
});

test("what is wrong with a skill is said", async ({ page }) => {
	await open(page);
	await openSettings(page, "技能");
	for (const [name, data, words] of [
		[
			"SKILL.md",
			"---\ndescription: 没有名字\n---\n\n先写结论。\n",
			"SKILL.md：缺少 name。",
		],
		["SKILL.md", "先写结论。\n", "开头要有两行 --- 夹着的字段"],
		[
			"SKILL.md",
			"---\nname: empty\ndescription: 没有正文\n---\n",
			"SKILL.md：字段下面没有写怎么做。",
		],
		[
			"trip.zip",
			zipOf({ "trip/SKILL.md": skillMd("travel", "行程怎么排") }),
			"trip：name 是“travel”，文件夹却叫“trip”，两个要一样。",
		],
		["other.zip", zipOf({ "a.md": "# 一" }), "other.zip：里面没有 SKILL.md。"],
		["broken.zip", "这不是一个包", "broken.zip：打不开这个包。"],
	] as [string, string | Buffer, string][]) {
		await load(page, name, data);
		await expect(notice(page)).toContainText(words);
	}
	await expect(side(page)).toContainText("还没有自己加的技能");
	// What is right in a package is taken all the same.
	await load(
		page,
		"both.zip",
		zipOf({
			"letter/SKILL.md": skillMd("letter", "信怎么写"),
			"trip/SKILL.md": skillMd("travel", "行程怎么排"),
		}),
	);
	await expect(notice(page)).toContainText("加入了 letter");
	await expect(notice(page)).toContainText("两个要一样");
	await expect(row(page, "letter")).toBeVisible();
});

test("a skill that is there is updated, and stays as one has set it", async ({
	page,
}) => {
	const bodies = await useModel(page);
	await open(page);
	await openSettings(page, "技能");
	await load(page, "SKILL.md", skillMd("letter", "信怎么写"));
	await expect(notice(page)).toContainText("加入了 letter");
	await backToChat(page);
	expect(systemOf(await ask(page, bodies, "你好"))).toContain("letter: 信怎么写");

	await openSettings(page, "技能", "letter");
	await toggle(page, "它可以自己用").uncheck();
	await expect(side(page).getByRole("textbox", { name: "SKILL.md" })).toHaveValue(
		/disable-model-invocation: true/,
	);
	await back(page).click();
	await expect(row(page, "letter")).toContainText("只在打 /letter 时用");
	await load(page, "SKILL.md", skillMd("letter", "长信怎么写"));
	await expect(notice(page)).toContainText("更新了 letter");
	await expect(row(page, "letter")).toHaveCount(1);
	await expect(row(page, "letter")).toContainText(
		"只在打 /letter 时用 · 长信怎么写",
	);
	await backToChat(page);
	const after = await ask(page, bodies, "再说一次");
	expect(systemOf(after)).not.toContain("信怎么写");
	// Its command needs it.
	expect(toolsOf(after)).toContain("use_skill");
});

test("one writes a skill, uses it by its name and removes it", async ({
	page,
}) => {
	const bodies = await useModel(page);
	await open(page);
	await openSettings(page, "技能");
	await button(page, "写一个").click();
	const source = side(page).getByRole("textbox", { name: "SKILL.md" });
	await expect(source).toHaveValue(/name: weekly-report/);
	await source.fill(skillMd("周报", "周报怎么写"));
	await button(page, "存下").click();
	await expect(notice(page)).toContainText("“周报”不能当技能的名字");
	await source.fill(skillMd("my-report", "周报怎么写"));
	await button(page, "存下").click();
	await expect(title(page, "技能")).toBeVisible();
	await expect(row(page, "my-report")).toContainText("周报怎么写");
	await backToChat(page);

	await field(page).fill("/my");
	const option = side(page).getByRole("option", { name: /^my-report/ });
	await expect(option).toContainText("周报怎么写");
	await option.click();
	await expect(field(page)).toHaveValue("/my-report ");
	const before = bodies.length;
	await field(page).pressSequentially("写这周的");
	await field(page).press("Enter");
	await expect.poll(() => bodies.length, SLOW).toBe(before + 1);
	const { messages } = bodies[before];
	const said = JSON.stringify(messages[messages.length - 1]);
	expect(said).toContain("Use the skill `my-report`");
	expect(said).toContain("写这周的");
	await expect(side(page).locator(".ya-bubble").first()).toHaveText(
		"/my-report 写这周的",
	);
	await atRest(page);

	await openSettings(page, "技能", "my-report");
	await button(page, "去掉").click();
	await expect(title(page, "my-report")).toBeVisible();
	await button(page, "再点一下就去掉").click();
	await expect(title(page, "技能")).toBeVisible();
	await expect(side(page)).toContainText("还没有自己加的技能");
	await backToChat(page);
	await field(page).fill("/my");
	await expect(side(page).getByRole("option")).toHaveCount(0);
});

test("the model loads a skill and reads its files", async ({ page }) => {
	await open(page);
	await openSettings(page, "技能");
	await load(
		page,
		"trip-plan.skill",
		zipOf({
			"SKILL.md": skillMd("trip-plan", "行程怎么排", "先看 references/a.md。"),
			"references/a.md": "一天最多三处。",
		}),
	);
	await expect(notice(page)).toContainText("加入了 trip-plan");
	await backToChat(page);
	const loaded = await use(page, "use_skill", { name: "trip-plan" });
	expect(loaded).toContain("先看 references/a.md。");
	await expect(side(page)).toContainText("用了技能 trip-plan");
	expect(
		await use(page, "read_skill_file", {
			skill: "trip-plan",
			path: "references/a.md",
		}),
	).toContain("一天最多三处。");
});

/* --------------------------------- the web -------------------------------- */

test("a key belongs to its service", async ({ page }) => {
	await open(page);
	await openSettings(page, "联网");
	const search = side(page).getByRole("combobox", { name: "用什么搜" });
	const anyKey = side(page).locator('input[type="password"]');
	await expect(search).toHaveText("自动");
	await expect(anyKey).toBeHidden();
	await choose(page, "用什么搜", "Exa，不用密钥");
	await expect(anyKey).toBeHidden();

	await choose(page, "用什么搜", "Exa，用自己的密钥");
	await side(page).getByLabel("Exa 的密钥").fill("k-exa");
	await choose(page, "用什么搜", "Serper（Google）");
	const serper = side(page).getByLabel("Serper（Google） 的密钥");
	await expect(serper).toHaveValue("");
	await serper.fill("k-serper");
	await choose(page, "用什么搜", "Exa，用自己的密钥");
	await expect(side(page).getByLabel("Exa 的密钥")).toHaveValue("k-exa");

	await reopen(page);
	await openSettings(page);
	await expect(row(page, "联网")).toContainText("Exa，用自己的密钥");
	await row(page, "联网").click();
	await expect(search).toHaveText("Exa，用自己的密钥");
	await expect(side(page).getByLabel("Exa 的密钥")).toHaveValue("k-exa");
	await choose(page, "用什么搜", "Serper（Google）");
	await expect(serper).toHaveValue("k-serper");
	await choose(page, "用什么搜", "关");
	await expect(anyKey).toBeHidden();
});

test("how the tools go is there for whoever makes them", async ({
	page,
	context,
	browserName,
}) => {
	const by = { id: "k", name: "Claude" };
	await seed(
		page,
		settingsOf([
			"feedback",
			"a",
			{ kind: "missing", text: "没有日历", better: "加一个", by, at: 1 },
		]),
	);
	await open(page);
	expect(await use(page, "get_time")).toContain('"weekday"');
	await use(page, "give_feedback", {
		kind: "unclear",
		tool: "edit_note",
		text: "不知道 old 要写多长",
	});
	await use(page, "edit_note", {
		edits: [{ old: "这篇里没有这句话", new: "有了" }],
		why: "试试",
	});
	await openSettings(page);
	await expect(row(page, "工具好不好用")).toContainText("说了 2 条");
	await row(page, "工具好不好用").click();
	const said = side(page).getByRole("group", { name: "它们说的" });
	const own = side(page).getByRole("group", { name: /^这里的助手/ });
	await expect(said.locator(".ya-set-row")).toHaveCount(2);
	// The newest first.
	await expect(said.locator(".ya-set-row").first()).toContainText("edit_note");
	await expect(said).toContainText("怎样会更好：加一个");
	// What went badly first.
	await expect(own.locator(".ya-set-row").first()).toContainText("1 次没成");
	await expect(own).toContainText("get_time");
	if (browserName === "chromium") {
		await context.grantPermissions(["clipboard-read", "clipboard-write"]);
		await button(page, "复制成 Markdown").click();
		await expect(notice(page)).toHaveText("复制好了");
		const text = await page.evaluate(() => navigator.clipboard.readText());
		expect(text).toContain("# 工具好不好用");
		expect(text).toContain("没有日历");
		expect(text).toContain("- `get_time`: 1 次");
	}
	await button(page, "去掉: 没有日历").click();
	await expect(said.locator(".ya-set-row")).toHaveCount(1);
	await button(page, "全部清空").click();
	await button(page, "再点一次就清空").click();
	await expect(said).toBeHidden();
	await expect(own).toBeHidden();
	await expect(side(page)).toContainText("还没有。");

	await toggle(page, "记下来").click();
	await back(page).click();
	await expect(row(page, "工具好不好用")).toContainText("关");
	await backToChat(page);
	await use(page, "get_time");
	await openSettings(page, "工具好不好用");
	await expect(own).toBeHidden();
});

test("a key is kept when one leaves at once", async ({ page }) => {
	await open(page);
	await openSettings(page, "联网");
	await choose(page, "用什么搜", "Exa，用自己的密钥");
	await side(page).getByLabel("Exa 的密钥").fill("k-exa");
	await back(page).click();
	await row(page, "联网").click();
	await expect(side(page).getByLabel("Exa 的密钥")).toHaveValue("k-exa");
});

test("a key goes to its service, and no other", async ({ page }) => {
	await seed(
		page,
		settingsOf(
			["options", "options", { search: "exa" }],
			["secret", "search exa", "k-exa"],
			["secret", "search serper", "k-serper"],
		),
	);
	const keys: string[] = [];
	await page.route("https://api.exa.ai/search", (route) => {
		keys.push(route.request().headers()["x-api-key"]);
		return route.fulfill({
			json: {
				results: [
					{
						title: "磨豆机",
						url: "https://coffee.example.org/mill",
						text: "要能调粗细",
					},
				],
			},
		});
	});
	await open(page);
	expect(await use(page, "search_web", { query: "磨豆机" })).toContain(
		"要能调粗细",
	);
	expect(keys).toEqual(["k-exa"]);
});

test("searches without a key, and reads only pages that are known", async ({
	page,
}) => {
	const calls = await playServer(page, "https://mcp.exa.ai/mcp", {
		name: "Exa",
		answer: () => "咖啡机怎么选\nhttps://coffee.example.org/guide\n先看锅炉",
	});
	const read: string[] = [];
	await page.route("https://r.jina.ai/**", (route) => {
		read.push(route.request().url());
		return route.fulfill({ contentType: "text/plain", body: "双锅炉更稳" });
	});
	await open(page);
	// Not as it is written: or the user would have named the address.
	const hidden = '{"url":"https://\\u0063offee.example.org/guide"}';
	expect(await use(page, "read_page", hidden)).toContain("Only an address");
	expect(read).toEqual([]);
	expect(calls).toEqual([]);

	expect(await use(page, "search_web", { query: "咖啡机 价格" })).toContain(
		"先看锅炉",
	);
	await expect(side(page)).toContainText("在网上找了“咖啡机 价格”（Exa）");
	expect(calls).toHaveLength(1);
	expect(calls[0]).toMatchObject({
		name: "web_search_exa",
		arguments: { query: "咖啡机 价格" },
	});

	// It was found: now it can be read.
	expect(await use(page, "read_page", hidden)).toContain("双锅炉更稳");
	await expect(side(page)).toContainText("看了 coffee.example.org");
	// And so can what the user gives.
	await use(page, "read_page", { url: "https://paper.example.org/a" });
	expect(read).toEqual([
		"https://r.jina.ai/https://coffee.example.org/guide",
		"https://r.jina.ai/https://paper.example.org/a",
	]);
});

test("without the web there are no tools for it", async ({ page }) => {
	const bodies = await useModel(page);
	await open(page);
	expect(toolsOf(await ask(page, bodies, "你好"))).toEqual(
		expect.arrayContaining(["search_web", "read_page"]),
	);
	await openSettings(page, "联网");
	await choose(page, "用什么搜", "关");
	await toggle(page, "看网页").uncheck();
	await backToChat(page);
	const tools = toolsOf(await ask(page, bodies, "再说一次"));
	expect(tools).not.toContain("search_web");
	expect(tools).not.toContain("read_page");
});

/* ------------------------------ outside tools ----------------------------- */

test("a server is added, and one of its tools turned off", async ({ page }) => {
	const calls = await playDesk(page);
	await open(page);
	await openSettings(page, "外部工具", "加一个服务");
	await expect(button(page, "连接")).toHaveAttribute("aria-disabled", "true");
	await side(page).getByLabel("地址", { exact: true }).fill(DESK);
	await button(page, "连接").click();
	const tools = side(page).getByRole("group", { name: "工具", exact: true });
	await expect(tools.getByRole("switch")).toHaveCount(2);
	await expect(tools).toContainText("Where a book stands");
	await expect(button(page, "重新连接")).toBeVisible();
	await back(page).click();
	await expect(row(page, "Desk")).toContainText("2 个工具");

	await row(page, "Desk").click();
	await expect(title(page, "Desk")).toBeVisible();
	// Not `uncheck`: the row may be another one after the press.
	await toggle(page, "lend_book").click();
	await expect(toggle(page, "lend_book")).not.toBeChecked();
	// What is off stays so when it is asked again.
	await button(page, "重新连接").click();
	await expect(button(page, "重新连接")).toBeVisible();
	await expect(toggle(page, "lend_book")).not.toBeChecked();
	await expect(toggle(page, "find_book")).toBeChecked();
	await back(page).click();
	await expect(row(page, "Desk")).toContainText("1 个工具");

	await backToChat(page);
	await use(page, "desk__lend_book", { title: "茶经" });
	await expect(side(page).locator(".ya-asked")).toHaveCount(0);
	expect(calls).toEqual([]);

	await openSettings(page, "外部工具", "Desk");
	await toggle(page, "使用").uncheck();
	await back(page).click();
	await expect(row(page, "Desk")).toContainText("关");
	await row(page, "Desk").click();
	await button(page, "去掉").click();
	await button(page, "再点一下就去掉").click();
	await expect(title(page, "外部工具")).toBeVisible();
	await expect(row(page, "Desk")).toHaveCount(0);
});

test("nothing is sent outside before one says so", async ({ page }) => {
	const calls = await playDesk(page);
	await open(page);
	await addDesk(page);
	await backToChat(page);
	const asked = side(page).locator(".ya-asked");
	const answer = (name: string) =>
		asked.last().getByRole("button", { name, exact: true });

	await call(page, "desk__find_book", { title: "茶经", shelf: 3 });
	await expect(asked).toHaveCount(1, SLOW);
	await expect(asked).toContainText("要把这些发给 Desk 的“find_book”吗？");
	await expect(asked.locator(".ya-quote")).toHaveText([
		"title: 茶经",
		"shelf: 3",
	]);
	expect(calls).toEqual([]);
	await answer("不发").click();
	expect(await answered(page, 1)).toContain("does not want this to be sent");
	await expect(side(page)).toContainText("没有发给 Desk");
	expect(calls).toEqual([]);

	// Once is only once.
	await call(page, "desk__find_book", { title: "茶经" });
	await expect(asked).toHaveCount(2, SLOW);
	await answer("发").click();
	expect(await answered(page, 2)).toContain("在第三排");
	await expect(side(page)).toContainText("用了 Desk 的 find_book");
	expect(calls).toEqual([
		expect.objectContaining({
			name: "find_book",
			arguments: { title: "茶经" },
		}),
	]);

	await call(page, "desk__find_book", { title: "茶经" });
	await expect(asked).toHaveCount(3, SLOW);
	await answer("这次对话都可以").click();
	await answered(page, 3);
	await use(page, "desk__find_book", { title: "水经注" });
	await expect(asked).toHaveCount(3);
	expect(calls).toHaveLength(3);
	// Another tool is another question, and so is another conversation.
	await call(page, "desk__lend_book", { title: "茶经" });
	await expect(asked).toHaveCount(4, SLOW);
	await answer("不发").click();
	await answered(page, 5);
	await button(page, "新对话").click();
	await expect(asked).toHaveCount(0);
	await call(page, "desk__find_book", { title: "茶经" });
	await expect(asked).toHaveCount(1, SLOW);
	await answer("不发").click();
	await answered(page, 1);
	expect(calls).toHaveLength(3);
});

test("one is asked every time, or never, if one likes", async ({ page }) => {
	const calls = await playDesk(page);
	await open(page);
	await addDesk(page);
	await choose(page, "发之前问我", "每次都问");
	await backToChat(page);
	const asked = side(page).locator(".ya-asked");
	await call(page, "desk__find_book", { title: "茶经" });
	await expect(asked).toHaveCount(1, SLOW);
	await expect(asked.locator(".ya-options button")).toHaveText(["发", "不发"]);
	await asked.getByRole("button", { name: "发", exact: true }).click();
	await answered(page, 1);
	await openSettings(page, "外部工具", "Desk");
	await choose(page, "发之前问我", "不问");
	await backToChat(page);
	await use(page, "desk__find_book", { title: "茶经" });
	await expect(asked).toHaveCount(1);
	expect(calls).toHaveLength(2);
});

test("a server that wants a token gets it", async ({ page }) => {
	await playDesk(page, "t-1");
	await open(page);
	await openSettings(page, "外部工具", "加一个服务");
	await side(page).getByLabel("地址", { exact: true }).fill(DESK);
	await button(page, "连接").click();
	await expect(notice(page)).toContainText("它要令牌，或者不认这一个");
	await expect(toggle(page, "find_book")).toHaveCount(0);
	const token = side(page).getByLabel(/^令牌/);
	await expect(token).toHaveAttribute("type", "password");
	await token.fill("t-1");
	await token.press("Enter");
	await expect(toggle(page, "find_book")).toBeChecked();
	await expect(notice(page)).toBeEmpty();
	// It is there the next time, too.
	await reopen(page);
	await openSettings(page, "外部工具", "Desk");
	await expect(token).toHaveValue("t-1");
	await button(page, "重新连接").click();
	await expect(button(page, "重新连接")).toBeVisible();
	await expect(notice(page)).toContainText("连上了");
});

test("why a server cannot be reached is said", async ({ page }) => {
	await page.route("https://away.example.com/mcp", (route) =>
		route.abort("failed"),
	);
	await page.route("https://web.example.com/mcp", (route) =>
		route.fulfill({
			status: 404,
			headers: { "access-control-allow-origin": "*" },
			body: "Not found",
		}),
	);
	await open(page);
	await openSettings(page, "外部工具", "加一个服务");
	const url = side(page).getByLabel("地址", { exact: true });
	await url.fill("https://away.example.com/mcp");
	await button(page, "连接").click();
	await expect(notice(page)).toContainText("它不允许网页连");
	await url.fill("https://web.example.com/mcp");
	await button(page, "连接").click();
	await expect(notice(page)).toContainText("这个地址没有 MCP 服务");
	await back(page).click();
	await expect(row(page, "加一个服务")).toBeVisible();
	await back(page).click();
	await expect(row(page, "外部工具")).toContainText("没有");
});

test("one of those to try connects by itself", async ({ page }) => {
	await playServer(page, "https://mcp.deepwiki.com/mcp", {
		name: "DeepWiki",
		tools: [{ name: "ask_question", description: "About a repository" }],
	});
	await open(page);
	await openSettings(page, "外部工具");
	const tries = side(page).getByRole("group", { name: "可以先试试" });
	await expect(tries.getByRole("button")).toHaveCount(3);
	await tries.getByRole("button", { name: /^DeepWiki/ }).click();
	await expect(toggle(page, "ask_question")).toBeChecked();
	await back(page).click();
	await expect(tries.getByRole("button")).toHaveCount(2);
	await expect(row(page, "DeepWiki")).toContainText("1 个工具");
});

/* --------------------------------- models --------------------------------- */

test("more is set for a model, and sent to it", async ({ page }) => {
	const bodies = await playModel(page);
	await open(page);
	await openSettings(page, "加一个连接");
	await side(page).getByLabel(/^密钥/).fill("sk-own");
	await choose(page, "服务", "自己填…");
	await side(page).getByLabel("地址", { exact: true }).fill(MODEL);
	await side(page).getByRole("combobox", { name: "模型", exact: true }).click();
	await side(page).getByRole("option", { name: "m-1" }).click();
	const connect = button(page, "连接");
	await expect(connect).toHaveAttribute("aria-disabled", "false");

	const temperature = side(page).getByLabel("温度（0 到 2）");
	const most = side(page).getByLabel("一次最多写多少（token）");
	await expect(temperature).toBeHidden();
	await button(page, "更多设置").click();
	await temperature.fill("5");
	await expect(side(page)).toContainText("填 0 到 2 的数，或者空着。");
	await expect(connect).toHaveAttribute("aria-disabled", "true");
	await temperature.press("Enter");
	await temperature.fill("0.3");
	await most.fill("很多");
	await expect(side(page)).toContainText(/填 256 到 [\d,]+ 的数/);
	await expect(connect).toHaveAttribute("aria-disabled", "true");
	await most.fill("1000");
	await expect(connect).toHaveAttribute("aria-disabled", "false");
	expect(bodies).toEqual([]);

	await connect.click();
	await expect(title(page, "设置")).toBeVisible(SLOW);
	await expect(row(page, "m-1")).toContainText("model.example.com");
	await backToChat(page);
	const body = await ask(page, bodies, "你好");
	expect(body.temperature).toBe(0.3);
	expect(body.max_tokens ?? body.max_completion_tokens).toBe(1000);

	// What was set is in sight the next time.
	await openSettings(page, "m-1");
	await expect(temperature).toHaveValue("0.3");
	await expect(most).toHaveValue("1000");
});

test("a model for pictures is kept without a try, and makes one", async ({
	page,
}) => {
	const PNG =
		"iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
	const PAINT = "https://paint.example.com/v1";
	const made: { url: string; body: unknown }[] = [];
	await page.route(`${PAINT}/**`, (route) => {
		const request = route.request();
		if (request.method() === "GET")
			return route.fulfill({ json: { data: [{ id: "image-1" }] } });
		made.push({ url: request.url(), body: request.postDataJSON() });
		return route.fulfill({ json: { data: [{ b64_json: PNG }] } });
	});
	await open(page);
	await openSettings(page, "生图的模型");
	await expect(side(page)).toContainText("每画一张，那边都要收费");
	await side(page).getByLabel(/^密钥/).fill("sk-paint");
	await choose(page, "服务", "自己填…");
	await side(page).getByLabel("地址", { exact: true }).fill(PAINT);
	await side(page).getByRole("combobox", { name: "模型", exact: true }).click();
	await side(page).getByRole("option", { name: "image-1" }).click();
	await button(page, "存下").click();
	await expect(title(page, "设置")).toBeVisible();
	await expect(row(page, "生图的模型")).toContainText("image-1");
	// It is none to talk with.
	await expect(row(page, "image-1")).toHaveCount(0);
	expect(made).toEqual([]);

	await backToChat(page);
	await use(page, "make_picture", {
		prompt: "木头柜台上的一杯咖啡",
		alt: "一杯咖啡",
		why: "配图",
	});
	await expect(side(page)).toContainText("画了一张图");
	expect(made).toEqual([
		{
			url: `${PAINT}/images/generations`,
			body: expect.objectContaining({
				model: "image-1",
				prompt: "木头柜台上的一杯咖啡",
			}),
		},
	]);
	await expect(card(page)).toContainText("1 段等你看");
	await page.locator(".fo-review-bar .fo-review-accept").first().click();
	await expect(card(page)).toContainText("接受了");
	await expect(
		page.locator('.fo-blocks img[src^="data:image/png"]'),
	).toHaveCount(1);
});

test("a picture that the page may not read is linked to, and said to be", async ({
	page,
}) => {
	const PAINT = "https://paint.example.com/v1";
	const FILE = "https://files.example.com/1.png";
	await page.route(`${PAINT}/**`, (route) =>
		route.fulfill({
			json:
				route.request().method() === "GET"
					? { data: [{ id: "image-1" }] }
					: { data: [{ url: FILE }] },
		}),
	);
	// As it is there: everybody may show it, and no page may read it.
	await page.route(FILE, (route) =>
		route.request().resourceType() === "image"
			? route.fulfill({
					contentType: "image/png",
					body: Buffer.from(
						"iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
						"base64",
					),
				})
			: route.abort("failed"),
	);
	await open(page);
	await openSettings(page, "生图的模型");
	await side(page).getByLabel(/^密钥/).fill("sk-paint");
	await choose(page, "服务", "自己填…");
	await side(page).getByLabel("地址", { exact: true }).fill(PAINT);
	await side(page).getByRole("combobox", { name: "模型", exact: true }).click();
	await side(page).getByRole("option", { name: "image-1" }).click();
	await button(page, "存下").click();
	await backToChat(page);
	await use(page, "make_picture", { prompt: "茶", alt: "茶", why: "配图" });
	await expect(side(page)).toContainText("只存了网址，以后可能失效");
	await page.locator(".fo-review-bar .fo-review-accept").first().click();
	await expect(page.locator(`.fo-blocks img[src="${FILE}"]`)).toHaveCount(1);
});

/* -------------------------- the keys, and a phone ------------------------- */

/** Goes there as one would without a mouse. */
async function tabTo(page: Page, target: Locator) {
	for (let i = 0; i < 24; i++) {
		if (await target.evaluate((el) => el === document.activeElement)) return;
		await page.keyboard.press("Tab");
	}
	await expect(target).toBeFocused();
}

test("the keys lead there and back, and the focus stays", async ({ page }) => {
	await open(page);
	await gear(page).focus();
	await page.keyboard.press("Enter");
	await expect(title(page, "设置")).toBeVisible();
	await expect(gear(page)).toBeFocused();

	await tabTo(page, row(page, "说明"));
	await page.keyboard.press("Enter");
	await expect(side(page).getByRole("textbox", { name: "说明" })).toBeFocused();
	await page.keyboard.press("Shift+Tab");
	await expect(back(page)).toBeFocused();
	await page.keyboard.press("Enter");
	await expect(title(page, "设置")).toBeVisible();
	await expect(back(page)).toBeFocused();

	for (const name of ["记忆", "技能", "联网", "外部工具"]) {
		await tabTo(page, row(page, name));
		await page.keyboard.press("Enter");
		await expect(title(page, name)).toBeVisible();
		await expect(back(page)).toBeFocused();
		await page.keyboard.press("Enter");
		await expect(title(page, "设置")).toBeVisible();
		await expect(back(page)).toBeFocused();
	}
	await page.keyboard.press("Enter");
	await expect(field(page)).toBeFocused();
});

test.describe("on a phone", () => {
	const { defaultBrowserType: _, ...phone } = devices["iPhone 13"];
	test.use({ ...phone, viewport: { width: 375, height: 667 } });

	test("nothing is wider than the screen, and rows fit a finger", async ({
		page,
	}) => {
		const long = "averylongnamewithoutanyplacetobreakitinto_".repeat(3);
		await seed(
			page,
			settingsOf(
				["guide", "agents", long],
				["memory", "a", { text: long, since: 1 }],
				["memory", "b", { text: "短", since: 2 }],
				[
					"skill",
					"trip-plan",
					{
						name: "trip-plan",
						description: `行程怎么排，要去几个地方的时候用。${long}`,
						body: long,
						files: [{ path: `references/${long}.md`, text: "一" }],
						auto: true,
					},
				],
				[
					"server",
					"x",
					{
						name: "Desk",
						url: `https://desk.example.com/${long}`,
						on: true,
						asks: "first",
						tools: [
							{ name: long, description: long, schema: { type: "object" } },
							{ name: "短", description: "", schema: { type: "object" } },
						],
					},
				],
			),
		);
		await open(page);
		await expect(side(page)).toHaveAttribute("data-look", "sheet");
		await gear(page).click();
		const pages: [heading: string, names: string[], rows: boolean][] = [
			["设置", [], true],
			["说明", ["说明"], false],
			["记忆", ["记忆"], true],
			["技能", ["技能"], true],
			["trip-plan", ["技能", "trip-plan"], true],
			["联网", ["联网"], true],
			["外部工具", ["外部工具"], true],
			["Desk", ["外部工具", "Desk"], true],
			["连接模型", ["加一个连接"], false],
			["生图的模型", ["生图的模型"], false],
		];
		for (const [heading, names, rows] of pages) {
			for (const name of names) await row(page, name).click();
			await expect(title(page, heading)).toBeVisible();
			// So much wider than there is room for.
			const over = await side(page).evaluate((panel) =>
				[
					document.documentElement,
					...panel.querySelectorAll(".ya-chat, .ya-page"),
				].map((el) => el.scrollWidth - el.clientWidth),
			);
			expect(Math.max(...over), `wider: ${heading}`).toBeLessThanOrEqual(0);
			const heights = await side(page)
				.locator(".ya-set-row:visible")
				.evaluateAll((all) => all.map((el) => (el as HTMLElement).offsetHeight));
			if (rows) expect(heights.length, heading).toBeGreaterThan(0);
			for (const height of heights)
				expect(height, `row: ${heading}`).toBeGreaterThanOrEqual(44);
			if (names.length) await gear(page).click();
			await expect(title(page, "设置")).toBeVisible();
		}
	});
});

test("it remembers and forgets when it is told to", async ({ page }) => {
	await open(page);
	/** What is said before it is done belongs to the same run. */
	const tell = async (words: string) => {
		await say(page, words);
		await expect(button(page, "停下").first()).toBeVisible();
		await expect(button(page, "停下")).toHaveCount(0);
	};
	await tell("记住：我喜欢短句");
	await expect(side(page)).toContainText("记住了");
	await tell("你记得我什么");
	await expect(side(page).getByRole("listitem")).toContainText(["我喜欢短句"]);
	await tell("忘掉 短句");
	await expect(side(page)).toContainText("忘掉了。");
	await tell("你记得我什么");
	await expect(side(page)).toContainText("还没有记住什么");
});
