/**
 * Data out of here into a file, and back: which parts there are, what a file
 * has of them, and what would change. It shows nothing itself: the questions
 * are the application's to ask.
 * See docs/design/2026-12-28-storage.md.
 */
import { newId } from "../model/schema";
import type { Block } from "../model/types";
import type { FolioPlugin } from "../plugin";
import { canonicalJson } from "../versions/canonical";
import { manifestEntries } from "../versions/manifest";
import type { KVStore } from "../versions/store/kv";
import { StoredVersionStore } from "../versions/store/versionStore";
import {
	type Archive,
	type ArchivedDocument,
	type ArchivedVersion,
	ArchiveError,
	writeArchive,
} from "./archive";
import type { RecordPart } from "./parts";
import { type EditorStorage, idOf, NAME, type StoredRecord } from "./storage";

/**
 * - `add`: only what is not here; nothing here is changed
 * - `merge`: both; of the same thing the one that was changed later
 * - `replace`: as it is in the file; what only is here goes
 */
export type ImportMode = "add" | "merge" | "replace";

/** The application's side: where its documents are. */
export interface DocumentSource {
	list(): Promise<{ id: string; title: string }[]>;
	/** Null: there is none. */
	read(id: string): Promise<Block[] | null>;
	/** Add it or put it in place of the one that is there. */
	write(id: string, blocks: Block[], title: string): Promise<void>;
	/** For taking back an import that added it. */
	remove(id: string): Promise<void>;
	/** Where its versions are; null: it has none. */
	versions?(
		id: string,
	): Promise<{ store: KVStore; docId?: string; close?(): void } | null>;
}

/** Something else of the application's, such as its settings. As a whole. */
export interface OwnPart {
	id: string;
	/** Message key or literal text. */
	title: string;
	secret?: boolean;
	optional?: boolean;
	/** JSON. Undefined: there is nothing. */
	read(): Promise<unknown>;
	/** Check it: it comes from a file. Undefined: as if there had been nothing. */
	write(value: unknown): Promise<void>;
}

/** One thing of a `RecordSource`. */
export interface SourceRecord {
	/** The document it goes with. Default: all of them. */
	doc?: string;
	key: string;
	/** When it was changed. Not known: with `merge` the one here stays. */
	at?: number;
	/** JSON. Null, only for `write`: it goes. */
	value: unknown;
}

/**
 * Things of the application's that are not in `storage`, such as stickers in a
 * table of their own. Each is a record, so that they can be added, merged,
 * replaced and taken back like those of a plugin.
 */
export interface RecordSource {
	/** "app/stickers". Also the id of its part. It is in files, so it stays. */
	name: string;
	/** Message key or literal text. */
	title: string;
	/** Keys and passwords: only into a file with a password. */
	secret?: boolean;
	/** Few want it: not chosen at first. */
	optional?: boolean;
	read(): Promise<SourceRecord[]>;
	/**
	 * Only those that are to be others than now. Check them: they come from a
	 * file. When it fails halfway, it is called again with how they were.
	 */
	write(records: SourceRecord[]): Promise<void>;
}

export interface TransferOptions {
	storage: EditorStorage;
	/** Those that say what they keep (`data`). */
	plugins?: readonly FolioPlugin[];
	documents?: DocumentSource;
	/** What cannot be taken apart, such as settings. */
	own?: readonly OwnPart[];
	/** What the application keeps elsewhere than in `storage`, one by one. */
	records?: readonly RecordSource[];
	/** For the names of the parts, such as `editor.t`. */
	t?(key: string): string;
}

/** The ids of the two parts that are of the documents themselves. */
export const TEXT = "document/text";
export const VERSIONS = "document/versions";

export interface PartInfo {
	id: string;
	title: string;
	/** Documents, versions or records. */
	count: number;
	/** Keys: only into a file with a password. */
	secret: boolean;
	/** Whether to choose it at first. */
	chosen: boolean;
	/** False: no plugin here knows it. It can go in and out all the same. */
	known: boolean;
}

/** What an import would do with a part, or did. */
export interface Difference {
	/** Not here. */
	added: number;
	/** Here in another state; with `merge`: and changed later in the file. */
	changed: number;
	/** Stays as it is here: the same, or later than in the file. */
	kept: number;
	/** Only here: `replace` takes it away. */
	removed: number;
}

export interface FoundPart extends PartInfo {
	/** What can be done with it, the first one being the safest. */
	modes: ImportMode[];
	/** What each of them would do. */
	would: Partial<Record<ImportMode, Difference>>;
}

export interface FoundDocument {
	id: string;
	title: string;
	/** The file has its text, and not only what belongs to it. */
	hasText: boolean;
	/** Compared with the one here that it would go to. */
	here: "none" | "same" | "different";
}

export interface ImportChoice {
	/** By the id of the part. What is not there is left alone. */
	parts: Record<string, ImportMode>;
	/**
	 * Where a document of the file goes: the id it has here, default the same;
	 * a new one (`copyId()`) makes a copy; null: nowhere, with all that belongs
	 * to it.
	 */
	documents?: Record<string, string | null>;
}

export interface Imported {
	parts: Record<string, Difference>;
	/** Puts everything back, but for added versions: they stay in the history. */
	undo(): Promise<void>;
}

export const copyId = newId;

interface Plan {
	write: StoredRecord[];
	difference: Difference;
}
interface Group extends Omit<PartInfo, "count"> {
	records: StoredRecord[];
}

const nothing = (): Difference => ({
	added: 0,
	changed: 0,
	kept: 0,
	removed: 0,
});
const same = (a: unknown, b: unknown) => canonicalJson(a) === canonicalJson(b);

export function createTransfer({
	storage,
	plugins = [],
	documents,
	own = [],
	records: sources = [],
	t = (key) => key,
}: TransferOptions) {
	for (const { name } of sources)
		if (!NAME.test(name))
			throw new Error(`Folio: "${name}" is no name like "app/things"`);
	const declared: RecordPart[] = [
		...sources.map(({ name, title, secret, optional }) => ({
			id: name,
			title,
			secret,
			optional,
			records: [{ name }],
		})),
		...plugins.flatMap(({ data = [] }) => data),
	];

	/** All there are, of the plugins and of the application. */
	async function readRecords(): Promise<StoredRecord[]> {
		const found = await storage.records({ secrets: true });
		for (const { name, secret, read } of sources)
			for (const { doc = "", key, at = 0, value } of await read())
				found.push({
					name,
					doc,
					key,
					at,
					value,
					...(secret ? { secret: true as const } : null),
				});
		return found;
	}

	/** By the plugins that are here, whatever a file says that it is. */
	function partOf(record: StoredRecord): RecordPart | undefined {
		return declared.find(({ records }) =>
			records.some(
				({ name, keys }) =>
					name === record.name &&
					(!keys || keys.some((start) => record.key.startsWith(start))),
			),
		);
	}
	function groupsOf(
		records: readonly StoredRecord[],
		titles: Archive["titles"] = {},
	): Map<string, Group> {
		const groups = new Map<string, Group>();
		// In the order that the plugins have them in.
		for (const { id, title, secret = false, optional } of declared)
			groups.set(id, {
				id,
				title: t(title),
				secret,
				chosen: !secret && !optional,
				known: true,
				records: [],
			});
		for (const record of records) {
			const part = partOf(record);
			const [plugin] = record.name.split("/");
			// A secret stays one, also where the part does not say so.
			const id =
				part && (part.secret || !record.secret)
					? part.id
					: `${plugin}/${record.secret ? "other-keys" : "other"}`;
			const group = groups.get(id) ?? {
				id,
				title: titles[id] ?? plugin,
				secret: Boolean(record.secret),
				chosen: !record.secret,
				known: false,
				records: [],
			};
			group.records.push(record);
			groups.set(id, group);
		}
		for (const [id, { records }] of groups)
			if (!records.length) groups.delete(id);
		return groups;
	}

	/* ------------------------------- versions ------------------------------ */

	async function withVersions<T>(
		id: string,
		run: (versions: StoredVersionStore, docId: string) => Promise<T>,
	): Promise<T | null> {
		const found = await documents?.versions?.(id);
		if (!found) return null;
		try {
			const versions = new StoredVersionStore(found.store, {
				capture: () => ({ blocks: [] }),
			});
			return await run(versions, found.docId ?? id);
		} finally {
			found.close?.();
		}
	}
	const readVersions = (id: string, blocks: Archive["blocks"]) =>
		withVersions(id, async (versions, docId) => {
			const all = await versions.list(docId);
			const { roots, store } = await versions.loadManifests(
				all.map((info) => info.id),
			);
			const list = all.map((version, i): ArchivedVersion => {
				const { docId: _, root: __, frontier: ___, ...info } = version;
				return {
					info,
					blocks: [...manifestEntries(store, roots[i])].map((entry) => [
						entry.id,
						entry.hash,
					]),
				};
			});
			const hashes = new Set(
				list.flatMap((each) => each.blocks.map(([, hash]) => hash)),
			);
			for (const [hash, block] of await versions.blocks([...hashes]))
				blocks[hash] = block;
			return list;
		});
	/** A version is there once in a store, so a copy's are others. */
	const versionId = (id: string, from: string, to: string) =>
		from === to ? id : `${id}.${to}`;

	/* -------------------------------- planning ------------------------------- */

	const targetOf = (choice: ImportChoice["documents"], id: string) =>
		choice && Object.hasOwn(choice, id) ? choice[id] : id;

	/** What to write so that a part is as wanted. */
	function planOf(
		group: Group,
		mode: ImportMode,
		here: ReadonlyMap<string, StoredRecord>,
		choice: ImportChoice["documents"],
		archive: Archive,
	): Plan {
		const difference = nothing();
		const write: StoredRecord[] = [];
		const wanted = new Set<string>();
		/** The documents it is about, and "" for what belongs to none. */
		const docs = new Set<string>();
		for (const { id } of archive.documents) {
			const to = targetOf(choice, id);
			if (to) docs.add(to);
		}
		for (const each of group.records) {
			const doc = each.doc && targetOf(choice, each.doc);
			if (doc === null) continue;
			const secret = group.secret || each.secret;
			const record: StoredRecord = {
				...each,
				doc,
				...(secret ? { secret: true as const } : null),
			};
			const id = idOf(record);
			const old = here.get(id);
			docs.add(doc);
			wanted.add(id);
			if (!old) {
				difference.added++;
				write.push(record);
			} else if (
				mode === "add" ||
				same(old.value, record.value) ||
				// Of the same time, or of none, nothing says that the other one counts.
				(mode === "merge" && record.at <= old.at)
			)
				difference.kept++;
			else {
				difference.changed++;
				// Later than what is here, or others would keep theirs.
				write.push({ ...record, at: Math.max(record.at, old.at + 1) });
			}
		}
		if (mode === "replace")
			for (const [id, record] of here) {
				if (wanted.has(id) || !docs.has(record.doc)) continue;
				difference.removed++;
				write.push({
					...record,
					at: Math.max(Date.now(), record.at + 1),
					value: null,
				});
			}
		return { write, difference };
	}

	async function stateOf(archive: Archive) {
		const groups = groupsOf(archive.records, archive.titles);
		const here = groupsOf(await readRecords());
		const byId = new Map(
			[...here].map(([id, { records }]) => [
				id,
				new Map(records.map((record) => [idOf(record), record])),
			]),
		);
		return {
			groups,
			plan: (group: Group, mode: ImportMode, to: ImportChoice["documents"]) =>
				planOf(group, mode, byId.get(group.id) ?? new Map(), to, archive),
		};
	}

	async function textDifference(
		all: readonly ArchivedDocument[],
		mode: ImportMode,
		to: ImportChoice["documents"],
	) {
		const difference = nothing();
		const write: { id: string; from: ArchivedDocument; old: Block[] | null }[] =
			[];
		for (const from of all) {
			const id = targetOf(to, from.id);
			if (!id || !from.blocks) continue;
			const old = (await documents?.read(id)) ?? null;
			if (old && (mode !== "replace" || same(old, from.blocks)))
				difference.kept++;
			else {
				difference[old ? "changed" : "added"]++;
				write.push({ id, from, old });
			}
		}
		return { difference, write };
	}
	async function versionDifference(
		all: readonly ArchivedDocument[],
		to: ImportChoice["documents"],
	) {
		const difference = nothing();
		for (const { id: from, versions = [] } of all) {
			const id = targetOf(to, from);
			if (!id || !versions.length) continue;
			const known = await withVersions(id, (store, docId) => store.list(docId));
			const ids = new Set(known?.map((version) => version.id));
			for (const { info } of versions)
				difference[ids.has(versionId(info.id, from, id)) ? "kept" : "added"]++;
		}
		return difference;
	}

	const infoOf = ({ records, ...info }: Group): PartInfo => ({
		...info,
		count: records.length,
	});
	const ownInfo = ({ id, title, secret = false, optional }: OwnPart) => ({
		id,
		title: t(title),
		count: 1,
		secret,
		chosen: !secret && !optional,
		known: true,
	});
	const about = (id: string, title: string, count: number): PartInfo => ({
		id,
		title: t(title),
		count,
		secret: false,
		chosen: true,
		known: true,
	});

	return {
		/**
		 * What there is to export. `documents`: as in `pack`; what belongs to
		 * another is not counted.
		 */
		async list(choice: { documents?: readonly string[] } = {}): Promise<{
			documents: { id: string; title: string }[];
			parts: PartInfo[];
		}> {
			const wanted = choice.documents && new Set(choice.documents);
			const all = ((await documents?.list()) ?? []).filter(
				({ id }) => !wanted || wanted.has(id),
			);
			const parts: PartInfo[] = [];
			if (all.length) parts.push(about(TEXT, "transfer.text", all.length));
			let versions = 0;
			for (const { id } of all)
				versions +=
					(await withVersions(id, (store, docId) => store.list(docId)))
						?.length ?? 0;
			if (versions) parts.push(about(VERSIONS, "transfer.versions", versions));
			for (const part of own)
				if ((await part.read()) !== undefined) parts.push(ownInfo(part));
			const records = (await readRecords()).filter(
				({ doc }) => !doc || !wanted || wanted.has(doc),
			);
			parts.push(...[...groupsOf(records).values()].map(infoOf));
			return { documents: all, parts };
		},

		/**
		 * A file with what is chosen. `parts`: default those that `list` calls
		 * chosen. `documents`: default all; what belongs to another is left out.
		 */
		async pack(
			choice: {
				parts?: readonly string[];
				documents?: readonly string[];
				password?: string;
			} = {},
		): Promise<Blob> {
			const { password } = choice;
			const wanted = choice.documents && new Set(choice.documents);
			const groups = groupsOf(await readRecords());
			const isChosen = (part: { id: string; chosen: boolean }) =>
				choice.parts ? choice.parts.includes(part.id) : part.chosen;
			const chosen = [...groups.values()].filter(isChosen);
			const chosenOwn = own.filter((part) => isChosen(ownInfo(part)));
			if (!password && [...chosen, ...chosenOwn].some(({ secret }) => secret))
				throw new ArchiveError("unsealed", "Keys need a password");

			const blocks: Archive["blocks"] = {};
			const [text, versions] = [TEXT, VERSIONS].map((id) =>
				isChosen({ id, chosen: true }),
			);
			const all: ArchivedDocument[] = [];
			for (const { id, title } of (await documents?.list()) ?? []) {
				if (wanted && !wanted.has(id)) continue;
				const document: ArchivedDocument = { id, title };
				const read = text ? await documents?.read(id) : null;
				if (read) document.blocks = read;
				const kept = versions ? await readVersions(id, blocks) : null;
				if (kept?.length) document.versions = kept;
				all.push(document);
			}
			const values: Archive["own"] = {};
			for (const part of chosenOwn) {
				const value = await part.read();
				if (value !== undefined) values[part.id] = value;
			}
			return writeArchive(
				{
					at: Date.now(),
					documents: all,
					blocks,
					own: values,
					records: chosen.flatMap(({ records }) =>
						records.filter(({ doc }) => !doc || !wanted || wanted.has(doc)),
					),
					titles: Object.fromEntries(
						[...chosen, ...chosenOwn.map(ownInfo)].map(({ id, title }) => [
							id,
							title,
						]),
					),
				},
				password,
			);
		},

		/** What a file has, and what each way to import it would do. Changes nothing. */
		async inspect(
			archive: Archive,
			to?: ImportChoice["documents"],
		): Promise<{ documents: FoundDocument[]; parts: FoundPart[] }> {
			const parts: FoundPart[] = [];
			const found: FoundDocument[] = [];
			for (const { id, title, blocks } of archive.documents) {
				const target = targetOf(to, id);
				const old = target ? await documents?.read(target) : null;
				found.push({
					id,
					title,
					hasText: Boolean(blocks),
					here: !old
						? "none"
						: blocks && same(old, blocks)
							? "same"
							: "different",
				});
			}
			const texts = archive.documents.filter(({ blocks }) => blocks).length;
			if (texts && documents)
				parts.push({
					...about(TEXT, "transfer.text", texts),
					modes: ["add", "replace"],
					would: {
						add: (await textDifference(archive.documents, "add", to))
							.difference,
						replace: (await textDifference(archive.documents, "replace", to))
							.difference,
					},
				});
			const versions = archive.documents.reduce(
				(sum, each) => sum + (each.versions?.length ?? 0),
				0,
			);
			if (versions && documents?.versions)
				parts.push({
					...about(VERSIONS, "transfer.versions", versions),
					modes: ["add"],
					would: { add: await versionDifference(archive.documents, to) },
				});
			for (const part of own) {
				if (!Object.hasOwn(archive.own, part.id)) continue;
				const old = await part.read();
				const state =
					old === undefined
						? "added"
						: same(old, archive.own[part.id])
							? "kept"
							: "changed";
				parts.push({
					...ownInfo(part),
					modes: ["replace"],
					would: { replace: { ...nothing(), [state]: 1 } },
				});
			}
			const { groups, plan } = await stateOf(archive);
			for (const group of groups.values()) {
				const modes: ImportMode[] = ["merge", "add", "replace"];
				parts.push({
					...infoOf(group),
					modes,
					would: Object.fromEntries(
						modes.map((mode) => [mode, plan(group, mode, to).difference]),
					),
				});
			}
			return { documents: found, parts };
		},

		/** All that is chosen, or nothing: when a part fails the others are put back. */
		async unpack(archive: Archive, choice: ImportChoice): Promise<Imported> {
			const { parts, documents: to } = choice;
			const done: Imported["parts"] = {};
			/** The last one first. */
			const back: (() => Promise<unknown>)[] = [];
			const undo = async () => {
				for (const step of back.splice(0).reverse()) await step();
			};
			/** After something failed: one that cannot be put back does not keep the others. */
			const putBack = async () => {
				for (const step of back.splice(0).reverse())
					await step().catch((error) => console.error("[folio]", error));
			};
			// Looked at before anything is written.
			const { groups, plan } = await stateOf(archive);
			const write: StoredRecord[] = [];
			for (const [id, mode] of Object.entries(parts)) {
				const group = groups.get(id);
				if (!group) continue;
				const planned = plan(group, mode, to);
				write.push(...planned.write);
				done[id] = planned.difference;
			}
			try {
				if (parts[TEXT] && documents) {
					const planned = await textDifference(
						archive.documents,
						parts[TEXT],
						to,
					);
					for (const { id, from, old } of planned.write) {
						if (!from.blocks) continue;
						back.push(() =>
							old ? documents.write(id, old, from.title) : documents.remove(id),
						);
						await documents.write(id, from.blocks, from.title);
					}
					done[TEXT] = planned.difference;
				}
				if (parts[VERSIONS]) {
					done[VERSIONS] = await versionDifference(archive.documents, to);
					for (const { id: from, versions = [] } of archive.documents) {
						const id = targetOf(to, from);
						if (!id || !versions.length) continue;
						await withVersions(id, async (store, docId) => {
							for (const { info, blocks } of versions)
								await store.add(
									{
										...info,
										id: versionId(info.id, from, id),
										contributors: info.contributors ?? [],
										docId,
										root: "",
										frontier: new Uint8Array(),
									},
									blocks.map(([block, hash]) => ({
										...archive.blocks[hash],
										id: block,
									})),
								);
						});
					}
				}
				for (const part of own) {
					if (!parts[part.id] || !Object.hasOwn(archive.own, part.id)) continue;
					const old = await part.read();
					back.push(() => part.write(old));
					await part.write(archive.own[part.id]);
					done[part.id] = {
						...nothing(),
						[old === undefined ? "added" : "changed"]: 1,
					};
				}
				if (write.length) {
					const ids = new Set(write.map(idOf));
					const before = new Map(
						(await readRecords())
							.map((record) => [idOf(record), record] as const)
							.filter(([id]) => ids.has(id)),
					);
					const were = write.map((record) => ({
						...record,
						value: before.get(idOf(record))?.value ?? null,
						at: Math.max(Date.now(), record.at + 1),
					}));
					const names = new Set(sources.map(({ name }) => name));
					const isKept = ({ name }: StoredRecord) => !names.has(name);
					if (write.some(isKept)) {
						await storage.merge(write.filter(isKept));
						back.push(() => storage.merge(were.filter(isKept)));
					}
					for (const source of sources) {
						const of = (all: StoredRecord[]) =>
							all
								.filter(({ name }) => name === source.name)
								.map(({ doc, key, at, value }) => ({ doc, key, at, value }));
						if (!of(write).length) continue;
						// First: it may fail with some of them written.
						back.push(() => source.write(of(were)));
						await source.write(of(write));
					}
				}
			} catch (error) {
				await putBack();
				throw error;
			}
			return { parts: done, undo };
		},
	};
}
export type Transfer = ReturnType<typeof createTransfer>;
