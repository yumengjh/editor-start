/** What a model costs, and what was used of it. All of it is an estimate: the service sends the bill. */
import type { Connection, Cost, Price, Usage } from "./types";

type Rates = Omit<Price, "currency">;

/** As it is listed. Some cost more for a request that takes in a lot. */
export interface ListPrice extends Price {
	/** For all of a request that takes in more tokens than `above`. */
	tiers?: ({ above: number } & Rates)[];
}

/** Of a model in the library, in dollars for a million tokens. */
interface Listed {
	cost?: ListedRates & {
		tiers?: readonly (ListedRates & { inputTokensAbove: number })[];
	};
}
interface ListedRates {
	input: number;
	output: number;
	cacheRead: number;
	cacheWrite: number;
}
type Catalog = Record<string, Listed>;

/**
 * By the address, as the same model costs something else at another one. Each
 * list is loaded only once it is needed; the names are written out, so that a
 * bundler finds them. Services that are missing are not in the library, or
 * only with a plan that is paid by the month.
 */
const lists: Record<string, () => Promise<Catalog>> = {
	"api.openai.com": async () =>
		(await import("@earendil-works/pi-ai/providers/openai.models"))
			.OPENAI_MODELS,
	"api.anthropic.com": async () =>
		(await import("@earendil-works/pi-ai/providers/anthropic.models"))
			.ANTHROPIC_MODELS,
	"generativelanguage.googleapis.com": async () =>
		(await import("@earendil-works/pi-ai/providers/google.models"))
			.GOOGLE_MODELS,
	"openrouter.ai": async () =>
		(await import("@earendil-works/pi-ai/providers/openrouter.models"))
			.OPENROUTER_MODELS,
	"api.deepseek.com": async () =>
		(await import("@earendil-works/pi-ai/providers/deepseek.models"))
			.DEEPSEEK_MODELS,
	"api.x.ai": async () =>
		(await import("@earendil-works/pi-ai/providers/xai.models")).XAI_MODELS,
	"api.moonshot.cn": async () =>
		(await import("@earendil-works/pi-ai/providers/moonshotai-cn.models"))
			.MOONSHOTAI_CN_MODELS,
	"api.moonshot.ai": async () =>
		(await import("@earendil-works/pi-ai/providers/moonshotai.models"))
			.MOONSHOTAI_MODELS,
	"api.minimax.io": async () =>
		(await import("@earendil-works/pi-ai/providers/minimax.models"))
			.MINIMAX_MODELS,
	"api.minimaxi.com": async () =>
		(await import("@earendil-works/pi-ai/providers/minimax-cn.models"))
			.MINIMAX_CN_MODELS,
	"api.z.ai": async () =>
		(await import("@earendil-works/pi-ai/providers/zai.models")).ZAI_MODELS,
	"api.mistral.ai": async () =>
		(await import("@earendil-works/pi-ai/providers/mistral.models"))
			.MISTRAL_MODELS,
};

const MILLION = 1_000_000;

/* --------------------------------- prices -------------------------------- */

function listOf(url: string) {
	try {
		const { protocol, hostname, pathname } = new URL(url);
		// A plan for coding is paid by the month, at the same address.
		if (protocol !== "https:" || /\/coding(\/|$)/.test(pathname)) return null;
		return Object.hasOwn(lists, hostname) ? lists[hostname] : null;
	} catch {
		return null;
	}
}

/** "gpt-5.4-2026-03-05" is "gpt-5.4", and "…-20260305" as well. */
const DATED = /^(.+?)-20\d\d(-?)(?:0[1-9]|1[0-2])\2(?:0[1-9]|[12]\d|3[01])$/;

function findModel(catalog: Catalog, model: string): Listed | null {
	const names = Object.keys(catalog);
	const named = (id: string) => {
		const name = names.find((each) => each.toLowerCase() === id);
		return name === undefined ? null : catalog[name];
	};
	const given = model.trim().toLowerCase();
	const id = given.replace(/^models\//, "");
	const exact = named(id);
	if (exact) return exact;
	const plain = DATED.exec(id)?.[1];
	// Where other days of it are listed by themselves, this one may have cost
	// something else: gpt-4o-2024-05-13 was twice as much as gpt-4o is.
	if (
		!plain ||
		names.some((name) => name.toLowerCase().startsWith(`${plain}-20`))
	)
		return null;
	return named(plain);
}

/** A 0 beside other numbers is one that is not listed: it costs as `read` then. */
const ratesOf = ({
	input,
	output,
	cacheRead,
	cacheWrite,
}: ListedRates): Rates => ({
	read: input,
	wrote: output,
	...(cacheRead > 0 && { cached: cacheRead }),
	...(cacheWrite > 0 && { stored: cacheWrite }),
});

const isRate = (value: unknown): value is number =>
	typeof value === "number" && Number.isFinite(value) && value >= 0;

/** It is stored with the connection, by whatever version. */
function isPrice(price: Price | undefined): price is Price {
	return (
		Boolean(price) &&
		typeof price?.currency === "string" &&
		isRate(price.read) &&
		isRate(price.wrote) &&
		(price.cached === undefined || isRate(price.cached)) &&
		(price.stored === undefined || isRate(price.stored))
	);
}

/** What the user says it costs, or as it is listed; null: nobody knows. Never rejects. */
export async function priceOf(
	connection: Connection,
): Promise<ListPrice | null> {
	const { price, url, model, use } = connection;
	if (isPrice(price)) return price;
	// Pictures are paid by the piece.
	if (use === "pictures") return null;
	try {
		const list = listOf(url);
		const cost = list && findModel(await list(), model)?.cost;
		if (!cost || !isRate(cost.input) || !isRate(cost.output)) return null;
		// For nothing, or only not known: the library does not tell which.
		if (!cost.input && !cost.output) return null;
		return {
			currency: "USD",
			...ratesOf(cost),
			...(cost.tiers && {
				tiers: cost.tiers.map((tier) => ({
					above: tier.inputTokensAbove,
					...ratesOf(tier),
				})),
			}),
		};
	} catch {
		// The list could not be loaded.
		return null;
	}
}

/* ---------------------------------- costs --------------------------------- */

/** The input in its parts: `read` is what was neither cached nor stored. */
export const freshOf = ({ read, cached = 0, stored = 0 }: Usage) =>
	Math.max(0, read - cached - stored);

/**
 * Of ONE request: the price can depend on how much a request takes in, so the
 * costs of several are summed with `addUsage`, and not worked out of the sum.
 */
export function costOf(usage: Usage, price: ListPrice): Cost {
	let rates: Rates = price;
	let from = -1;
	for (const tier of price.tiers ?? [])
		if (usage.read > tier.above && tier.above > from) {
			rates = tier;
			from = tier.above;
		}
	const of = (tokens: number, rate: number) => (tokens * rate) / MILLION;
	const read = of(freshOf(usage), rates.read);
	const cached = of(usage.cached ?? 0, rates.cached ?? rates.read);
	const stored = of(usage.stored ?? 0, rates.stored ?? rates.read);
	const wrote = of(usage.wrote, rates.wrote);
	return {
		currency: price.currency,
		total: read + cached + stored + wrote,
		read,
		cached,
		stored,
		wrote,
	};
}

/** Null: they cannot be summed. */
function addCost(a: Cost | undefined, b: Cost | undefined): Cost | null {
	if (!a || !b || a.currency !== b.currency) return null;
	return {
		currency: a.currency,
		total: a.total + b.total,
		read: a.read + b.read,
		cached: a.cached + b.cached,
		stored: a.stored + b.stored,
		wrote: a.wrote + b.wrote,
	};
}

/**
 * Both together. The cost is only there if it is that of all of it: with one
 * that nobody knows, or in another currency, a sum would look complete and be
 * too low. `totalOf` keeps such ones apart. What only one of them tells
 * (`cached`, `stored`, `thought`) is at least so much. The time is only there
 * if both have it, or it would seem faster than it was.
 */
export function addUsage(a: Usage | undefined, b: Usage): Usage {
	if (!a) return { ...b, asks: b.asks ?? 1 };
	const sum: Usage = {
		read: a.read + b.read,
		wrote: a.wrote + b.wrote,
		asks: (a.asks ?? 1) + (b.asks ?? 1),
	};
	for (const name of ["cached", "stored", "thought"] as const)
		if (a[name] !== undefined || b[name] !== undefined)
			sum[name] = (a[name] ?? 0) + (b[name] ?? 0);
	if (a.first !== undefined) sum.first = a.first;
	if (a.ms !== undefined && b.ms !== undefined) sum.ms = a.ms + b.ms;
	const cost = addCost(a.cost, b.cost);
	if (cost) sum.cost = cost;
	return sum;
}

/** Many together, whatever they cost, if that is known at all. */
export interface Total {
	/** Without `cost` and `first`. */
	usage: Usage;
	/** One of each currency, the largest number first. */
	costs: Cost[];
	/** What is in none of them. */
	unknown: { tokens: number; asks: number };
}

export function totalOf(all: Iterable<Usage>): Total {
	let usage: Usage | undefined;
	const costs = new Map<string, Cost>();
	const unknown = { tokens: 0, asks: 0 };
	for (const { cost, first: _, ...rest } of all) {
		usage = addUsage(usage, rest);
		if (cost) {
			const old = costs.get(cost.currency);
			costs.set(cost.currency, (old && addCost(old, cost)) ?? cost);
		} else {
			unknown.tokens += rest.read + rest.wrote;
			unknown.asks += rest.asks ?? 1;
		}
	}
	return {
		usage: usage ?? { read: 0, wrote: 0, asks: 0 },
		costs: [...costs.values()].sort((a, b) => b.total - a.total),
		unknown,
	};
}

/* ---------------------------------- money --------------------------------- */

const LEAST = 0.0001;

/** "$12.40", "¥0.31", "$0.0042", "<$0.0001": never nothing for something. */
export function money(cost: number, currency: string, locale: string): string {
	const isLess = cost > 0 && cost < LEAST;
	const shown = isLess ? LEAST : cost;
	// Two digits that say something, where it is only a little.
	const most = shown > 0 && shown < 0.1 ? 1 - Math.floor(Math.log10(shown)) : 2;
	const digits = {
		minimumFractionDigits: shown === 0 ? 0 : 2,
		maximumFractionDigits: Math.max(2, most),
	};
	const format = (by: string | undefined) =>
		new Intl.NumberFormat(by, {
			...digits,
			style: "currency",
			currency,
			// "$" and "¥", and not "US$" or "CN¥".
			currencyDisplay: "narrowSymbol",
		}).format(shown);
	let text: string;
	try {
		text = format(locale);
	} catch {
		// It is no currency, or no language, that is known here.
		text = `${shown.toFixed(digits.maximumFractionDigits)} ${currency}`;
	}
	return isLess ? `<${text}` : text;
}
