import {
	createAgent,
	type KeyStore,
	type Mark,
	type Run,
} from "../../packages/agent/src/index";
import type { Locale } from "../i18n/routing";

/** What is kept in this browser, beside the document (`storageKey`). */
const DOC = "folio";
const MARKS = "folio-marks";
const RUNS = "folio-talks";
const KEYS = "folio-connections";
/** So much of what was said is kept. */
const LAST = 30;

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

function load<T>(name: string): T[] {
	try {
		const found = JSON.parse(localStorage.getItem(name) ?? "[]");
		return Array.isArray(found) ? found : [];
	} catch {
		return [];
	}
}
function save(name: string, all: unknown[]) {
	try {
		localStorage.setItem(name, JSON.stringify(all));
	} catch {
		// Without room, or not allowed: it stays until the page is closed.
	}
}

/**
 * The assistant of the demo. Until a visitor gives a key of their own it is a
 * model that answers on this page: nothing costs anything or is sent.
 */
export function demoAgent(locale: Locale) {
	let store: Promise<KeyStore> | undefined;
	/** Only once the conversation is wanted. */
	const keys = async (): Promise<KeyStore> => {
		const [{ browserKeys }, { PRETEND, PRETEND_EN, pretend }] =
			await Promise.all([
				import("../../packages/agent/src/run/connect"),
				import("./trial/pretend"),
			]);
		pretend();
		const own = browserKeys(KEYS);
		const first = locale === "en" ? PRETEND_EN : PRETEND;
		return {
			read: async () => [
				first,
				...(await own.read()).filter(({ id }) => id !== first.id),
			],
			write: (all) => own.write(all.filter(({ id }) => id !== first.id)),
		};
	};
	const opened = () => {
		store ??= keys();
		return store;
	};
	return createAgent({
		doc: DOC,
		lines: readShown("lines", "current"),
		store: {
			load: () => load<Mark>(MARKS),
			put(_, marks) {
				const ids = new Set(marks.map(({ id }) => id));
				save(MARKS, [
					...load<Mark>(MARKS).filter(({ id }) => !ids.has(id)),
					...marks,
				]);
			},
			remove(_, ids) {
				save(
					MARKS,
					load<Mark>(MARKS).filter(({ id }) => !ids.includes(id)),
				);
			},
		},
		chat: {
			keys: {
				read: async () => (await opened()).read(),
				write: async (all) => (await opened()).write(all),
			},
			runs: {
				load: () => load<Run>(RUNS),
				put: (_, run) => save(RUNS, [...load<Run>(RUNS), run].slice(-LAST)),
				remove: (_, ids) =>
					save(
						RUNS,
						load<Run>(RUNS).filter(({ id }) => !ids.includes(id)),
					),
			},
		},
	});
}
