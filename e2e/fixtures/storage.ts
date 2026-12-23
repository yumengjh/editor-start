import type { Page } from "@playwright/test";

/** Forget everything the site stored, except the look the suite runs in. */
export const clearStorage = (page: Page) =>
	page.evaluate(() => {
		const skin = window.localStorage.getItem("skin");
		window.localStorage.clear();
		if (skin) window.localStorage.setItem("skin", skin);
	});
