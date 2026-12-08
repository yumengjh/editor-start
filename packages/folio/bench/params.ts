/**
 * Bench page URL parsing. The demo page imports this statically, so it must
 * stay tiny and free of runtime imports; everything else of the benchmark is
 * a lazily loaded chunk (bench/page.ts).
 */
import type { BenchParams } from "./types";

export const DEFAULT_BENCH_BLOCKS = 1000;
export const MAX_BENCH_BLOCKS = 2_000_000;

const int = (value: string | null, fallback: number) => {
	const n = Number(value);
	return value?.trim() && Number.isSafeInteger(n) ? n : fallback;
};

/**
 * Read `?bench=<blocks>&seed=<n>&locale=<zh|en|mixed>&load=manual`. Returns
 * null without a `bench` parameter; once it is present the page is in bench
 * mode (no localStorage), and invalid values fall back to the defaults.
 */
export function parseBenchParams(search: string): BenchParams | null {
	const params = new URLSearchParams(search);
	if (!params.has("bench")) return null;
	const blocks = int(params.get("bench"), DEFAULT_BENCH_BLOCKS);
	const locale = params.get("locale");
	return {
		blocks: Math.min(Math.max(blocks, 1), MAX_BENCH_BLOCKS),
		seed: int(params.get("seed"), 1),
		locale: locale === "zh" || locale === "en" ? locale : "mixed",
		autoload: params.get("load") !== "manual",
	};
}
