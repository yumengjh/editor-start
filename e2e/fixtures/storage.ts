import type { Page } from "@playwright/test";

/** Forget everything the site stored, except the look and the header the suite runs in. */
export const clearStorage = (page: Page) =>
	page.evaluate(() => {
		const kept = ["skin", "folio-header"].map(
			(key) => [key, window.localStorage.getItem(key)] as const,
		);
		window.localStorage.clear();
		for (const [key, value] of kept)
			if (value) window.localStorage.setItem(key, value);
	});
