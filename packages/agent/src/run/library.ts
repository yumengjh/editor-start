/**
 * The user's settings for the assistant on all their devices, through a
 * library of its own on their server: an item for each record, so that the
 * server can read and write them one by one.
 */
import type {
	createLibrarySync,
	LibraryItem,
	LibrarySync,
	LibrarySyncOptions,
} from "@yumg/yueditor/sync";
import {
	browserSettings,
	type Item,
	isItem,
	later,
	type SettingStore,
} from "./settings";

export interface LibrarySettingsOptions {
	/** Of `@yumg/yueditor/sync`. Given, so that only who uses it loads it. */
	createLibrarySync: typeof createLibrarySync;
	/** `state` may be the one that other libraries of the host use. */
	sync: Omit<
		LibrarySyncOptions,
		"host" | "name" | "conflicts" | "combine" | "mineWins"
	>;
	/**
	 * Where the items are on this device. Not in `sync.state`: that can be
	 * cleared to start over, and these would be lost with it.
	 */
	keep: {
		/** All of them: one that is missing counts as removed by the user. */
		load(): Promise<LibraryItem[]>;
		put(item: LibraryItem): Promise<void>;
		remove(ids: string[]): Promise<void>;
	};
	/** For the keys, which never leave this device. It is asked for no others. */
	local?: SettingStore;
}

type Props = LibraryItem["props"];

/** The server takes 512 KB, with what is around it. */
const LARGEST = 400 << 10;
const LONGEST_ID = 128;

const isSecret = ({ kind }: Item) => kind === "secret";

function itemOf({ kind, id, at, value }: Item): LibraryItem {
	const item = {
		id: `${kind}:${id}`,
		type: kind,
		props: { value, updatedAt: at },
	};
	if (item.id.length > LONGEST_ID)
		throw new Error(`The id is too long: ${item.id}`);
	const json = JSON.stringify(item);
	if (new TextEncoder().encode(json).length > LARGEST)
		throw new Error(`Too large to be synced: ${item.id}`);
	// Without what is undefined, as it comes back from the server.
	return JSON.parse(json);
}

/** Null for what this version cannot work with. */
function recordOf(item: LibraryItem | undefined): Item | null {
	if (!item) return null;
	if (!item.id.startsWith(`${item.type}:`)) return null;
	const record = {
		kind: item.type,
		id: item.id.slice(item.type.length + 1),
		at: item.props.updatedAt,
		value: item.props.value,
	};
	if (!isItem(record) || record.value === null || isSecret(record)) return null;
	return record;
}

function wins(mine: Props, theirs: Props): boolean {
	const [a, b] = [mine, theirs].map(
		({ value, updatedAt: at }) => ({ at, value }) as Item,
	);
	return later(a, b) === a;
}

const markOf = (value: unknown, at: unknown) =>
	`${at} ${JSON.stringify(value)}`;
const isSame = (a: Item, b: Item) =>
	markOf(a.value, a.at) === markOf(b.value, b.at);

export function librarySettings({
	createLibrarySync: create,
	sync: options,
	keep,
	local = browserSettings(),
}: LibrarySettingsOptions): SettingStore & { end(): void } {
	/** All there are, also those that are no records here. */
	const items = new Map<string, LibraryItem>();
	/** The `at` that listeners have of a record, also of a removed one. */
	const known = new Map<string, number>();
	const listeners = new Set<(items: Item[]) => void>();
	let sync: LibrarySync | null = null;
	let ended = false;

	/* ------------------------------- listeners ------------------------------ */

	let news: Item[] = [];
	/** Later, as the sync is in the middle of comparing; and all in one go. */
	function tell(item: Item) {
		if (news.push(item) > 1) return;
		queueMicrotask(() => {
			const all = news;
			news = [];
			for (const listener of [...listeners]) listener(all);
		});
	}

	/**
	 * Listeners go by the time: once the sync has decided, theirs has to be
	 * later than what they have, whatever it is.
	 */
	function timeFor(id: string, at: number): number {
		const time = Math.max(at, (known.get(id) ?? 0) + 1);
		known.set(id, time);
		return time;
	}

	/** An item as it is elsewhere; without `next` it was removed. */
	function take(id: string, next?: LibraryItem) {
		const before = recordOf(items.get(id));
		if (next) items.set(id, next);
		else items.delete(id);
		const after = recordOf(next);
		if (before && after && isSame(before, after)) return;
		const record =
			after ?? (before && { ...before, at: Date.now(), value: null });
		if (record) tell({ ...record, at: timeFor(id, record.at) });
	}

	/* -------------------------------- keeping ------------------------------- */

	let last: Promise<void> = Promise.resolve();
	/** One after the other, so that what is kept is what came last. */
	function queue(task: () => Promise<void>): Promise<void> {
		const run = async () => {
			if (ended) throw new Error("The settings were closed");
			await task();
		};
		last = last.then(run, run);
		return last;
	}

	/** As they are by then: a change made here can have come in between. */
	const write = (ids: string[]) =>
		queue(async () => {
			const gone = ids.filter((id) => !items.has(id));
			if (gone.length) await keep.remove(gone);
			for (const id of ids) {
				const item = items.get(id);
				if (item) await keep.put(item);
			}
		});

	/**
	 * A change made here. The sync sees it only once it is kept: else it could
	 * remember an item that is lost with the page, and take it for removed.
	 */
	async function change(record: Item, item: LibraryItem) {
		const { id } = item;
		const isOver = () => {
			const old = recordOf(items.get(id));
			return old ? later(old, record) === old : record.value === null;
		};
		if (isOver()) return;
		if (record.value === null) await keep.remove([id]);
		else await keep.put(item);
		// Something later came meanwhile, and is about to be written.
		if (isOver()) return;
		if (record.value === null) items.delete(id);
		else items.set(id, item);
		// It was removed elsewhere just now, and they were told so.
		const at = timeFor(id, record.at);
		if (at !== record.at) tell({ ...record, at });
	}

	/* --------------------------------- sync --------------------------------- */

	/**
	 * The sync merges property by property. Where one side only went back to the
	 * value from before, that gives the value of one with the time of the other:
	 * by what such a mix looks like, the record that should have won.
	 */
	const mixes = new Map<string, Props>();
	/** Of the two that are being merged. */
	let won: Props = {};
	let lost: Props = {};

	async function open() {
		for (const item of await keep.load()) {
			items.set(item.id, item);
			const record = recordOf(item);
			if (record) known.set(item.id, record.at);
		}
		if (ended) return;
		sync = create({
			...options,
			name: "agent",
			// Asked before each merge.
			mineWins(mine, theirs) {
				const isMine = wins(mine, theirs);
				[won, lost] = isMine ? [mine, theirs] : [theirs, mine];
				return isMine;
			},
			// Asked only for what both sides changed. It leaves that to `mineWins`.
			combine(name) {
				if (name === "updatedAt")
					mixes.set(markOf(lost.value, won.updatedAt), won);
			},
			host: {
				items: () => [...items.values()],
				put(item) {
					const { value, updatedAt } = item.props;
					const props = mixes.get(markOf(value, updatedAt));
					take(item.id, props ? { ...item, props } : item);
					if (props) sync?.changed();
					return write([item.id]);
				},
				remove(ids) {
					for (const id of ids) take(id);
					return write(ids);
				},
				read: async () => null,
			},
		});
	}

	let opening: Promise<void> | null = null;
	/** No sync before all is there; after a failure the next one tries again. */
	function ready(): Promise<void> {
		opening ??= open().catch((error) => {
			opening = null;
			throw error;
		});
		return opening;
	}

	return {
		async load() {
			const [kept] = await Promise.all([local.load(), ready()]);
			const records = [...items.values()].flatMap(
				(item) => recordOf(item) ?? [],
			);
			return [...records, ...kept.filter(isSecret)];
		},
		async put(record) {
			if (isSecret(record)) return local.put(record);
			const item = itemOf(record);
			await ready();
			await queue(() => change(record, item));
			sync?.changed();
		},
		subscribe(listener) {
			listeners.add(listener);
			const stop = local.subscribe?.((found) => {
				const secrets = found.filter(isSecret);
				if (secrets.length) listener(secrets);
			});
			return () => {
				listeners.delete(listener);
				stop?.();
			};
		},
		/** Stops the sync, for example when the server is disconnected. */
		end() {
			ended = true;
			sync?.destroy();
			listeners.clear();
		},
	};
}
