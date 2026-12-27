/** How much was used and what it came to: of an answer, a conversation, and of all. */
import { make, pressable, setText } from "../editor";
import { costOf, freshOf, money, type Total, totalOf } from "../run/prices";
import { dayOf, daysBefore, PURPOSES, type Spent } from "../run/spent";
import type { Connection, Cost, Run, Usage } from "../run/types";
import { showText } from "./menu";
import {
	type Drawn,
	drawButton,
	drawGroup,
	drawSure,
	drawWhen,
	putRows,
	saveFile,
} from "./settings";
import { type ViewContext, viewOf } from "./view";
import { nameOf, shortCount } from "./words";

const whole = (count: number, { locale }: ViewContext) =>
	Math.round(count).toLocaleString(locale);
const tokensOf = ({ read, wrote }: Usage) => read + wrote;
/** "$1.20 + ¥0.31": two currencies are never one number. */
const sumsOf = (costs: readonly Cost[], { locale }: ViewContext) =>
	costs
		.map(({ total, currency }) => money(total, currency, locale))
		.join(" + ");
/** The cost of all of it as one; undefined: there are several, or some is not known. */
const oneCost = ({ costs, unknown }: Total): Cost | undefined =>
	costs.length === 1 && !unknown.asks ? costs[0] : undefined;

/* ---------------------------------- parts ---------------------------------- */

/** A piece of the input or the output. */
interface Part {
	name: "fresh" | "cached" | "stored" | "said" | "thought";
	count: number;
	cost?: number;
}

/** Only what is known: without a word about the cache there are no pieces. */
function inputOf(usage: Usage, cost?: Cost): Part[] {
	const { cached, stored } = usage;
	if (cached === undefined && stored === undefined) return [];
	const parts: Part[] = [
		{ name: "fresh", count: freshOf(usage), cost: cost?.read },
		{ name: "cached", count: cached ?? 0, cost: cost?.cached },
		{ name: "stored", count: stored ?? 0, cost: cost?.stored },
	];
	return parts.filter(({ count }) => count > 0);
}
function outputOf({ wrote, thought }: Usage, cost?: Cost): Part[] {
	if (thought === undefined) return [];
	const think = Math.min(thought, wrote);
	// Both cost the same.
	const of = (count: number) =>
		cost && wrote ? (cost.wrote * count) / wrote : undefined;
	const parts: Part[] = [
		{ name: "thought", count: think, cost: of(think) },
		{ name: "said", count: wrote - think, cost: of(wrote - think) },
	];
	return parts.filter(({ count }) => count > 0);
}

function drawLine(
	context: ViewContext,
	name: HTMLElement | string,
	count: number,
	cost: number | undefined,
	currency: string | undefined,
) {
	return make(
		"div",
		"ya-use-row",
		make("span", "ya-use-name", name),
		make("span", "ya-use-count", whole(count, context)),
		...(cost !== undefined && currency
			? [make("span", "ya-use-cost", money(cost, currency, context.locale))]
			: []),
	);
}

/** Input or output: all of it, a thin bar of its pieces, and what they are. */
function drawSplit(
	context: ViewContext,
	name: "input" | "output",
	count: number,
	cost: number | undefined,
	currency: string | undefined,
	parts: Part[],
) {
	const { t } = context;
	const head = drawLine(
		context,
		t(`agent.usage.${name}`),
		count,
		cost,
		currency,
	);
	head.classList.add("ya-use-head");
	const box = make("div", "ya-use-part", head);
	if (!parts.length) return box;
	const bar = make("div", "ya-use-bar");
	// The lines below say the same in numbers.
	bar.setAttribute("aria-hidden", "true");
	for (const part of parts) {
		const piece = make("span", "");
		piece.dataset.of = part.name;
		piece.style.flexGrow = String(part.count);
		bar.append(piece);
	}
	box.append(
		bar,
		...parts.map((part) => {
			const dot = make("span", "ya-use-dot");
			dot.dataset.of = part.name;
			const label = make("span", "", dot, t(`agent.usage.${part.name}`));
			return drawLine(context, label, part.count, part.cost, currency);
		}),
	);
	return box;
}

function drawSplits(context: ViewContext, usage: Usage, cost?: Cost) {
	return [
		drawSplit(
			context,
			"input",
			usage.read,
			cost && cost.read + cost.cached + cost.stored,
			cost?.currency,
			inputOf(usage, cost),
		),
		drawSplit(
			context,
			"output",
			usage.wrote,
			cost?.wrote,
			cost?.currency,
			outputOf(usage, cost),
		),
	];
}

/** Requests, how long it took and how fast it was. */
function drawFacts(
	context: ViewContext,
	{ asks = 1, first, ms, wrote }: Usage,
) {
	const { t, locale } = context;
	const short = (count: number) =>
		count.toLocaleString(locale, { maximumFractionDigits: count < 10 ? 1 : 0 });
	const seconds = (ms: number) =>
		t("agent.usage.seconds", { count: short(ms / 1000) });
	const facts = [[t("agent.usage.asks"), whole(asks, context)]];
	if (first !== undefined) facts.push([t("agent.usage.first"), seconds(first)]);
	if (ms) {
		facts.push([t("agent.usage.time"), seconds(ms)]);
		if (wrote)
			facts.push([
				t("agent.usage.speed"),
				t("agent.usage.speedIs", { count: short((wrote / ms) * 1000) }),
			]);
	}
	return make(
		"dl",
		"ya-use-facts",
		...facts.map(([name, value]) =>
			make("div", "", make("dt", "", name), make("dd", "", value)),
		),
	);
}

/** What is not in the cost; empty: nothing. */
function unknownIn(
	{ unknown: { tokens, asks } }: Total,
	context: ViewContext,
): string {
	if (!asks) return "";
	// Pictures are paid by the piece: often there are no tokens at all.
	return tokens
		? context.t("agent.usage.unknown", { count: whole(tokens, context) })
		: context.t("agent.usage.unknownAsks", { count: whole(asks, context) });
}

function drawCost(context: ViewContext, costs: readonly Cost[], note: string) {
	const { t } = context;
	const box = make("div", "ya-use-total");
	if (costs.length)
		box.append(
			make(
				"p",
				"ya-use-sum",
				make("span", "", t("agent.usage.cost")),
				make("strong", "", sumsOf(costs, context)),
			),
		);
	if (note) box.append(make("p", "ya-use-note", note));
	return box;
}

/* -------------------------------- one answer ------------------------------- */

/** A run knows its model by the name only. */
function connectionOf({ talk }: ViewContext, { model }: Run) {
	const now = talk.connection();
	if (now?.model === model) return now;
	return talk.connections().find((each) => each.model === model);
}

/** Whose price it was: the connection may have got another one since. */
function priceBy(usage: Usage, cost: Cost, connection?: Connection) {
	if (!connection) return "earlier";
	const { price } = connection;
	// All that is listed is in dollars.
	if (!price) return cost.currency === "USD" ? "listed" : "earlier";
	const now = costOf(usage, price);
	return now.currency === cost.currency &&
		Math.abs(now.total - cost.total) <= cost.total * 1e-6
		? "own"
		: "earlier";
}

/** The details of one answer. */
export function drawUse(context: ViewContext, run: Run): HTMLElement {
	const { t, talk } = context;
	const { usage } = run;
	const root = make("div", "ya-use");
	if (!usage) {
		root.append(make("p", "ya-use-note", t("agent.usage.noneSaid")));
		return root;
	}
	const { cost } = usage;
	const connection = connectionOf(context, run);
	root.append(...drawSplits(context, usage, cost), drawFacts(context, usage));
	if (cost) {
		const by = priceBy(usage, cost, connection);
		root.append(drawCost(context, [cost], t(`agent.usage.by.${by}`)));
		return root;
	}
	const box = drawCost(context, [], t("agent.usage.noPrice"));
	if (connection)
		box.append(
			drawButton(t("agent.usage.setPrice"), () => {
				const view = viewOf(talk);
				view.go({
					at: "connect",
					edit: connection,
					about: "price",
					from: view.page,
				});
			}),
		);
	root.append(box);
	return root;
}

/* ------------------------------ a conversation ----------------------------- */

/** The same of a whole conversation, and what each answer took of it. */
export function drawChatUse(
	context: ViewContext,
	runs: readonly Run[],
): HTMLElement {
	const { t, locale } = context;
	const root = make("div", "ya-use");
	const used = runs
		.flatMap((run) => (run.usage ? [{ run, usage: run.usage }] : []))
		.sort((a, b) => a.run.at - b.run.at);
	if (!used.length) {
		root.append(make("p", "ya-use-note", t("agent.usage.none")));
		return root;
	}
	const total = totalOf(used.map(({ usage }) => usage));
	const most = Math.max(1, ...used.map(({ usage }) => tokensOf(usage)));
	const name = t("agent.usage.answers");
	const list = make(
		"ul",
		"ya-use-runs",
		...used.map(({ run, usage }) => {
			const { cost } = usage;
			const words = nameOf(run, t);
			const label = make("span", "ya-use-name", words);
			label.title = words;
			return make(
				"li",
				"",
				make(
					"div",
					"ya-use-row",
					label,
					make("span", "ya-use-count", whole(tokensOf(usage), context)),
					make(
						"span",
						"ya-use-cost",
						cost
							? money(cost.total, cost.currency, locale)
							: t("agent.usage.unpriced"),
					),
				),
				drawBar(tokensOf(usage) / most),
			);
		}),
	);
	list.setAttribute("aria-label", name);
	const head = make("p", "ya-use-title", name);
	head.setAttribute("aria-hidden", "true");
	root.append(
		...drawSplits(context, total.usage, oneCost(total)),
		drawFacts(context, total.usage),
		drawCost(context, total.costs, unknownIn(total, context)),
		head,
		list,
	);
	return root;
}

/** How much it is of the most there is, or of all. The number stands beside it. */
function drawBar(share: number) {
	const piece = make("span", "");
	piece.style.width = `${Math.min(100, Math.max(0, share * 100))}%`;
	const bar = make("div", "ya-share-bar", piece);
	bar.setAttribute("aria-hidden", "true");
	return bar;
}

/* ----------------------------------- all ----------------------------------- */

/** Days before today that are seen as well. */
const RANGES = { day: 0, week: 6, month: 29, all: null } as const;
/** The open conversation, or all of them for so long. */
type Range = "chat" | keyof typeof RANGES;
/** With more days than this, they are put together by months. */
const MOST_DAYS = 31;
/** No older ones are kept. */
const OLDEST = 400;

const usagesOf = (spent: readonly Spent[]) =>
	totalOf(spent.map(({ usage }) => usage));

/** What the open conversation took until now, in a few letters; empty: nothing. */
export function chatOf(context: ViewContext): string {
	const { t, talk } = context;
	const total = totalOf(
		talk.runs().flatMap(({ usage }) => (usage ? [usage] : [])),
	);
	const tokens = tokensOf(total.usage);
	return [
		tokens && t("agent.usage.tokens", { count: shortCount(tokens) }),
		total.costs.length && sumsOf(total.costs, context),
	]
		.filter(Boolean)
		.join(t("agent.chat.dot"));
}

/** What was used this month, in a few letters; empty: nothing. */
export function monthOf(context: ViewContext): string {
	const { t, talk } = context;
	const from = `${dayOf(new Date()).slice(0, 7)}-01`;
	const total = usagesOf(
		talk.settings.spent().filter(({ day }) => day >= from),
	);
	const { asks } = total.usage;
	if (!asks) return "";
	const tokens = tokensOf(total.usage);
	return t("agent.usage.month", {
		total: total.costs.length
			? sumsOf(total.costs, context)
			: tokens
				? t("agent.usage.tokens", { count: shortCount(tokens) })
				: // Only pictures, which are paid by the piece.
					t("agent.usage.asksAre", { count: asks }),
	});
}

interface Column {
	/** "2026-12-27", or "2026-12". */
	at: string;
	total: Total;
}

/** A column for each day, also for those without anything; or for each month. */
function columnsOf(spent: readonly Spent[], from: string, today: string) {
	const days: string[] = [];
	const oldest = daysBefore(today, OLDEST);
	const first = spent.reduce(
		(least, { day }) => (day < least ? day : least),
		today,
	);
	// Another device can be a day ahead.
	const last = spent.some(({ day }) => day > today)
		? daysBefore(today, -1)
		: today;
	let day = from || (first > oldest ? first : oldest);
	for (; day <= last; day = daysBefore(day, -1)) days.push(day);
	const long = days.length > MOST_DAYS ? 7 : 10;
	const by = new Map<string, Usage[]>();
	for (const each of days) by.set(each.slice(0, long), []);
	for (const { day, usage } of spent) by.get(day.slice(0, long))?.push(usage);
	return {
		byMonth: long === 7,
		columns: [...by].map(
			([at, usages]): Column => ({ at, total: totalOf(usages) }),
		),
	};
}

/** One of a few, all in sight. */
function drawRanges({ t }: ViewContext, change: (range: Range) => void) {
	const all: Range[] = ["chat", "day", "week", "month", "all"];
	const buttons = all.map((range) => {
		const button = pressable(
			make("button", "", t(`agent.usage.range.${range}`)),
			() => change(range),
		);
		button.setAttribute("role", "radio");
		return button;
	});
	const element = make("div", "ya-levels ya-ranges", ...buttons);
	element.setAttribute("role", "radiogroup");
	element.setAttribute("aria-label", t("agent.usage.range.label"));
	element.addEventListener("keydown", (event) => {
		const step = stepOf(event);
		if (!step) return;
		const at = buttons.indexOf(event.target as HTMLButtonElement);
		const next = (at + step + all.length) % all.length;
		change(all[next]);
		buttons[next].focus({ preventScroll: true });
	});
	return {
		element,
		say(range: Range) {
			buttons.forEach((button, i) => {
				button.setAttribute("aria-checked", String(all[i] === range));
				button.tabIndex = all[i] === range ? 0 : -1;
			});
		},
	};
}

const STEPS: Record<string, number> = {
	ArrowRight: 1,
	ArrowDown: 1,
	ArrowLeft: -1,
	ArrowUp: -1,
};
/** 1 and -1 for the arrows, which are used up then. */
function stepOf(event: KeyboardEvent): number {
	if (event.metaKey || event.ctrlKey || event.altKey) return 0;
	const step = STEPS[event.key] ?? 0;
	if (!step) return 0;
	event.preventDefault();
	event.stopPropagation();
	return step;
}

/** What is said of a day, a model or a purpose, in one line. */
function factsOf(total: Total, context: ViewContext): string[] {
	const { t } = context;
	const { costs, unknown, usage } = total;
	const tokens = tokensOf(usage);
	return [
		...(costs.length ? [sumsOf(costs, context)] : []),
		...(tokens
			? [t("agent.usage.tokens", { count: whole(tokens, context) })]
			: []),
		t("agent.usage.asksAre", { count: whole(usage.asks ?? 0, context) }),
		...(unknown.asks
			? [t(`agent.usage.${costs.length ? "partly" : "unpriced"}`)]
			: []),
	];
}

/**
 * Columns, and a line above them for the one that is pointed at: a finger
 * would cover what is shown beside it.
 */
function drawDays(
	context: ViewContext,
	columns: readonly Column[],
	byMonth: boolean,
	amountOf: (total: Total) => number,
	picked: string,
	pick: (at: string) => void,
) {
	const { t, locale } = context;
	const nameOfDay = (at: string) =>
		new Date(`${byMonth ? `${at}-01` : at}T12:00:00`).toLocaleDateString(
			locale,
			byMonth
				? { year: "numeric", month: "short" }
				: { month: "short", day: "numeric" },
		);
	const most = Math.max(...columns.map(({ total }) => amountOf(total)));
	const says = columns.map(({ at, total }) =>
		[
			nameOfDay(at),
			...(total.usage.asks
				? factsOf(total, context)
				: [t("agent.usage.tokens", { count: 0 })]),
		].join(" · "),
	);
	const said = make("p", "ya-days-said");
	// Each column says it by itself.
	said.setAttribute("aria-hidden", "true");
	let now = columns.findIndex(({ at }) => at === picked);
	if (now < 0) now = columns.length - 1;
	const bars = columns.map(({ total }, i) => {
		const value = amountOf(total);
		const bar = make("span", "");
		bar.style.height = `${most > 0 ? (value / most) * 100 : 0}%`;
		// A little is still seen to be something.
		bar.toggleAttribute("data-some", total.usage.asks !== 0);
		const button = pressable(make("button", "ya-day", bar), () => choose(i));
		button.setAttribute("aria-label", says[i]);
		return button;
	});
	const show = (index: number) => {
		setText(said, says[index]);
		bars.forEach((bar, i) => {
			bar.toggleAttribute("data-on", i === index);
		});
	};
	const choose = (index: number) => {
		bars[now].tabIndex = -1;
		bars[now].removeAttribute("aria-current");
		now = index;
		bars[now].tabIndex = 0;
		bars[now].setAttribute("aria-current", "true");
		pick(columns[now].at);
		show(now);
	};
	for (const bar of bars) bar.tabIndex = -1;
	choose(now);
	const box = make("div", "ya-days", ...bars);
	const title = t(`agent.usage.${byMonth ? "byMonth" : "byDay"}`);
	box.setAttribute("role", "group");
	box.setAttribute("aria-label", title);
	// By where it is, and not by what is hit: thirty of them are narrow.
	const at = ({ clientX }: PointerEvent) => {
		const { left, width } = box.getBoundingClientRect();
		const index = Math.floor(((clientX - left) / width) * bars.length);
		return Math.max(0, Math.min(bars.length - 1, index));
	};
	box.addEventListener("pointerdown", (event) => {
		if (event.pointerType !== "mouse") choose(at(event));
	});
	box.addEventListener("pointermove", (event) => {
		if (event.pointerType === "mouse") show(at(event));
		else choose(at(event));
	});
	box.addEventListener("pointerleave", () => show(now));
	box.addEventListener("keydown", (event) => {
		const step = stepOf(event);
		if (!step) return;
		choose(Math.max(0, Math.min(bars.length - 1, now + step)));
		bars[now].focus({ preventScroll: true });
	});
	const ends = make(
		"p",
		"ya-days-ends",
		make("span", "", nameOfDay(columns[0].at)),
		make("span", "", nameOfDay(columns[columns.length - 1].at)),
	);
	ends.setAttribute("aria-hidden", "true");
	return make(
		"div",
		"ya-days-frame",
		make("p", "ya-set-name", title),
		said,
		box,
		ends,
	);
}

interface Share {
	name: string;
	/** Such as the service of a model. */
	more?: string;
	facts: string[];
	value: number;
}

function drawShares(
	title: string,
	shares: Share[],
	{ locale }: ViewContext,
): HTMLElement {
	const sum = shares.reduce((all, { value }) => all + value, 0);
	const percent = (share: number) =>
		share > 0 && share < 0.01
			? `<${(0.01).toLocaleString(locale, { style: "percent" })}`
			: share.toLocaleString(locale, { style: "percent" });
	return drawGroup(
		title,
		...shares
			.sort((a, b) => b.value - a.value)
			.map(({ name, more, facts, value }) => {
				const share = sum > 0 ? value / sum : 0;
				const label = make("span", "ya-share-name", name);
				if (more) label.append(" ", make("small", "", more));
				return make(
					"div",
					"ya-set-row ya-share",
					make(
						"p",
						"ya-share-line",
						label,
						make("span", "ya-share-part", percent(share)),
					),
					drawBar(share),
					make("p", "ya-set-note", facts.join(" · ")),
				);
			}),
	);
}

function groupsOf(
	spent: readonly Spent[],
	keyOf: (spent: Spent) => string,
): { of: Spent; total: Total }[] {
	const groups = new Map<string, Spent[]>();
	for (const each of spent) {
		const key = keyOf(each);
		const group = groups.get(key);
		if (group) group.push(each);
		else groups.set(key, [each]);
	}
	return [...groups.values()].map((group) => ({
		of: group[0],
		total: usagesOf(group),
	}));
}

/** One that a later version knows of is shown by its name. */
const purposeOf = ({ purpose }: Spent, { t }: ViewContext) =>
	PURPOSES.includes(purpose) ? t(`agent.usage.purpose.${purpose}`) : purpose;

function csvOf(spent: readonly Spent[], context: ViewContext): string {
	const { t } = context;
	const cell = (value: string | number) => {
		if (typeof value === "number") return String(value);
		// A table would work out what begins like this.
		const text = /^[=+\-@\t]/.test(value) ? `'${value}` : value;
		return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
	};
	const u = (key: string) => t(`agent.usage.${key}`);
	const head = [
		u("day"),
		t("agent.chat.serviceLabel"),
		t("agent.chat.model"),
		u("use"),
		u("asks"),
		u("input"),
		u("fresh"),
		u("cached"),
		u("stored"),
		u("output"),
		u("thought"),
		u("secondsAll"),
		u("cost"),
		u("currency"),
	];
	const rows = [...spent]
		.sort((a, b) => (a.day < b.day ? -1 : a.day > b.day ? 1 : 0))
		.map((each) => {
			const { day, name, service, model, usage } = each;
			const { read, wrote, cached, stored, thought, ms, cost } = usage;
			return [
				day,
				name || service,
				model,
				purposeOf(each, context),
				usage.asks ?? 1,
				read,
				// Empty is not known, and not nothing.
				cached === undefined && stored === undefined ? "" : freshOf(usage),
				cached ?? "",
				stored ?? "",
				wrote,
				thought ?? "",
				ms === undefined ? "" : ms / 1000,
				cost?.total ?? "",
				cost?.currency ?? "",
			];
		});
	const table: (string | number)[][] = [head, ...rows];
	const lines = table.map((row) => `${row.map(cell).join(",")}\r\n`);
	// Excel takes it for another encoding without the mark at the beginning.
	return `\uFEFF${lines.join("")}`;
}

/** A page of the settings. */
export function drawUsagePage(
	root: HTMLElement,
	context: ViewContext,
	{ of }: { of?: "chat" } = {},
): Drawn {
	const { t, talk } = context;
	const { settings } = talk;
	const u = (key: string, vars?: Record<string, string | number>) =>
		t(`agent.usage.${key}`, vars);
	let range: Range = of ?? "month";
	/** The column that was chosen, while it is there. */
	let picked = "";
	let shown: Spent[] = [];

	const ranges = drawRanges(context, (next) => {
		range = next;
		picked = "";
		draw();
	});
	const inside = make("div", "ya-usage");
	const none = make("p", "ya-soft ya-none");
	const buttons = make(
		"div",
		"ya-buttons",
		drawButton(u("export"), () =>
			saveFile(
				`usage-${dayOf(new Date())}.csv`,
				csvOf(shown, context),
				"text/csv;charset=utf-8",
			),
		),
	);
	const clear = drawSure(u("clear"), u("clearSure"), () => {
		for (const { id } of settings.spent()) void settings.set("spent", id, null);
	});
	root.append(
		make("p", "ya-soft", u("text")),
		ranges.element,
		none,
		inside,
		buttons,
		clear,
	);

	const drawTotals = (total: Total) => {
		const { costs, usage } = total;
		const count = tokensOf(usage);
		const [first, ...rest] = [
			...(costs.length ? [sumsOf(costs, context)] : []),
			...(count ? [u("tokens", { count: whole(count, context) })] : []),
			u("asksAre", { count: whole(usage.asks ?? 0, context) }),
		];
		const note = make("p", "ya-note-line");
		const missing = unknownIn(total, context);
		showText(note, missing && `${missing}${u("unknownHow")}`);
		return make(
			"div",
			"ya-totals",
			make("p", "ya-totals-sum", first),
			make("p", "ya-soft", rest.join(" · ")),
			note,
		);
	};
	const drawKinds = (total: Total, byCost: boolean): Share[] => {
		const { usage } = total;
		const cost = byCost ? total.costs[0] : undefined;
		const all: Part[] = [
			{ name: "fresh", count: freshOf(usage), cost: cost?.read },
			...inputOf(usage, cost).filter(({ name }) => name !== "fresh"),
			...outputOf({ ...usage, thought: usage.thought ?? 0 }, cost),
		];
		return all
			.filter(({ count }) => count > 0)
			.map(({ name, count, cost: its }) => ({
				name: u(name),
				facts: [
					...(cost && its !== undefined
						? [money(its, cost.currency, context.locale)]
						: []),
					u("tokens", { count: whole(count, context) }),
				],
				value: byCost ? (its ?? 0) : count,
			}));
	};

	const drawAll = drawWhen(
		() => {
			const today = dayOf(new Date());
			const answers = talk
				.runs()
				.filter(({ usage }) => usage)
				.map(({ id, usage }) => ({ id, usage }));
			if (range === "chat")
				return {
					range,
					today,
					from: "",
					isAny: answers.length > 0 || settings.spent().length > 0,
					spent: [],
					answers,
				};
			const before = RANGES[range];
			const from = before === null ? "" : daysBefore(today, before);
			return {
				range,
				today,
				from,
				isAny: answers.length > 0 || settings.spent().length > 0,
				spent: settings.spent().filter(({ day }) => day >= from),
			};
		},
		({ range, today, from, isAny, spent }) => {
			shown = spent;
			ranges.say(range);
			ranges.element.hidden = !isAny;
			clear.hidden = !settings.spent().length || range === "chat";
			buttons.hidden = !spent.length;
			if (range === "chat") {
				showText(none, "");
				return putRows(inside, drawChatUse(context, talk.runs()));
			}
			showText(none, spent.length ? "" : u(isAny ? "noneThen" : "none"));
			if (!spent.length) return putRows(inside);
			const total = usagesOf(spent);
			// Money says more, but only one kind of it, and of all, can be compared.
			const byCost =
				total.costs.length === 1 &&
				total.costs[0].total > 0 &&
				!total.unknown.tokens;
			const amountOf = ({ costs, usage }: Total) =>
				byCost ? (costs[0]?.total ?? 0) : tokensOf(usage);
			const title = (name: string) =>
				`${u(name)} · ${u(byCost ? "ofCost" : "ofTokens")}`;
			const { byMonth, columns } = columnsOf(spent, from, today);
			const models = groupsOf(spent, ({ service, name, model }) =>
				JSON.stringify([service, name, model]),
			);
			const purposes = groupsOf(spent, ({ purpose }) => purpose);
			// The service did not say it, or nobody thought.
			const isVague = spent.some(
				({ usage }) => usage.wrote > 0 && usage.thought === undefined,
			);
			putRows(
				inside,
				drawTotals(total),
				...(columns.length > 1
					? [
							drawDays(context, columns, byMonth, amountOf, picked, (at) => {
								picked = at;
							}),
						]
					: []),
				drawShares(
					title("byModel"),
					models.map(({ of, total }) => ({
						name: of.model || of.name,
						more: of.model ? of.name : "",
						facts: factsOf(total, context),
						value: amountOf(total),
					})),
					context,
				),
				drawShares(
					title("byPurpose"),
					purposes.map(({ of, total }) => ({
						name: purposeOf(of, context),
						facts: factsOf(total, context),
						value: amountOf(total),
					})),
					context,
				),
				...(tokensOf(total.usage)
					? [
							drawShares(title("byKind"), drawKinds(total, byCost), context),
							...(isVague
								? [make("p", "ya-soft ya-set-end", u("thoughtNote"))]
								: []),
						]
					: []),
			);
		},
	);
	const draw = () => drawAll();
	draw();
	let isWaiting = false;
	let isGone = false;
	return {
		/** To clear it all takes away one after the other: it is drawn once. */
		update() {
			if (isWaiting) return;
			isWaiting = true;
			queueMicrotask(() => {
				isWaiting = false;
				if (!isGone) draw();
			});
		},
		destroy() {
			isGone = true;
		},
	};
}
