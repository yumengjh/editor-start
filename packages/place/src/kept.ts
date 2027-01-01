import type { Block, Collection, Editor, Place, Storage } from "./editor";

/** Whether it is remembered, and whether the other devices are told. */
export type Keep = "off" | "device" | "all";
export const KEEPS: readonly Keep[] = ["off", "device", "all"];

/** A place in a document that may have changed since. */
export interface Kept extends Place {
	/** Blocks before it, the nearest first: for when it is not there any more. */
	before: string[];
	/** Which block it was, of how many: for when none of those is. */
	index: number;
	of: number;
}
type Dated = Kept & { at: number };

const BEFORE = 3;
/** So many documents are remembered on this device; those read last. */
export const MOST = 200;
const DEVICE = "yueplace:read";
const ME = "yueplace:device";
const KEEP = "yueplace:keep";
export const RECORDS = "place/read";

const number = (value: unknown): value is number =>
	typeof value === "number" && Number.isFinite(value);

/** What is stored can be of another version, or broken. */
export function readKept(value: unknown): Kept | null {
	if (!value || typeof value !== "object") return null;
	const { block, part, before, index, of } = value as Record<string, unknown>;
	if (typeof block !== "string" || !number(part)) return null;
	return {
		block,
		part: Math.max(0, Math.min(1, part)),
		before: Array.isArray(before)
			? before.filter((id) => typeof id === "string")
			: [],
		index: number(index) ? index : 0,
		of: number(of) ? of : 0,
	};
}

export function describe(
	blocks: readonly Block[],
	{ block, part }: Place,
): Kept | null {
	const index = blocks.findIndex(({ id }) => id === block);
	if (index < 0) return null;
	return {
		block,
		// A block can be thousands of pixels high.
		part: Math.round(part * 1e5) / 1e5,
		before: blocks
			.slice(Math.max(0, index - BEFORE), index)
			.map(({ id }) => id)
			.reverse(),
		index,
		of: blocks.length,
	};
}

/** Where that is today. Null: this is not that document, or not all of it yet. */
export function find(blocks: readonly Block[], kept: Kept): Place | null {
	const wanted = [kept.block, ...kept.before];
	const there = new Set<string>();
	for (const { id } of blocks) if (wanted.includes(id)) there.add(id);
	if (there.has(kept.block)) return { block: kept.block, part: kept.part };
	const before = kept.before.find((id) => there.has(id));
	if (before) return { block: before, part: 1 };
	// Read from Markdown the blocks have other ids each time.
	if (!kept.of || blocks.length * 2 < kept.of) return null;
	if (blocks.length === kept.of && blocks[kept.index])
		return { block: blocks[kept.index].id, part: kept.part };
	const index = Math.floor((kept.index / kept.of) * blocks.length);
	return blocks[index] ? { block: blocks[index].id, part: 0 } : null;
}

/* ------------------------------ on this device ----------------------------- */

const readAll = ({ device }: Storage): Record<string, unknown> => {
	const all = device.get(DEVICE);
	return all && typeof all === "object" && !Array.isArray(all)
		? (all as Record<string, unknown>)
		: {};
};

export function readOwn(storage: Storage, doc: string): Dated | null {
	const value = readAll(storage)[doc];
	const kept = readKept(value);
	const { at } = (value ?? {}) as { at?: unknown };
	return kept && { ...kept, at: number(at) ? at : 0 };
}

export function writeOwn(storage: Storage, doc: string, kept: Kept | null) {
	// The one that was written last is at the end.
	const { [doc]: _, ...rest } = readAll(storage);
	const entries = Object.entries(rest).slice(-(kept ? MOST - 1 : MOST));
	storage.device.set(
		DEVICE,
		Object.fromEntries(
			kept ? [...entries, [doc, { ...kept, at: Date.now() }]] : entries,
		),
	);
}

/** This device among the others: a random name, which says nothing about it. */
export function deviceId({ device }: Storage): string {
	const known = device.get(ME);
	if (typeof known === "string" && known) return known;
	const id = Array.from(crypto.getRandomValues(new Uint8Array(8)), (byte) =>
		byte.toString(16).padStart(2, "0"),
	).join("");
	device.set(ME, id);
	return id;
}

/* ------------------------------- the setting ------------------------------- */

/** What was chosen in the editor's own settings. */
export function readKeep({ device }: Storage): Keep {
	const value = device.get(KEEP) as Keep;
	return KEEPS.includes(value) ? value : "all";
}
export const writeKeep = ({ device }: Storage, keep: Keep) =>
	device.set(KEEP, keep);

export const recordsOf = (storage: Storage, doc: string): Collection =>
	storage.collection(RECORDS, { doc });

/**
 * Takes away what is not to be kept any more: with "device" what this one told
 * the others, with "off" what it knows itself as well. Of all documents, or of
 * those that `of` says.
 */
export async function forgetPlaces(
	storage: Storage,
	keep: Keep,
	of: (doc: string) => boolean = () => true,
) {
	if (keep === "all") return;
	if (keep === "off")
		storage.device.set(
			DEVICE,
			Object.fromEntries(
				Object.entries(readAll(storage)).filter(([doc]) => !of(doc)),
			),
		);
	const me = deviceId(storage);
	for (const { doc, key, value } of await storage.records({ name: RECORDS }))
		if (key === me && value !== null && of(doc))
			await recordsOf(storage, doc).remove(me);
}

/* ------------------------------- in words ------------------------------- */

const textOf = ({ content }: Block) =>
	(content ?? [])
		.map(({ text }) => text)
		.join("")
		.trim();

/** What the hint says: under which heading it is, or how far down. */
export function sayWhere(
	{ t, getBlocks }: Pick<Editor, "t" | "getBlocks">,
	{ block, part }: Place,
): string {
	const blocks = getBlocks();
	let index = blocks.findIndex(({ id }) => id === block);
	// The end of one section is out of sight: what is read is the next one.
	if (part > 0.5 && blocks[index + 1]?.type === "heading") index++;
	// The title is above everything: it would say nothing.
	for (let i = index; i > 0; i--)
		if (blocks[i].type === "heading" && textOf(blocks[i]))
			return t("place.heading", { heading: textOf(blocks[i]) });
	const percent = Math.round((index / Math.max(1, blocks.length)) * 100);
	return t("place.percent", { percent: String(percent) });
}
