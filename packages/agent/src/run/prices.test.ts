import { ANTHROPIC_MODELS } from "@earendil-works/pi-ai/providers/anthropic.models";
import { DEEPSEEK_MODELS } from "@earendil-works/pi-ai/providers/deepseek.models";
import { OPENAI_MODELS } from "@earendil-works/pi-ai/providers/openai.models";
import { describe, expect, it } from "vitest";
import {
	addUsage,
	costOf,
	freshOf,
	type ListPrice,
	money,
	priceOf,
	totalOf,
} from "./prices";
import { services } from "./services";
import type { Connection, Cost, Usage } from "./types";

const connection = (
	url: string,
	model: string,
	more: Partial<Connection> = {},
): Connection => ({
	id: "c",
	service: "custom",
	name: "Mine",
	format: "openai",
	url,
	key: "k",
	model,
	...more,
});
const OPENAI = "https://api.openai.com/v1";
const ANTHROPIC = "https://api.anthropic.com";
const cost = (total: number, currency = "USD"): Cost => ({
	currency,
	total,
	read: total,
	cached: 0,
	stored: 0,
	wrote: 0,
});

describe("what a request costs", () => {
	const price: ListPrice = {
		currency: "USD",
		read: 2,
		wrote: 10,
		cached: 0.2,
		stored: 2.5,
	};

	it("counts each part of it at its own price", () => {
		const usage = { read: 1e6, cached: 6e5, stored: 1e5, wrote: 2e5 };
		expect(freshOf(usage)).toBe(3e5);
		const found = costOf(usage, price);
		expect(found.currency).toBe("USD");
		expect(found.read).toBeCloseTo(0.6);
		expect(found.cached).toBeCloseTo(0.12);
		expect(found.stored).toBeCloseTo(0.25);
		expect(found.wrote).toBeCloseTo(2);
		expect(found.total).toBeCloseTo(2.97);
	});

	it("takes the price of what is read where no other is said", () => {
		const usage = { read: 1e6, cached: 5e5, stored: 2e5, wrote: 0 };
		const found = costOf(usage, { currency: "CNY", read: 1, wrote: 2 });
		expect(found.total).toBeCloseTo(1);
		expect(costOf(usage, { ...price, cached: 0 }).cached).toBe(0);
	});

	it("costs nothing less than nothing where a service counts otherwise", () => {
		expect(freshOf({ read: 10, cached: 20, wrote: 0 })).toBe(0);
	});

	it("goes by how much the request takes in, with what was cached", () => {
		const tiers = [
			{ above: 200, read: 4, wrote: 20 },
			{ above: 100, read: 3, wrote: 15 },
		];
		const of = (read: number) =>
			costOf({ read, wrote: 0 }, { ...price, tiers }).total * 1e6;
		expect(of(100)).toBeCloseTo(200);
		expect(of(101)).toBeCloseTo(303);
		expect(of(201)).toBeCloseTo(804);
	});
});

describe("together", () => {
	it("sums what there is, and keeps when the first word came", () => {
		const a: Usage = { read: 10, wrote: 2, cached: 4, first: 300, ms: 900 };
		const b: Usage = { read: 5, wrote: 1, thought: 1, first: 50, ms: 100 };
		expect(addUsage(undefined, a)).toEqual({ ...a, asks: 1 });
		expect(addUsage(a, { ...b, asks: 3 })).toEqual({
			read: 15,
			wrote: 3,
			cached: 4,
			thought: 1,
			asks: 4,
			first: 300,
			ms: 1000,
		});
	});

	it("says no time and no cost that is only that of a part", () => {
		const one: Usage = { read: 1, wrote: 1, ms: 5, cost: cost(1) };
		expect(addUsage(one, { ...one, cost: cost(2) }).cost).toEqual(cost(3));
		const some = addUsage(one, { read: 1, wrote: 1 });
		expect(some).toEqual({ read: 2, wrote: 2, asks: 2 });
		// Nor is it there again with the next one.
		expect(addUsage(some, one).cost).toBeUndefined();
		expect(addUsage(one, { ...one, cost: cost(1, "CNY") }).cost).toBe(
			undefined,
		);
	});

	it("keeps currencies and what nobody knows apart", () => {
		const found = totalOf([
			{ read: 1, wrote: 1, cost: cost(1) },
			{ read: 1, wrote: 1, cost: cost(5, "CNY"), asks: 2 },
			{ read: 1, wrote: 1, cost: cost(2) },
			{ read: 7, wrote: 3, first: 5 },
		]);
		expect(found.costs).toEqual([cost(5, "CNY"), cost(3)]);
		expect(found.unknown).toEqual({ tokens: 10, asks: 1 });
		expect(found.usage).toEqual({ read: 10, wrote: 6, asks: 5 });
		expect(totalOf([])).toEqual({
			usage: { read: 0, wrote: 0, asks: 0 },
			costs: [],
			unknown: { tokens: 0, asks: 0 },
		});
	});
});

describe("the price of a model", () => {
	it("is as it is listed at that address", async () => {
		const { cost } = DEEPSEEK_MODELS["deepseek-flash"];
		const deepseek = services.find(({ id }) => id === "deepseek");
		const found = await priceOf(
			connection(deepseek?.url ?? "", " deepseek-flash "),
		);
		expect(found).toEqual({
			currency: "USD",
			read: cost.input,
			wrote: cost.output,
			cached: cost.cacheRead,
		});
	});

	it("has a list for each service that is in the library", async () => {
		for (const [id, model] of [
			["openai", "gpt-5.4"],
			["anthropic", "claude-sonnet-5"],
			["gemini", "models/gemini-2.5-flash"],
			["openrouter", "anthropic/claude-sonnet-5"],
			["deepseek", "deepseek-v4-pro"],
			["xai", "grok-4.5"],
			["kimi", "kimi-k3"],
			["minimax", "minimax-m4"],
		]) {
			const url = services.find((each) => each.id === id)?.url ?? "";
			expect(await priceOf(connection(url, model)), id).toMatchObject({
				currency: "USD",
				read: expect.any(Number),
			});
		}
		for (const [url, model] of [
			["https://api.mistral.ai/v1", "mistral-large-latest"],
			["https://api.moonshot.ai/v1", "kimi-k3"],
			["https://api.minimaxi.com/v1", "MiniMax-M4"],
			["https://api.z.ai/api/paas/v4", "glm-5.4"],
		])
			expect(await priceOf(connection(url, model)), url).not.toBeNull();
	});

	it("knows that a long request can cost more", async () => {
		const { tiers } = OPENAI_MODELS["gpt-5.4"].cost;
		const found = await priceOf(connection(OPENAI, "gpt-5.4"));
		expect(found?.tiers?.[0].above).toBe(tiers?.[0].inputTokensAbove);
		expect(found?.tiers?.[0].read).toBeGreaterThan(found?.read ?? 0);
	});

	it("knows one with a day in its name, unless other days are listed", async () => {
		const { cost } = ANTHROPIC_MODELS["claude-sonnet-5"];
		for (const model of ["claude-sonnet-5-20260203", "claude-sonnet-5"])
			expect(await priceOf(connection(ANTHROPIC, model))).toMatchObject({
				read: cost.input,
			});
		expect(
			await priceOf(connection(OPENAI, "gpt-5.4-2026-03-05")),
		).not.toBeNull();
		// Twice as much as the later ones.
		expect(await priceOf(connection(OPENAI, "gpt-4o-2024-05-13"))).toBeNull();
	});

	it("is not guessed", async () => {
		for (const [url, model] of [
			[OPENAI, "gpt-5.4-ultra"],
			[OPENAI, "gpt-5.4-20261399"],
			[OPENAI, "constructor"],
			[OPENAI, ""],
			["https://openai.example.com/v1", "gpt-5.4"],
			["http://api.openai.com/v1", "gpt-5.4"],
			["http://localhost:11434/v1", "gpt-5.4"],
			["https://api.z.ai/api/coding/paas/v4", "glm-5.4"],
			["https://constructor/v1", "gpt-5.4"],
			["not an address", "gpt-5.4"],
			// It is free there.
			["https://generativelanguage.googleapis.com", "gemma-4-31b-it"],
		])
			expect(await priceOf(connection(url, model)), model).toBeNull();
		expect(
			await priceOf(connection(OPENAI, "gpt-5.4", { use: "pictures" })),
		).toBeNull();
	});

	it("is what the user says, also nothing, but nothing broken", async () => {
		const price = { currency: "CNY", read: 0, wrote: 0 };
		expect(await priceOf(connection("http://a.test", "x", { price }))).toEqual(
			price,
		);
		const broken = { currency: "CNY", read: "1" } as never;
		expect(
			await priceOf(connection("http://a.test", "x", { price: broken })),
		).toBeNull();
	});
});

describe("money", () => {
	it("is short, and never nothing for something", () => {
		const usd = (cost: number) => money(cost, "USD", "en");
		expect(usd(0)).toBe("$0");
		expect(usd(0.0042)).toBe("$0.0042");
		expect(usd(0.00424)).toBe("$0.0042");
		expect(usd(0.053)).toBe("$0.053");
		expect(usd(0.05)).toBe("$0.05");
		expect(usd(0.314)).toBe("$0.31");
		expect(usd(12.4)).toBe("$12.40");
		expect(usd(1234.5)).toBe("$1,234.50");
		expect(usd(0.0001)).toBe("$0.0001");
		expect(usd(0.00001)).toBe("<$0.0001");
		expect(money(0.31, "CNY", "zh-CN")).toBe("¥0.31");
		expect(money(0.31, "USD", "zh-CN")).toBe("$0.31");
	});

	it("does not fail for a currency or a language that is none", () => {
		expect(money(1.5, "coins", "en")).toBe("1.50 coins");
		expect(money(1.5, "USD", "no such language")).toBe("1.50 USD");
	});
});
