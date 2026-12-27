import type { SlashItem } from "../../blocks/registry";

/**
 * What the "+" panel remembers on this device, whichever document is open: the
 * tab it was left on, and what was inserted last.
 */
export const INSERT_TABS = ["frequent", "structure", "content"] as const;
export type InsertTab = (typeof INSERT_TABS)[number];

const KEY = "folio:insert";
/** Two rows of four. */
const FREQUENT = 8;
/** Before anything was inserted. Those not offered are left out. */
const FIRST = ["image", "table", "todo", "code"];

interface Kept {
	tab: InsertTab;
	recent: string[];
}

let kept: Kept | null = null;

function read(): Kept {
	if (kept) return kept;
	kept = { tab: "frequent", recent: [] };
	try {
		const saved = JSON.parse(
			globalThis.localStorage?.getItem(KEY) ?? "null",
		) as Partial<Kept> | null;
		if (saved?.tab && INSERT_TABS.includes(saved.tab)) kept.tab = saved.tab;
		if (Array.isArray(saved?.recent))
			kept.recent = saved.recent.filter((id) => typeof id === "string");
	} catch {
		// Not readable: as if nothing had been kept.
	}
	return kept;
}

function write(next: Partial<Kept>) {
	kept = { ...read(), ...next };
	try {
		globalThis.localStorage?.setItem(KEY, JSON.stringify(kept));
	} catch {
		// Storage may be off or full: it lasts until the page is closed.
	}
}

export const insertTab = (): InsertTab => read().tab;
export const keepInsertTab = (tab: InsertTab) => write({ tab });
export const noteInsert = (id: string) =>
	write({
		recent: [id, ...read().recent.filter((each) => each !== id)].slice(
			0,
			FREQUENT,
		),
	});

/** Those inserted last, then what orders the document, then the usual ones. */
export function frequentOf(items: readonly SlashItem[]): SlashItem[] {
	const byId = new Map(items.map((item) => [item.id, item]));
	const ids = new Set([
		...read().recent,
		...items.filter((item) => item.group === "structure").map(({ id }) => id),
		...FIRST,
		...byId.keys(),
	]);
	return [...ids].flatMap((id) => byId.get(id) ?? []).slice(0, FREQUENT);
}
