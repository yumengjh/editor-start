import { MEMORY_KINDS } from "@yumg/yueditor/edit";
import {
	iconButton,
	make,
	makeIcon,
	pressable,
	setOff,
	setText,
} from "../editor";
import { icons } from "../icons";
import { accept, agree, holding, isSecret, type Known } from "../run/memory";
import { KEEPS, undo } from "../run/mind";
import {
	AFTERS,
	BEFORES,
	LENGTHS,
	LIMITS,
	PLACES,
	PREDICT_DEFAULTS,
	type PredictOptions,
	RANGES,
	STYLE_LIMIT,
	type Where,
} from "../run/predict";
import {
	GUIDE_LIMIT,
	MEMORY_LIMIT,
	SEARCHES,
	type Search,
	type Server,
	type Skill,
	type SkillFile,
	type Suggestion,
	type Tidied,
} from "../run/settings";
import type { Trouble } from "../run/skills";
import { drawLine, quiet } from "./connect";
import { drawTitle } from "./history";
import { drawSelect, showText } from "./menu";
import { drawTools } from "./tools";
import { drawUsagePage, monthOf } from "./usage";
import { type Page, type ViewContext, viewOf } from "./view";

type At = Exclude<Page["at"], "chat" | "history" | "connect">;
type Of<K extends At> = Extract<Page, { at: K }>;
export interface Drawn {
	/** What it shows was changed, perhaps on another page of the browser. */
	update?(): void;
	focus?(): void;
	destroy?(): void;
}

let last = 0;
const nextId = () => `ya-set-${++last}`;
const SURE_MS = 4000;
/** For a start. They need no key, and let web pages connect. */
const TRY = [
	{ name: "DeepWiki", url: "https://mcp.deepwiki.com/mcp" },
	{ name: "Context7", url: "https://mcp.context7.com/mcp" },
	{ name: "Microsoft Learn", url: "https://learn.microsoft.com/api/mcp" },
];
/** More than this, and models begin to mix them up. */
const MANY_TOOLS = 40;
const NEEDS_KEY = new Set<Search>(["exa", "bocha", "serper", "firecrawl"]);

/* ---------------------------------- parts ---------------------------------- */

/** Rows that belong together, with a word above them. */
export function drawGroup(label: string, ...rows: HTMLElement[]) {
	const box = make("div", "ya-set-rows", ...rows);
	const group = make("div", "ya-set");
	if (label) {
		const name = make("p", "ya-set-name", label);
		name.id = nextId();
		group.setAttribute("role", "group");
		group.setAttribute("aria-labelledby", name.id);
		group.append(name);
	}
	group.append(box);
	return group;
}

/** Leads to a page of its own, and says how it stands there. */
function drawRow(
	name: string,
	press: () => void,
	more = "",
	icon = icons.next,
) {
	const label = make("span", "ya-set-label", name);
	const value = make("span", "ya-set-value", more);
	const element = pressable(
		make("button", "ya-set-row", label, value, makeIcon(icon)),
		press,
	);
	return {
		element,
		say: (text: string) => setText(value, text),
	};
}

export function drawSwitch(
	name: string,
	on: boolean,
	change: (on: boolean) => void,
	note = "",
) {
	const field = make("input", "ya-switch");
	field.type = "checkbox";
	field.setAttribute("role", "switch");
	field.checked = on;
	field.addEventListener("change", () => change(field.checked));
	const words = make("span", "ya-set-words", make("span", "", name));
	if (note) words.append(make("span", "ya-set-note", note));
	const element = make("label", "ya-set-row ya-set-switch", words, field);
	return { element, field };
}

export const drawButton = (text: string, press: () => void, look = "") =>
	pressable(make("button", `ya-soft-button ${look}`.trim(), text), press);

/** What cannot be brought back takes a second press. */
export function drawSure(first: string, second: string, press: () => void) {
	let timer = 0;
	const button = pressable(
		make("button", "ya-text-button ya-remove", first),
		() => {
			if (timer) {
				window.clearTimeout(timer);
				timer = 0;
				setText(button, first);
				return press();
			}
			setText(button, second);
			timer = window.setTimeout(() => {
				timer = 0;
				setText(button, first);
			}, SURE_MS);
		},
	);
	return button;
}

function drawArea(label: string, value: string, place = "") {
	const field = make("textarea", "ya-input ya-area");
	field.value = value;
	field.placeholder = place;
	field.spellcheck = false;
	field.setAttribute("aria-label", label);
	return field;
}

/** Opens the system's own window for files. */
function pickFiles(
	accept: string,
	take: (files: File[]) => void,
	folder = false,
) {
	const field = make("input", "");
	field.type = "file";
	field.multiple = true;
	if (folder) field.webkitdirectory = true;
	else field.accept = accept;
	field.addEventListener("change", () => {
		const files = [...(field.files ?? [])];
		if (files.length) take(files);
	});
	field.click();
}

export function saveFile(name: string, data: BlobPart, type: string) {
	const url = URL.createObjectURL(new Blob([data], { type }));
	const link = make("a", "");
	link.href = url;
	link.download = name;
	link.click();
	setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

/** What came of something, read aloud as it appears. */
export function drawNotice() {
	const element = make("div", "ya-form-notice");
	element.setAttribute("role", "status");
	return {
		element,
		say(...lines: { text: string; bad?: boolean }[]) {
			element.replaceChildren(
				...lines.map(({ text, bad }) => {
					const line = make("p", "ya-note-line", text);
					line.toggleAttribute("data-bad", Boolean(bad));
					return line;
				}),
			);
		},
	};
}

/** New rows in place of the old ones: whoever is there with the keys stays there. */
export function putRows(rows: HTMLElement, ...next: HTMLElement[]) {
	const all = () => [
		...rows.querySelectorAll<HTMLElement>("button, input, textarea"),
	];
	const at = all().indexOf(document.activeElement as HTMLElement);
	rows.replaceChildren(...next);
	if (at < 0) return;
	const now = all();
	now[Math.min(at, now.length - 1)]?.focus({ preventScroll: true });
}

/** Draws again only what is different: or a press would hit another button. */
export function drawWhen<T>(value: () => T, draw: (value: T) => void) {
	let drawn = "";
	return () => {
		const now = value();
		const key = JSON.stringify(now);
		if (key === drawn) return;
		drawn = key;
		draw(now);
	};
}

/** Yes and no, for what somebody else wrote. */
const drawDecide = (
	{ t }: ViewContext,
	about: string,
	yes: () => void,
	no: () => void,
) =>
	make(
		"span",
		"ya-decide",
		iconButton(icons.check, `${t("agent.settings.accept")}: ${about}`, yes),
		iconButton(icons.close, `${t("agent.settings.refuse")}: ${about}`, no),
	);

/** What was suggested for the instructions, or as a skill, and waits. */
function drawSuggestions(
	context: ViewContext,
	what: Suggestion["what"],
	notice: ReturnType<typeof drawNotice>,
	/** What is being written on this page has to be kept first. */
	before: () => Promise<unknown> = async () => {},
) {
	const { t, talk } = context;
	const { settings } = talk;
	const s = (key: string, vars?: Record<string, string | number>) =>
		t(`agent.settings.${key}`, vars);
	const group = drawGroup(s("suggested"));
	const rows = group.lastElementChild as HTMLElement;
	const part = (look: string, text: string) =>
		make(look === "old" ? "del" : "ins", `ya-was-${look}`, text);
	const update = drawWhen(
		() => settings.suggestions().filter((each) => each.what === what),
		(all) => {
			group.hidden = !all.length;
			putRows(
				rows,
				...all.map((each) => {
					const words = make("div", "ya-set-words");
					if (each.what === "instructions") {
						if (each.old) words.append(part("old", each.old));
						if (each.new.trim()) words.append(part("new", each.new.trim()));
					} else {
						const old = settings.get("skill", each.name);
						words.append(make("span", "", each.name));
						if (old && old.description !== each.description)
							words.append(part("old", old.description));
						words.append(part("new", each.description));
						if (old && old.body !== each.instructions)
							words.append(part("old", old.body));
						words.append(part("new", each.instructions));
					}
					words.append(
						make(
							"span",
							"ya-set-note",
							each.by
								? `${s("from", { name: each.by.name })} · ${each.why}`
								: each.why,
						),
					);
					return make(
						"div",
						"ya-set-row ya-suggested",
						words,
						drawDecide(
							context,
							each.why,
							async () => {
								await before();
								const failure = await accept(settings, each);
								notice.say(
									...(failure
										? [
												{
													text: s(failure === "full" ? "full" : "changed"),
													bad: true,
												},
											]
										: []),
								);
							},
							() => void settings.set("suggestion", each.id, null),
						),
					);
				}),
			);
		},
	);
	const element = make("div", "ya-set-there ya-set-wide", group);
	return {
		element,
		update() {
			update();
			element.hidden = group.hidden;
		},
	};
}

/* ---------------------------------- pages ---------------------------------- */

const pages: {
	[K in At]: (root: HTMLElement, context: ViewContext, page: Of<K>) => Drawn;
} = {
	settings: drawHome,
	tools: drawTools,
	usage: drawUsagePage,
	guide: drawGuide,
	memory: drawMemory,
	skills: drawSkills,
	skill: drawSkill,
	web: drawWeb,
	servers: drawServers,
	server: drawServer,
	predict: drawPredict,
};
const PARENT: Partial<Record<At, Page>> = {
	skill: { at: "skills" },
	server: { at: "servers" },
};

export function drawSettings(
	element: HTMLElement,
	context: ViewContext,
	page: Of<At>,
) {
	const { t, talk } = context;
	const view = viewOf(talk);
	const isHome = page.at === "settings";
	const title =
		page.at === "settings"
			? t("agent.settings.title")
			: page.at === "skill"
				? titleOfSkill(context, page.name)
				: page.at === "server"
					? (talk.settings.get("server", page.id ?? "")?.name ??
						t("agent.settings.servers.addTitle"))
					: page.at === "usage"
						? t("agent.usage.title")
						: t(`agent.settings.${page.at}.title`);
	const root = make(
		"section",
		"ya-page ya-page-set",
		drawTitle(context, title, () =>
			view.go(
				isHome
					? { at: "chat" }
					: ((page.at === "usage" ? page.from : PARENT[page.at]) ?? {
							at: "settings",
						}),
			),
		),
	);
	element.append(root);
	const draw = pages[page.at] as (
		root: HTMLElement,
		context: ViewContext,
		page: Page,
	) => Drawn;
	const drawn = draw(root, context, page);
	const stop = talk.settings.subscribe(() => drawn.update?.());
	return {
		update(run?: string) {
			if (run === undefined) drawn.update?.();
		},
		focus() {
			if (drawn.focus) drawn.focus();
			else root.querySelector("button")?.focus({ preventScroll: true });
		},
		destroy() {
			stop();
			drawn.destroy?.();
			root.remove();
		},
	};
}

function drawHome(root: HTMLElement, context: ViewContext): Drawn {
	const { t, talk } = context;
	const view = viewOf(talk);
	const { settings } = talk;
	const s = (key: string, vars?: Record<string, string | number>) =>
		t(`agent.settings.${key}`, vars);
	const home: Page = { at: "settings" };
	const models = drawGroup(s("models"));
	const rows = models.lastElementChild as HTMLElement;
	const paint = drawRow(s("paint"), () => {
		const edit = talk.painter() ?? undefined;
		view.go({ at: "connect", use: "pictures", edit, from: home });
	});
	const to = (
		at: "guide" | "memory" | "skills" | "web" | "servers" | "tools" | "predict",
	) =>
		drawRow(s(at === "servers" ? "servers.short" : `${at}.title`), () =>
			view.go({ at }),
		);
	const usage = drawRow(t("agent.usage.title"), () => view.go({ at: "usage" }));
	const guide = to("guide");
	const memory = to("memory");
	const skills = to("skills");
	const web = to("web");
	const servers = to("servers");
	const tools = to("tools");
	const predict = to("predict");
	const follows = drawSwitch(
		s("follows"),
		settings.options().follows,
		(on) => void settings.setOptions({ follows: on }),
		s("followsNote"),
	);
	root.append(
		models,
		drawGroup(s("pictures"), paint.element),
		drawGroup("", usage.element),
		drawGroup(s("writing"), predict.element),
		drawGroup(s("reading"), follows.element),
		drawGroup(s("knows"), guide.element, memory.element),
		drawGroup(s("does"), skills.element, web.element, servers.element),
		drawGroup(s("makers"), tools.element),
		make(
			"p",
			"ya-soft ya-set-end",
			s(settings.isLocal ? "here" : "everywhere"),
		),
	);
	const drawModels = drawWhen(
		() =>
			talk.connections().map(({ id, model, name }) => ({ id, model, name })),
		(all) => {
			const add = drawRow(
				t("agent.chat.addModel"),
				() => view.go({ at: "connect", from: home }),
				"",
				icons.more,
			);
			putRows(
				rows,
				...all.map(
					({ id, model, name }) =>
						drawRow(
							model || name,
							() => {
								const edit = talk.connections().find((one) => one.id === id);
								view.go({ at: "connect", edit, from: home });
							},
							model ? name : "",
						).element,
				),
				add.element,
			);
		},
	);
	const update = () => {
		drawModels();
		const { remembers, search } = settings.options();
		follows.field.checked = settings.options().follows;
		const count = (many: number) =>
			many ? s("count", { count: many }) : s("none");
		paint.say(talk.painter()?.model ?? s("none"));
		usage.say(monthOf(context) || s("none"));
		const { length } = settings.guide().trim();
		const asked = settings.suggestions();
		const waits = (many: number, other: string) =>
			many ? s("waits", { count: many }) : other;
		const of = (what: Suggestion["what"]) =>
			asked.filter((each) => each.what === what).length;
		guide.say(
			waits(
				of("instructions"),
				length ? s("letters", { count: length }) : s("none"),
			),
		);
		const all = settings.memories();
		memory.say(
			remembers
				? waits(all.filter(({ waits }) => waits).length, count(all.length))
				: s("off"),
		);
		skills.say(waits(of("skill"), count(talk.skills().length)));
		predict.say(s(talk.predict.options().on ? "on" : "off"));
		web.say(s(`web.how.${search}`));
		servers.say(count(settings.servers().filter(({ on }) => on).length));
		const { length: told } = settings.feedback();
		tools.say(
			settings.options().feedback
				? told
					? s("tools.told", { count: told })
					: ""
				: s("off"),
		);
	};
	update();
	return { update };
}

function drawGuide(root: HTMLElement, context: ViewContext): Drawn {
	const { t, talk } = context;
	const { settings } = talk;
	const s = (key: string, vars?: Record<string, string | number>) =>
		t(`agent.settings.${key}`, vars);
	const field = drawArea(s("guide.title"), settings.guide(), s("guide.place"));
	field.classList.add("ya-area-tall");
	field.maxLength = GUIDE_LIMIT;
	const notice = drawNotice();
	/** As it was when the field was last like it. */
	let known = settings.guide();
	let timer = 0;
	const save = async () => {
		window.clearTimeout(timer);
		timer = 0;
		if (field.value === settings.guide()) return true;
		known = field.value;
		const kept = await settings.set("guide", "agents", field.value || null);
		if (kept) notice.say({ text: s("saved") });
		else notice.say({ text: s("full"), bad: true });
		return kept;
	};
	field.addEventListener("input", () => {
		notice.say();
		window.clearTimeout(timer);
		timer = window.setTimeout(() => void save(), 600);
	});
	field.addEventListener("blur", () => void save());
	const leave = () => {
		if (timer) void save();
	};
	window.addEventListener("pagehide", leave);
	const load = drawButton(s("guide.load"), () =>
		pickFiles(".md,.txt,text/markdown,text/plain", async ([file]) => {
			const text = (await file.text()).replace(/^\uFEFF/, "").trim();
			const long = text.length > GUIDE_LIMIT;
			// What is there stays: it can be taken out by hand.
			const before = field.value.trim();
			field.value = `${before}${before && text ? "\n\n" : ""}${text}`.slice(
				0,
				GUIDE_LIMIT,
			);
			if ((await save()) && long)
				notice.say({
					text: s("guide.long", { count: GUIDE_LIMIT }),
					bad: true,
				});
		}),
	);
	const give = drawButton(s("guide.export"), () =>
		saveFile("AGENTS.md", field.value, "text/markdown"),
	);
	root.append(
		make("p", "ya-soft", s("guide.text")),
		field,
		notice.element,
		make("div", "ya-buttons", load, give),
	);
	const asked = drawSuggestions(context, "instructions", notice, save);
	root.insertBefore(asked.element, field);
	asked.update();
	return {
		focus: () => field.focus({ preventScroll: true }),
		update() {
			asked.update();
			// What one is writing is not taken away.
			if (timer || field.value !== known) return;
			known = settings.guide();
			if (field.value !== known) field.value = known;
		},
		destroy() {
			window.removeEventListener("pagehide", leave);
			leave();
		},
	};
}

/** Which model does something beside the conversation: one of those, or another. */
function drawModelChoice(
	{ t, talk }: ViewContext,
	options: {
		label: string;
		use: "memory" | "predict";
		from: Page;
		value(): string | undefined;
		change(id: string | undefined): void;
	},
) {
	const { label, use, from } = options;
	const view = viewOf(talk);
	const s = (key: string, vars?: Record<string, string | number>) =>
		t(`agent.settings.memory.${key}`, vars);
	const MORE = "more";
	const element = make("div", "ya-line ya-set-wide");
	let select: ReturnType<typeof drawSelect> | null = null;
	const update = drawWhen(
		() => ({
			own: options.value() ?? "",
			now: talk.connection()?.model ?? "",
			all: talk
				.minds()
				.map(({ id, model, name, use }) => ({ id, model, name, use })),
		}),
		({ own, now, all }) => {
			const next = drawSelect({
				label,
				options: [
					{
						value: "",
						label: now ? s("sameNow", { model: now }) : s("same"),
					},
					...all.map(({ id, model, name }) => ({
						value: id,
						label: model && name ? `${model} · ${name}` : model || name,
					})),
					{ value: MORE, label: s("modelMore") },
				],
				value: all.some(({ id }) => id === own) ? own : "",
				onChange() {
					const { value } = next;
					if (value === MORE) return view.go({ at: "connect", use, from });
					options.change(value || undefined);
				},
			});
			select?.destroy();
			select = next;
			const mine = talk
				.minds()
				.find((each) => each.id === own && each.use === use);
			element.replaceChildren(
				drawLine(label, next.field, nextId()),
				next.element,
				...(mine
					? [
							drawButton(s("modelEdit"), () =>
								view.go({ at: "connect", edit: mine, from }),
							),
						]
					: []),
			);
		},
	);
	return { element, update, destroy: () => select?.destroy() };
}

/** A number to be slid to, with what it means beside its name. */
function drawSlider(
	name: string,
	range: { least: number; most: number; step: number },
	say: (value: number) => string,
	change: (value: number) => void,
) {
	const field = make("input", "ya-slider");
	field.type = "range";
	field.min = String(range.least);
	field.max = String(range.most);
	field.step = String(range.step);
	const shown = make("output", "ya-slider-value");
	const tell = () => {
		const text = say(Number(field.value));
		setText(shown, text);
		field.setAttribute("aria-valuetext", text);
		const part =
			(Number(field.value) - range.least) / (range.most - range.least);
		field.style.setProperty("--ya-part", `${part * 100}%`);
	};
	field.addEventListener("input", tell);
	// Once it is let go: not at every step on the way.
	field.addEventListener("change", () => change(Number(field.value)));
	const label = drawLine(name, field, nextId());
	return {
		element: make(
			"div",
			"ya-set-row ya-set-slide",
			make("div", "ya-slider-head", label, shown),
			field,
		),
		set(value: number) {
			if (document.activeElement === field && field.matches(":active")) return;
			field.value = String(value);
			tell();
		},
	};
}

/** Words offered while one writes. */
function drawPredict(root: HTMLElement, context: ViewContext): Drawn {
	const { t, talk } = context;
	const { predict, doc } = talk;
	const s = (key: string, vars?: Record<string, string | number>) =>
		t(`agent.settings.predict.${key}`, vars);
	const is = predict.options;
	const on = drawSwitch(s("on"), is().on, (on) => predict.set({ on }), " ");
	const sent = on.element.querySelector(".ya-set-note") as HTMLElement;
	const here = drawSwitch(s("here"), true, (on) => {
		const rest = is().not.filter((each) => each !== doc);
		predict.set({ not: on ? rest : [...rest, doc] });
	});
	const model = drawModelChoice(context, {
		label: s("model"),
		use: "predict",
		from: { at: "predict" },
		value: () => is().model,
		change: (model) => predict.set({ model }),
	});
	type Names<T> = {
		[K in keyof PredictOptions]-?: PredictOptions[K] extends T ? K : never;
	}[keyof PredictOptions];
	const drawChoice = <T extends string | number>(
		name: "limit" | "before" | "after" | "length",
		all: readonly T[],
		say: (value: T) => string,
	) => {
		const select = drawSelect({
			label: s(name),
			options: all.map((value) => ({
				value: String(value),
				label: say(value),
			})),
			value: String(is()[name]),
			onChange: () =>
				predict.set({
					[name]: all.find((value) => String(value) === select.value),
				}),
		});
		const element = make(
			"div",
			"ya-line ya-set-wide",
			drawLine(s(name), select.field, nextId()),
			select.element,
		);
		return { select, element };
	};
	const slider = (name: keyof typeof RANGES, say: (value: number) => string) =>
		drawSlider(s(name), RANGES[name], say, (value) =>
			predict.set({ [name]: value }),
		);
	const toggle = (name: Exclude<Names<boolean>, "on">, note = "") =>
		drawSwitch(s(name), is()[name], (on) => predict.set({ [name]: on }), note);
	const pause = slider("pause", (value) =>
		s("seconds", { count: value / 1000 }),
	);
	const from = slider("from", (value) =>
		value ? s("letters", { count: value }) : s("atOnce"),
	);
	const waits = slider("waits", (value) => s("seconds", { count: value }));
	const length = drawChoice(
		"length",
		Object.keys(LENGTHS) as (keyof typeof LENGTHS)[],
		(value) => s(`lengths.${value}`),
	);
	const before = drawChoice("before", BEFORES, (value) =>
		s("letters", { count: value }),
	);
	const after = drawChoice("after", AFTERS, (value) =>
		value ? s("letters", { count: value }) : s("nothing"),
	);
	const limit = drawChoice("limit", LIMITS, (value) =>
		value ? s("times", { count: value }) : s("endless"),
	);
	const places = (Object.keys(PLACES) as Where[]).map((place) => ({
		place,
		...drawSwitch(s(`places.${place}`), is().where.includes(place), (on) => {
			const rest = is().where.filter((each) => each !== place);
			predict.set({ where: on ? [...rest, place] : rest });
		}),
	}));
	const arrow = toggle("arrow");
	const goesOn = toggle("goesOn", s("goesOnNote"));
	const slows = toggle("slows", s("slowsNote"));
	const style = drawArea(s("style"), is().style, s("stylePlace"));
	style.maxLength = STYLE_LIMIT;
	style.rows = 3;
	let timer = 0;
	const keepStyle = () => {
		window.clearTimeout(timer);
		timer = 0;
		if (style.value !== is().style) predict.set({ style: style.value });
	};
	style.addEventListener("input", () => {
		window.clearTimeout(timer);
		timer = window.setTimeout(keepStyle, 600);
	});
	style.addEventListener("blur", keepStyle);
	const state = make("p", "ya-note-line");
	state.setAttribute("role", "status");
	const went = make("p", "ya-note-line");
	const retry = make(
		"div",
		"ya-buttons",
		drawButton(s("again"), () => predict.set({})),
	);
	const usual = drawSure(s("usual"), s("usualSure"), () => {
		const { on, not, model } = is();
		predict.set({ ...PREDICT_DEFAULTS, on, not, model });
		style.value = "";
	});
	const when = drawGroup(
		s("when"),
		pause.element,
		from.element,
		...places.map(({ element }) => element),
		slows.element,
	);
	root.append(
		make("p", "ya-soft", s("text")),
		drawGroup("", on.element, here.element),
		make(
			"div",
			"ya-set-there ya-set-wide",
			model.element,
			make("p", "ya-note-line", s("modelNote")),
			state,
			went,
			retry,
		),
		when,
		drawGroup(s("take"), arrow.element, goesOn.element),
		make(
			"div",
			"ya-set-there ya-set-wide",
			make("p", "ya-set-name", s("what")),
			length.element,
			before.element,
			after.element,
			make(
				"div",
				"ya-line ya-set-wide",
				drawLine(s("style"), style, nextId()),
				style,
			),
		),
		drawGroup(s("cost"), waits.element),
		make("div", "ya-set-there ya-set-wide", limit.element),
		make("div", "ya-buttons ya-set-wide", usual),
		make("p", "ya-soft ya-set-end", s("device")),
	);
	const update = () => {
		const options = is();
		on.field.checked = options.on;
		setText(sent, s("onNote", { count: options.before + options.after }));
		// Which document it is has to be known, to leave it out.
		here.element.hidden = !options.on || !doc;
		here.field.checked = !options.not.includes(doc);
		// With the button alone there are no pauses to wait for.
		when.hidden = !options.on;
		goesOn.element.hidden = !options.on;
		model.update();
		pause.set(options.pause);
		from.set(options.from);
		waits.set(options.waits);
		length.select.value = options.length;
		before.select.value = String(options.before);
		after.select.value = String(options.after);
		limit.select.value = String(options.limit);
		for (const { place, field } of places)
			field.checked = options.where.includes(place);
		arrow.field.checked = options.arrow;
		goesOn.field.checked = options.goesOn;
		slows.field.checked = options.slows;
		if (!timer && document.activeElement !== style) style.value = options.style;
		const now = predict.connection() ? predict.state() : "none";
		retry.hidden = now !== "failing";
		state.toggleAttribute("data-bad", now !== "ready");
		setText(state, s(`state.${now}`, { count: predict.today() }));
		const last = predict.last();
		went.hidden = !last;
		if (last)
			setText(
				went,
				s("last", {
					seconds: (last.took / 1000).toFixed(1),
					count: last.letters,
				}),
			);
	};
	update();
	return {
		update,
		destroy() {
			if (timer) keepStyle();
			model.destroy();
			for (const { select } of [length, before, after, limit]) select.destroy();
		},
	};
}

function drawMemory(root: HTMLElement, context: ViewContext): Drawn {
	const { t, locale, talk } = context;
	const { settings, mind } = talk;
	const s = (key: string, vars?: Record<string, string | number>) =>
		t(`agent.settings.memory.${key}`, vars);
	const day = (at: number) =>
		new Date(at).toLocaleDateString(locale, { month: "short", day: "numeric" });
	const notice = drawNotice();
	const tell = (kept: boolean) =>
		notice.say(
			...(kept ? [] : [{ text: t("agent.settings.full"), bad: true }]),
		);
	const drawOption = (name: "remembers" | "learns" | "tidies", note = "") =>
		drawSwitch(
			s(name),
			settings.options()[name],
			async (on) => tell(await settings.setOptions({ [name]: on })),
			note,
		);

	/* ------------------------------- one of them ------------------------------ */

	/** Which of them are open: it stays so when they are drawn again. */
	const open = new Set<string>();
	const facts = ({ words, by, since, until, doc, times }: Known) => {
		const from = !by
			? s("byIt", { day: day(since) })
			: by === "me"
				? s("byMe", { day: day(since) })
				: s("byOther", { name: by.name, day: day(since) });
		return [
			from,
			...(words ? [s("words", { words })] : []),
			...(until ? [s("until", { day: day(Date.parse(until)) })] : []),
			...(doc ? [s(doc === talk.doc ? "here" : "elsewhere")] : []),
			...(times ? [s("times", { count: times })] : []),
		];
	};
	const drawOne = (each: Known) => {
		const { id, text, waits } = each;
		const { id: _, ...memory } = each;
		const more = make(
			"div",
			"ya-memory-more",
			...facts(each).map((fact) => make("p", "ya-set-note", fact)),
		);
		const words = pressable(make("button", "ya-memory-text", text), () => {
			if (open.has(id)) open.delete(id);
			else open.add(id);
			draw();
		});
		const draw = () => {
			more.hidden = !open.has(id);
			words.setAttribute("aria-expanded", String(open.has(id)));
		};
		const edit = drawButton(s("edit"), () => {
			const field = drawArea(s("edit"), text);
			field.maxLength = MEMORY_LIMIT;
			let isDone = false;
			const done = async (save: boolean, stay: boolean) => {
				// To take the field away also takes the focus from it.
				if (isDone) return;
				isDone = true;
				const next = field.value.trim();
				field.replaceWith(words);
				if (stay) words.focus({ preventScroll: true });
				if (!save || !next || next === text) return;
				// It is theirs now: what they said before is not where it is from.
				const { words: __, ...rest } = memory;
				tell(
					await settings.set("memory", id, {
						...rest,
						text: next,
						since: Date.now(),
						by: "me",
					}),
				);
			};
			field.addEventListener("blur", () => void done(true, false));
			field.addEventListener("keydown", (event) => {
				if (event.isComposing) return;
				if (event.key !== "Enter" && event.key !== "Escape") return;
				event.preventDefault();
				event.stopPropagation();
				void done(event.key === "Enter", true);
			});
			words.replaceWith(field);
			field.focus({ preventScroll: true });
		});
		if (!waits) more.append(edit);
		if (waits)
			words.append(
				make(
					"span",
					"ya-set-note",
					facts(each).slice(0, 1)[0] +
						(memory.replaces && settings.get("memory", memory.replaces)
							? ` · ${s("replaces", { text: settings.get("memory", memory.replaces)?.text ?? "" })}`
							: ""),
				),
			);
		draw();
		return make(
			"div",
			"ya-set-row ya-memory",
			make("div", "ya-memory-main", words, more),
			waits
				? drawDecide(
						context,
						text,
						async () => tell(await agree(settings, id)),
						() => void settings.set("memory", id, null),
					)
				: iconButton(
						icons.close,
						`${t("agent.settings.remove")}: ${text}`,
						() => void settings.set("memory", id, null),
					),
		);
	};

	/* ---------------------------------- add ---------------------------------- */

	const add = make("input", "ya-input");
	add.type = "text";
	add.maxLength = MEMORY_LIMIT;
	add.placeholder = s("add");
	add.setAttribute("aria-label", s("add"));
	const put = iconButton(icons.more, s("add"), () => void keep());
	put.classList.add("ya-peek");
	const keep = async () => {
		const text = add.value.trim();
		if (!text) return;
		if (isSecret(text)) return notice.say({ text: s("secret"), bad: true });
		const kept = await settings.set(
			"memory",
			crypto.randomUUID?.() ?? `m${Date.now()}`,
			{ text, since: Date.now(), by: "me" },
		);
		tell(kept);
		if (kept) add.value = "";
		add.focus({ preventScroll: true });
	};
	add.addEventListener("keydown", (event) => {
		if (event.key !== "Enter" || event.isComposing) return;
		event.preventDefault();
		void keep();
	});

	/* --------------------------------- lists --------------------------------- */

	const lists = make("div", "ya-set-there ya-set-wide");
	const none = make("p", "ya-soft ya-none", s("none"));
	const clear = drawSure(s("clear"), s("clearSure"), () => {
		for (const { id } of settings.memories())
			void settings.set("memory", id, null);
		void settings.set("summary", "memory", null);
	});
	const summary = drawArea(s("summary"), "");
	summary.maxLength = 1500;
	summary.addEventListener("blur", async () => {
		const next = summary.value.trim();
		if (next !== (settings.get("summary", "memory") ?? ""))
			tell(await settings.set("summary", "memory", next || null));
	});
	const sum = make(
		"div",
		"ya-line ya-set-wide",
		drawLine(s("summary"), summary, nextId()),
		summary,
		make("p", "ya-note-line", s("summaryNote")),
	);
	const drawMemories = drawWhen(
		() => settings.memories(),
		(all) => {
			none.hidden = all.length > 0;
			clear.hidden = !all.length;
			const now = new Date().toISOString().slice(0, 10);
			const waits = all.filter((each) => each.waits);
			const over = all.filter(
				(each) => !each.waits && each.until && each.until < now,
			);
			const left = all.filter(
				(each) => !waits.includes(each) && !over.includes(each),
			);
			const group = (name: string, some: Known[]) =>
				some.length
					? [
							drawGroup(
								s(`kind.${name}`),
								// The last thing one said is what one looks for.
								...[...some].reverse().map(drawOne),
							),
						]
					: [];
			putRows(
				lists,
				...group("waits", waits),
				...["mine", ...MEMORY_KINDS].flatMap((name) =>
					group(
						name,
						left.filter(
							({ kind, by }) =>
								(kind ?? (by === "me" ? "mine" : "user")) === name,
						),
					),
				),
				...group("over", over),
			);
		},
	);

	/* -------------------------------- by itself ------------------------------- */

	const remembers = drawOption("remembers");
	const learns = drawOption("learns", s("learnsNote"));
	const tidies = drawOption("tidies", s("tidiesNote"));
	const model = drawModelChoice(context, {
		label: s("model"),
		use: "memory",
		from: { at: "memory" },
		value: () => settings.options().mind,
		change: async (id) => tell(await settings.setOptions({ mind: id })),
	});
	const now = drawButton(s("tidyNow"), () => {
		notice.say();
		void mind.tidy();
	});
	const state = make("p", "ya-note-line");
	state.setAttribute("role", "status");
	const itself = drawGroup(s("itself"), learns.element, tidies.element);

	/* --------------------------------- record --------------------------------- */

	const record = drawGroup(s("record"));
	const rows = record.lastElementChild as HTMLElement;
	const cost = make("p", "ya-note-line");
	const drawRecord = drawWhen(
		() => settings.tidied().filter(({ at }) => Date.now() - at < KEEPS),
		(all) => {
			const tokens = all.reduce(
				(sum, { read, wrote }) => sum + read + wrote,
				0,
			);
			showText(cost, tokens ? s("cost", { count: thousands(tokens) }) : "");
			const some = all.filter(({ changes }) => changes.length);
			record.hidden = !some.length;
			putRows(rows, ...some.slice(0, 20).map(drawDone));
		},
	);
	const thousands = (count: number) => count.toLocaleString(locale);
	const drawDone = (each: Tidied & { id: string }) => {
		const { id, at, what, changes, read, wrote, undone } = each;
		const count = (is: (change: Tidied["changes"][number]) => boolean) =>
			changes.filter(is).length;
		const added = count(({ before }) => !before);
		const gone = count(({ after }) => !after);
		const other = changes.length - added - gone;
		const words = pressable(
			make(
				"button",
				"ya-memory-text",
				`${s(`did.${what}`)} · ${[
					added && s("did.added", { count: added }),
					other && s("did.changed", { count: other }),
					gone && s("did.gone", { count: gone }),
				]
					.filter(Boolean)
					.join(" · ")}`,
				make(
					"span",
					"ya-set-note",
					[
						day(at),
						s("tokens", { count: thousands(read + wrote) }),
						...(undone ? [s("undone")] : []),
					].join(" · "),
				),
			),
			() => {
				more.hidden = !more.hidden;
				if (more.hidden) open.delete(id);
				else open.add(id);
				words.setAttribute("aria-expanded", String(!more.hidden));
			},
		);
		const more = make(
			"div",
			"ya-memory-more",
			...changes.flatMap(({ before, after }) => [
				...(before && before.text !== after?.text
					? [make("del", "ya-was-old", before.text)]
					: []),
				...(after ? [make("ins", "ya-was-new", after.text)] : []),
			]),
		);
		more.hidden = !open.has(id);
		words.setAttribute("aria-expanded", String(!more.hidden));
		if (!undone)
			more.append(
				drawButton(s("undo"), async () => tell(await undo(settings, id))),
			);
		return make(
			"div",
			"ya-set-row ya-memory",
			make("div", "ya-memory-main", words, more),
		);
	};

	root.append(
		make("p", "ya-soft", s("text")),
		drawGroup("", remembers.element),
		make("div", "ya-with ya-set-add", add, put),
		notice.element,
		sum,
		lists,
		none,
		itself,
		model.element,
		make("div", "ya-buttons", now),
		state,
		record,
		cost,
		clear,
	);
	const update = () => {
		const options = settings.options();
		remembers.field.checked = options.remembers;
		learns.field.checked = options.learns;
		tidies.field.checked = options.tidies;
		for (const each of [itself, model.element, now, state])
			each.hidden = !options.remembers;
		const { busy, failure } = mind.state();
		setText(now, s(busy === "tidied" ? "tidying" : "tidyNow"));
		setOff(
			now,
			Boolean(busy) ||
				!mind.connection() ||
				holding(settings.memories(), { today: "", doc: talk.doc }).length < 2,
		);
		showText(
			state,
			failure
				? t(`agent.chat.fail.${failure}`, {
						service: mind.connection()?.name ?? "",
						model: mind.connection()?.model ?? "",
					})
				: "",
		);
		const said = settings.get("summary", "memory") ?? "";
		sum.hidden = !said && document.activeElement !== summary;
		if (document.activeElement !== summary) summary.value = said;
		drawMemories();
		model.update();
		drawRecord();
	};
	update();
	return { update, destroy: model.destroy };
}

const troubleOf = (
	{ t }: ViewContext,
	{ key, from, vars }: Trouble,
): { text: string; bad: true } => ({
	text: t(`agent.settings.skills.wrong.${key}`, { from, ...vars }),
	bad: true,
});

function drawSkills(root: HTMLElement, context: ViewContext): Drawn {
	const { t, talk } = context;
	const view = viewOf(talk);
	const { settings } = talk;
	const s = (key: string, vars?: Record<string, string | number>) =>
		t(`agent.settings.skills.${key}`, vars);
	const notice = drawNotice();
	const take = async (files: File[]) => {
		const { readPackages } = await import("../run/skills");
		const { found, troubles } = await readPackages(files);
		const lines: { text: string; bad?: boolean }[] = [];
		for (const { skill, left } of found) {
			const { name } = skill;
			const old = settings.get("skill", name);
			// Whether it may use it by itself was for the user to say.
			const next = old ? { ...skill, auto: old.auto } : skill;
			const kept = await settings.set("skill", name, next);
			if (!kept) {
				lines.push({ text: t("agent.settings.full"), bad: true });
				break;
			}
			lines.push({ text: s(old ? "updated" : "added", { name }) });
			if (left.length)
				lines.push({ text: s("left", { names: left.join("、") }) });
		}
		notice.say(...lines, ...troubles.map((each) => troubleOf(context, each)));
	};
	const buttons = make(
		"div",
		"ya-buttons",
		drawButton(s("load"), () =>
			pickFiles(".zip,.skill,.md", (files) => void take(files)),
		),
	);
	// Phones have no folders to choose.
	if (
		"webkitdirectory" in HTMLInputElement.prototype &&
		!matchMedia("(pointer: coarse)").matches
	)
		buttons.append(
			drawButton(s("folder"), () =>
				pickFiles("", (files) => void take(files), true),
			),
		);
	buttons.append(drawButton(s("write"), () => view.go({ at: "skill" })));
	const group = drawGroup("");
	const rows = group.lastElementChild as HTMLElement;
	const none = make("p", "ya-soft ya-none", s("none"));
	const others = drawGroup(s("brought"));
	const asked = drawSuggestions(context, "skill", notice);
	const drop = make("p", "ya-drop", s("drop"));
	drop.hidden = true;
	root.append(
		make("p", "ya-soft", s("text")),
		buttons,
		notice.element,
		asked.element,
		group,
		none,
		others,
		drop,
	);
	const has = (event: DragEvent) =>
		event.dataTransfer?.types.includes("Files") ?? false;
	root.addEventListener("dragover", (event) => {
		if (!has(event)) return;
		event.preventDefault();
		event.stopPropagation();
		drop.hidden = false;
	});
	root.addEventListener("dragleave", (event) => {
		if (!root.contains(event.relatedTarget as Node | null)) drop.hidden = true;
	});
	root.addEventListener("drop", (event) => {
		if (!has(event)) return;
		event.preventDefault();
		event.stopPropagation();
		drop.hidden = true;
		const files = [...(event.dataTransfer?.files ?? [])];
		if (files.length) void take(files);
	});
	const update = drawWhen(
		() =>
			talk.skills().map(({ name, description, auto, brought }) => ({
				name,
				title: brought ? t(brought.title) : name,
				description: brought ? t(brought.hint) : description,
				auto,
				isOwn: !brought,
			})),
		(all) => {
			const own = all.filter(({ isOwn }) => isOwn);
			none.hidden = own.length > 0;
			group.hidden = !own.length;
			others.hidden = own.length === all.length;
			const draw = (some: typeof all) =>
				some.map(({ name, title, description, auto }) =>
					pressable(
						make(
							"button",
							"ya-set-row",
							make(
								"span",
								"ya-set-words",
								make("span", "", title),
								make(
									"span",
									"ya-set-note ya-set-two",
									auto
										? description
										: `${s("manual", { name })} · ${description}`,
								),
							),
							makeIcon(icons.next),
						),
						() => view.go({ at: "skill", name }),
					),
				);
			putRows(rows, ...draw(own));
			putRows(
				others.lastElementChild as HTMLElement,
				...draw(all.filter(({ isOwn }) => !isOwn)),
			);
		},
	);
	const updateAll = () => {
		asked.update();
		update();
	};
	updateAll();
	return { update: updateAll };
}

function titleOfSkill({ t, talk }: ViewContext, name?: string) {
	if (name === undefined) return t("agent.settings.skills.write");
	const brought = talk.skills().find((it) => it.name === name)?.brought;
	return brought ? t(brought.title) : name;
}

function drawSkill(
	root: HTMLElement,
	context: ViewContext,
	{ name }: Of<"skill">,
): Drawn {
	const { t, talk } = context;
	const view = viewOf(talk);
	const { settings } = talk;
	const s = (key: string, vars?: Record<string, string | number>) =>
		t(`agent.settings.skills.${key}`, vars);
	const back = () => view.go({ at: "skills" });
	const own = name === undefined ? null : settings.get("skill", name);
	// One that came with a tool: what is changed of it is the user's own.
	const offered = own ? null : talk.skills().find((it) => it.name === name);
	const old =
		own ?? (offered && { ...offered, body: "", files: [] as SkillFile[] });
	const field = drawArea(s("source"), old ? "" : s("sample"));
	field.classList.add("ya-area-tall", "ya-area-code");
	const notice = drawNotice();
	let source = old ? "" : field.value;
	const tools = import("../run/skills");
	const whole = own ? Promise.resolve(own) : offered?.load();
	void whole
		?.then(async (skill) => {
			source = (await tools).writeSkill(skill);
			if (!field.value) field.value = source;
		})
		.catch(() => notice.say({ text: s("notThere"), bad: true }));
	const save = drawButton(t("agent.settings.save"), async () => {
		const { readSkill } = await tools;
		const files = (await whole)?.files ?? [];
		const read = readSkill(field.value, files);
		if ("key" in read) return notice.say(troubleOf(context, read));
		const skill: Skill = { ...read };
		if (old) {
			// The switch counts, where the text does not say something new of it.
			const before = readSkill(source, files);
			const now = settings.get("skill", old.name);
			if (now && !("key" in before) && before.auto === read.auto)
				skill.auto = now.auto;
		}
		if (skill.name !== old?.name && settings.get("skill", skill.name))
			return notice.say({ text: s("taken", { name: skill.name }), bad: true });
		if (!(await settings.set("skill", skill.name, skill)))
			return notice.say({ text: t("agent.settings.full"), bad: true });
		if (own && own.name !== skill.name)
			await settings.set("skill", own.name, null);
		back();
	});
	const buttons = make("div", "ya-buttons", save);
	if (old) {
		root.append(
			make(
				"p",
				"ya-soft",
				offered?.brought ? t(offered.brought.hint) : old.description,
			),
		);
		for (const [key, text] of [
			["needs", own?.compatibility],
			["license", own?.license],
		])
			if (text) root.append(make("p", "ya-soft", s(key as string, { text })));
		const auto = drawSwitch(
			s("auto"),
			old.auto,
			async (on) => {
				if (!own) {
					const { off = [] } = settings.options();
					const rest = off.filter((each) => each !== old.name);
					await settings.setOptions({ off: on ? rest : [...rest, old.name] });
					return;
				}
				const now = settings.get("skill", old.name);
				if (now) await settings.set("skill", old.name, { ...now, auto: on });
				const { writeSkill } = await tools;
				const next = settings.get("skill", old.name);
				// What was not touched by hand says so as well.
				if (next && field.value === source) {
					source = writeSkill(next);
					field.value = source;
				}
			},
			s("always", { name: old.name }),
		);
		root.append(drawGroup("", auto.element));
		if (old.files.length)
			root.append(
				drawGroup(
					s("files"),
					...old.files.map(({ path }) => make("p", "ya-set-row", path)),
				),
				...(old.files.some(({ path }) => /^scripts\//.test(path))
					? [make("p", "ya-soft ya-set-end", s("scripts"))]
					: []),
			);
		buttons.append(
			drawButton(s("export"), async () => {
				const { packSkill } = await tools;
				const now = settings.get("skill", old.name) ?? (await whole);
				if (!now) return;
				saveFile(
					`${old.name}.zip`,
					packSkill(now) as Uint8Array<ArrayBuffer>,
					"application/zip",
				);
			}),
		);
	}
	const label = make("p", "ya-set-name ya-set-source", s("source"));
	root.append(label, field, notice.element, buttons);
	if (offered) root.append(make("p", "ya-soft ya-set-end", s("change")));
	if (own)
		root.append(
			drawSure(
				t("agent.settings.remove"),
				t("agent.settings.removeSure"),
				() => {
					void settings.set("skill", own.name, null);
					back();
				},
			),
		);
	return {
		focus: () =>
			old
				? root.querySelector("button")?.focus({ preventScroll: true })
				: field.focus({ preventScroll: true }),
	};
}

function drawKey(
	label: string,
	value: string,
	id: string,
	place = "",
): { element: HTMLElement; field: HTMLInputElement } {
	const field = make("input", "ya-input");
	field.type = "password";
	quiet(field);
	field.value = value;
	field.placeholder = place;
	return {
		element: make("div", "ya-line", drawLine(label, field, id), field),
		field,
	};
}

function drawWeb(root: HTMLElement, { t, talk }: ViewContext): Drawn {
	const { settings } = talk;
	const s = (key: string, vars?: Record<string, string | number>) =>
		t(`agent.settings.web.${key}`, vars);
	const id = nextId();
	const notice = drawNotice();
	const tell = (kept: boolean) =>
		notice.say(
			...(kept ? [] : [{ text: t("agent.settings.full"), bad: true }]),
		);
	const how = () => settings.options().search;
	const select = drawSelect({
		label: s("search"),
		options: SEARCHES.map((value) => ({ value, label: s(`how.${value}`) })),
		value: how(),
		async onChange() {
			tell(await settings.setOptions({ search: select.value as Search }));
			update();
		},
	});
	const note = make("p", "ya-note-line");
	const key = drawKey("", "", `${id}-key`);
	const label = key.element.firstElementChild as HTMLElement;
	// At once: one may go away without leaving the field.
	key.field.addEventListener("input", async () => {
		const value = key.field.value.trim();
		tell(await settings.set("secret", `search ${how()}`, value || null));
	});
	const reads = drawSwitch(
		s("reads"),
		settings.options().reads,
		async (on) => tell(await settings.setOptions({ reads: on })),
		s("readsNote"),
	);
	root.append(
		make(
			"div",
			"ya-form",
			make(
				"div",
				"ya-line",
				drawLine(s("search"), select.field, `${id}-how`),
				select.element,
				note,
			),
			key.element,
			notice.element,
		),
		drawGroup("", reads.element),
	);
	const update = () => {
		const now = how();
		select.value = now;
		setText(note, s(`note.${now}`));
		key.element.hidden = !NEEDS_KEY.has(now);
		setText(label, s("key", { name: s(`how.${now}`).split(/[,，]/)[0] }));
		if (document.activeElement !== key.field)
			key.field.value = settings.get("secret", `search ${now}`) ?? "";
		reads.field.checked = settings.options().reads;
	};
	update();
	return { update, destroy: () => select.destroy() };
}

function drawServers(root: HTMLElement, { t, talk }: ViewContext): Drawn {
	const view = viewOf(talk);
	const { settings } = talk;
	const s = (key: string, vars?: Record<string, string | number>) =>
		t(`agent.settings.servers.${key}`, vars);
	const group = drawGroup("");
	const rows = group.lastElementChild as HTMLElement;
	const many = make("p", "ya-note-line");
	many.setAttribute("data-bad", "");
	const tries = drawGroup(
		s("try"),
		...TRY.map(
			({ name, url }) =>
				drawRow(name, () => view.go({ at: "server", url }), "", icons.more)
					.element,
		),
	);
	root.append(make("p", "ya-soft", s("text")), group, many, tries);
	const update = drawWhen(
		() =>
			settings.servers().map(({ id, name, url, on, tools }) => ({
				id,
				name,
				url,
				on,
				count: tools.filter(({ off }) => !off).length,
			})),
		(all) => {
			const count = all.reduce(
				(sum, { on, count }) => sum + (on ? count : 0),
				0,
			);
			showText(many, count > MANY_TOOLS ? s("many", { count }) : "");
			putRows(
				rows,
				...all.map(
					({ id, name, on, count }) =>
						drawRow(
							name,
							() => view.go({ at: "server", id }),
							on ? s("toolCount", { count }) : t("agent.settings.off"),
						).element,
				),
				drawRow(s("add"), () => view.go({ at: "server" }), "", icons.more)
					.element,
			);
			const there = new Set(all.map(({ url }) => url));
			[...(tries.lastElementChild?.children ?? [])].forEach((row, i) => {
				(row as HTMLElement).hidden = there.has(TRY[i].url);
			});
			tries.hidden = TRY.every(({ url }) => there.has(url));
		},
	);
	update();
	return { update };
}

function drawServer(
	root: HTMLElement,
	{ t, talk }: ViewContext,
	{ id: known, url: given = "" }: Of<"server">,
): Drawn {
	const view = viewOf(talk);
	const { settings } = talk;
	const s = (key: string, vars?: Record<string, string | number>) =>
		t(`agent.settings.servers.${key}`, vars);
	const field = nextId();
	let id = known;
	const now = () => (id === undefined ? null : settings.get("server", id));
	const url = make("input", "ya-input");
	url.type = "url";
	url.inputMode = "url";
	quiet(url);
	url.placeholder = "https://…/mcp";
	url.value = now()?.url ?? given;
	const key = drawKey(
		s("key"),
		id === undefined ? "" : (settings.get("secret", `server ${id}`) ?? ""),
		`${field}-key`,
		s("keyPlace"),
	);
	const notice = drawNotice();
	let isTrying = false;
	let isGone = false;
	const connect = pressable(
		make("button", "ya-main ya-connect-button"),
		() => void tryIt(),
	);
	const tryIt = async () => {
		if (isTrying) return;
		isTrying = true;
		notice.say();
		draw();
		const address = { url: url.value.trim(), key: key.field.value.trim() };
		const got = await talk.outside(address).catch(() => "other" as const);
		if (isGone) return;
		isTrying = false;
		if (typeof got === "string") {
			const why = ["key", "url", "cors"].includes(got) ? got : "other";
			notice.say({ text: s(`fail.${why}`), bad: true });
			return draw();
		}
		const old = now();
		const off = new Set(
			old?.tools.flatMap((tool) => (tool.off ? tool.name : [])),
		);
		id ??= crypto.randomUUID?.() ?? `s${Date.now()}`;
		const kept =
			(await settings.set("secret", `server ${id}`, address.key || null)) &&
			(await settings.set("server", id, {
				name: got.name,
				url: address.url,
				on: old?.on ?? true,
				asks: old?.asks ?? "first",
				tools: got.tools.map((tool) => ({
					...tool,
					...(off.has(tool.name) && { off: true }),
				})),
			}));
		if (!kept) {
			notice.say({ text: t("agent.settings.full"), bad: true });
			return draw();
		}
		// With its name above, and as one of those that are there.
		if (!old) return view.go({ at: "server", id });
		notice.say({ text: s("connected") });
		draw();
	};
	const change = (next: Partial<Server>) => {
		const server = now();
		if (server && id !== undefined)
			void settings.set("server", id, { ...server, ...next });
	};
	const use = drawSwitch(s("use"), true, (on) => change({ on }));
	const asks = drawSelect({
		label: s("asks"),
		options: (["always", "first", "never"] as const).map((value) => ({
			value,
			label: s(`ask.${value}`),
		})),
		value: now()?.asks ?? "first",
		onChange: () => change({ asks: asks.value as Server["asks"] }),
	});
	const tools = drawGroup(s("tools"));
	const rows = tools.lastElementChild as HTMLElement;
	const form = make(
		"div",
		"ya-form",
		make("div", "ya-line", drawLine(s("url"), url, `${field}-url`), url),
		key.element,
		notice.element,
		connect,
	);
	const there = make(
		"div",
		"ya-set-there",
		drawGroup("", use.element),
		make(
			"div",
			"ya-line",
			drawLine(s("asks"), asks.field, `${field}-asks`),
			asks.element,
		),
		tools,
		drawSure(t("agent.settings.remove"), t("agent.settings.removeSure"), () => {
			if (id !== undefined) {
				void settings.set("server", id, null);
				void settings.set("secret", `server ${id}`, null);
			}
			view.go({ at: "servers" });
		}),
	);
	root.append(form, there);
	const drawTools = drawWhen(
		() =>
			now()?.tools.map(({ name, description, off }) => ({
				name,
				description,
				off,
			})) ?? [],
		(all) =>
			putRows(
				rows,
				...all.map(({ name, description, off }) => {
					const row = drawSwitch(
						name,
						!off,
						(on) =>
							change({
								tools: now()?.tools.map((tool) =>
									tool.name === name ? { ...tool, off: !on } : tool,
								),
							}),
						description.trim().split("\n", 1)[0],
					);
					row.element
						.querySelector(".ya-set-note")
						?.classList.add("ya-set-two");
					return row.element;
				}),
			),
	);
	const draw = () => {
		const server = now();
		there.hidden = !server;
		connect.classList.toggle("ya-main", !server);
		connect.classList.toggle("ya-soft-button", Boolean(server));
		setText(
			connect,
			s(isTrying ? "connecting" : server ? "refresh" : "connect"),
		);
		setOff(connect, isTrying || !/^https?:\/\/[^/\s]+/i.test(url.value.trim()));
		if (!server) return;
		use.field.checked = server.on;
		asks.value = server.asks;
		drawTools();
	};
	url.addEventListener("input", draw);
	form.addEventListener("keydown", (event) => {
		if (event.key !== "Enter" || event.isComposing) return;
		if (!(event.target instanceof HTMLInputElement)) return;
		event.preventDefault();
		connect.click();
	});
	draw();
	// One of those to try needs nothing more.
	if (given && !id) void tryIt();
	return {
		update: draw,
		focus: () =>
			(id || given ? root.querySelector("button") : url)?.focus({
				preventScroll: true,
			}),
		destroy() {
			isGone = true;
			asks.destroy();
		},
	};
}
