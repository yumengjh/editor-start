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

/** All records that the editor and its plugins keep in this browser. */
export const recordsOf = (page: Page) =>
	page.evaluate(
		() =>
			new Promise<{ name: string; doc: string; key: string; value: unknown }[]>(
				(resolve, reject) => {
					const request = indexedDB.open("yueditor");
					// Not made here: the editor would find it without its stores.
					let missing = false;
					request.onupgradeneeded = () => {
						missing = true;
						request.transaction?.abort();
					};
					request.onerror = () =>
						missing ? resolve([]) : reject(request.error);
					request.onsuccess = () => {
						const database = request.result;
						if (!database.objectStoreNames.contains("records")) {
							database.close();
							return resolve([]);
						}
						const all = database
							.transaction("records")
							.objectStore("records")
							.getAll();
						all.onerror = () => reject(all.error);
						all.onsuccess = () => {
							database.close();
							resolve(all.result);
						};
					};
				},
			),
	);
