import {
	createAgent,
	type KeyStore,
	type Mark,
	type Run,
} from "../../packages/agent/src/index";
import { storedMarks, storedRuns } from "../../packages/agent/src/kept";
import { browserStorage } from "../../packages/folio/src/storage";
import type { Locale } from "../i18n/routing";

/** Which document it is: the `storageKey` of the editor. */
const DOC = "folio";
/** Where all of it was before the editor had a storage. */
const OLD = {
	marks: "folio-marks",
	talks: "folio-talks",
	keys: "folio-connections",
};

/** How much is shown beside the text: a choice of this browser. */
export type Shown = "all" | "current";
export function readShown(name: "cards" | "lines", first: Shown): Shown {
	try {
		const found = localStorage.getItem(`folio-${name}`);
		return found === "all" || found === "current" ? found : first;
	} catch {
		return first;
	}
}
export function keepShown(name: "cards" | "lines", shown: Shown) {
	keep(name, shown);
}
/** Whether what the visitor writes is marked while changes are shown. */
export function readOwn() {
	try {
		return localStorage.getItem("folio-own") !== "no";
	} catch {
		return true;
	}
}
export const keepOwn = (own: boolean) => keep("own", own ? "yes" : "no");
function keep(name: string, value: string) {
	try {
		localStorage.setItem(`folio-${name}`, value);
	} catch {
		// It holds until the page closes.
	}
}

function old<T>(name: string): T[] {
	try {
		const found = JSON.parse(localStorage.getItem(name) ?? "[]");
		return Array.isArray(found) ? found : [];
	} catch {
		return [];
	}
}
/** Once, and taken away there only when it is here. */
async function move<T>(name: string, put: (all: T[]) => unknown) {
	const all = old<T>(name);
	if (!all.length) return;
	try {
		await put(all);
		localStorage.removeItem(name);
	} catch (error) {
		console.error("[demo]", error);
	}
}

/**
 * The assistant of the demo. Until a visitor gives a key of their own it is a
 * model that answers on this page: nothing costs anything or is sent.
 */
export function demoAgent(locale: Locale) {
	const storage = browserStorage();
	const marks = storedMarks(storage);
	const runs = storedRuns(storage);
	let store: Promise<KeyStore> | undefined;
	/** Only once the conversation is wanted. */
	const keys = async (): Promise<KeyStore> => {
		const [{ browserKeys }, { storedKeys }, { PRETEND, PRETEND_EN, pretend }] =
			await Promise.all([
				import("../../packages/agent/src/run/connect"),
				import("../../packages/agent/src/run/kept"),
				import("./trial/pretend"),
			]);
		pretend();
		const own = storedKeys(storage, browserKeys(OLD.keys));
		const first = locale === "en" ? PRETEND_EN : PRETEND;
		return {
			read: async () => [
				first,
				...(await own.read()).filter(({ id }) => id !== first.id),
			],
			write: (all) => own.write(all.filter(({ id }) => id !== first.id)),
			subscribe: own.subscribe,
		};
	};
	const opened = () => {
		store ??= keys();
		return store;
	};
	return createAgent({
		lines: readShown("lines", "current"),
		store: {
			...marks,
			async load(doc) {
				if (doc === DOC)
					await move<Mark>(OLD.marks, (all) => marks.put(doc, all));
				return marks.load(doc);
			},
		},
		chat: {
			keys: {
				read: async () => (await opened()).read(),
				write: async (all) => (await opened()).write(all),
				subscribe(listener) {
					let stop: (() => void) | undefined;
					let over = false;
					void opened().then((all) => {
						if (!over) stop = all.subscribe?.(listener);
					});
					return () => {
						over = true;
						stop?.();
					};
				},
			},
			runs: {
				...runs,
				async load(doc) {
					if (doc === DOC)
						await move<Run>(OLD.talks, (all) =>
							Promise.all(all.map((run) => runs.put(doc, run))),
						);
					return runs.load(doc);
				},
			},
		},
	});
}
