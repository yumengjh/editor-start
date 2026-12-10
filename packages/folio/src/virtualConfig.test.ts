import { describe, expect, it } from "vitest";
import {
	isVirtual,
	preloadsNow,
	preloadsOnHover,
	resolveVirtual,
	VIRTUAL_PREVIEW_DEFAULTS,
	VIRTUAL_SOURCE_DEFAULTS,
	VIRTUALIZE_DEFAULTS,
	virtualKey,
} from "./virtualConfig";

describe("resolveVirtual", () => {
	it("keeps today's behaviour for the plain values", () => {
		const auto = resolveVirtual("auto", VIRTUALIZE_DEFAULTS);
		expect(auto).toEqual({ mode: "auto", ...VIRTUALIZE_DEFAULTS });
		expect(isVirtual(auto, 300)).toBe(false);
		expect(isVirtual(auto, 301)).toBe(true);
		expect(preloadsNow(auto, 200)).toBe(false);
		expect(preloadsNow(auto, 201)).toBe(true);
		expect(resolveVirtual(undefined, VIRTUALIZE_DEFAULTS).mode).toBe("auto");
		expect(resolveVirtual(undefined, VIRTUALIZE_DEFAULTS, false).mode).toBe(
			"off",
		);
		expect(isVirtual(resolveVirtual(true, VIRTUALIZE_DEFAULTS), 1)).toBe(true);
		const off = resolveVirtual(false, VIRTUALIZE_DEFAULTS);
		expect(isVirtual(off, 1e6)).toBe(false);
		expect(preloadsNow(off, 1e6)).toBe(false);
		expect(preloadsOnHover(off, 1e6)).toBe(false);
	});

	it("an object is auto with its own settings", () => {
		const config = resolveVirtual(
			{ after: 1000, overscan: { after: 4 } },
			VIRTUALIZE_DEFAULTS,
		);
		expect(config).toMatchObject({
			mode: "auto",
			after: 1000,
			preloadAfter: 900,
			overscan: { before: 1, after: 4 },
		});
		expect(
			resolveVirtual({ after: 50 }, VIRTUAL_SOURCE_DEFAULTS).preloadAfter,
		).toBe(50);
		expect(
			resolveVirtual({ after: 50 }, VIRTUALIZE_DEFAULTS).preloadAfter,
		).toBe(0);
		expect(
			resolveVirtual({ preloadAfter: 10 }, VIRTUAL_PREVIEW_DEFAULTS)
				.preloadAfter,
		).toBe(10);
	});

	it("falls back to the defaults for invalid values", () => {
		const config = resolveVirtual(
			{
				after: -1,
				preloadAfter: Number.NaN,
				preload: "soon" as never,
				overscan: { before: -2, after: Number.POSITIVE_INFINITY },
			},
			VIRTUAL_PREVIEW_DEFAULTS,
		);
		expect(config).toEqual({ mode: "auto", ...VIRTUAL_PREVIEW_DEFAULTS });
		expect(
			resolveVirtual({ overscan: { after: 100 } }, VIRTUALIZE_DEFAULTS).overscan
				.after,
		).toBe(20);
		expect(resolveVirtual({ after: 2.7 }, VIRTUALIZE_DEFAULTS).after).toBe(2);
	});

	it("preload timing", () => {
		const hover = resolveVirtual("auto", VIRTUAL_SOURCE_DEFAULTS);
		expect(preloadsNow(hover, 1e6)).toBe(false);
		expect(preloadsOnHover(hover, 1000)).toBe(false);
		expect(preloadsOnHover(hover, 1001)).toBe(true);
		const never = resolveVirtual({ preload: false }, VIRTUAL_PREVIEW_DEFAULTS);
		expect(preloadsNow(never, 1e6)).toBe(false);
		expect(preloadsOnHover(never, 1e6)).toBe(false);
		expect(preloadsNow(resolveVirtual(true, VIRTUAL_PREVIEW_DEFAULTS), 0)).toBe(
			true,
		);
	});

	it("keys inline objects by value", () => {
		expect(virtualKey({ after: 5 })).toBe(virtualKey({ after: 5 }));
		expect(virtualKey("auto")).not.toBe(virtualKey(true));
	});
});
