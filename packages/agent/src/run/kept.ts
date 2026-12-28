/**
 * What the user set for the assistant and the connections to its models, in the
 * storage of the editor. Keys are apart from the rest, as secrets: a backup or
 * a sync does not get them by accident.
 */
import type { Change, EditorStorage } from "@yumg/yueditor/storage";
import { browserKeys, isConnection } from "./connect";
import {
	browserSettings,
	type Item,
	isItem,
	type SettingStore,
} from "./settings";
import type { Connection, KeyStore } from "./types";

/** Null: of another version, or broken. */
function itemOf({ key, at, value }: Change<unknown>): Item | null {
	const cut = key.indexOf("/");
	const item = { kind: key.slice(0, cut), id: key.slice(cut + 1), at, value };
	return isItem(item) ? item : null;
}
const keyOf = ({ kind, id }: Item) => `${kind}/${id}`;

/**
 * `old`: where they were before there was a storage. They are moved the first
 * time, and taken away there only once they are here.
 */
export function storedSettings(
	storage: EditorStorage,
	old: SettingStore = browserSettings(),
): SettingStore {
	const open = storage.collection<unknown>("agent/settings");
	const secret = storage.collection<unknown>("agent/secrets", { secret: true });
	const placeOf = ({ kind }: Item) => (kind === "secret" ? secret : open);

	async function here(): Promise<Item[]> {
		const all = await Promise.all([open.all(), secret.all()]);
		return all.flat().flatMap((entry) => itemOf(entry) ?? []);
	}
	async function move(found: Item[]): Promise<Item[]> {
		const before = (await old.load()).filter(({ value }) => value !== null);
		if (!before.length) return found;
		const known = new Map(found.map((item) => [keyOf(item), item.at]));
		const missing = before.filter(
			(item) => (known.get(keyOf(item)) ?? -1) < item.at,
		);
		try {
			for (const place of [open, secret])
				await place.put(
					...missing
						.filter((item) => placeOf(item) === place)
						.map((item) => ({
							key: keyOf(item),
							value: item.value as unknown,
							at: item.at,
						})),
				);
			for (const item of before) await old.put({ ...item, value: null });
		} catch (error) {
			// They stay where they are, and are tried again the next time.
			console.error("[yueagent]", error);
		}
		return [...found, ...missing];
	}

	return {
		load: async () => move(await here()),
		put(item) {
			const place = placeOf(item);
			const { at, value } = item;
			return value === null
				? place.remove(keyOf(item))
				: place.put({ key: keyOf(item), value, at });
		},
		subscribe(listener) {
			const hear = (changes: Change<unknown>[]) => {
				const items = changes.flatMap((change) => itemOf(change) ?? []);
				if (items.length) listener(items);
			};
			const stops = [open.subscribe(hear), secret.subscribe(hear)];
			return () => {
				for (const stop of stops) stop();
			};
		},
	};
}

interface KeptConnection {
	connection: Connection;
	/** Its place in the list. */
	order: number;
}

/** `old`: as for the settings. */
export function storedKeys(
	storage: EditorStorage,
	old: KeyStore = browserKeys(),
): KeyStore {
	const kept = storage.collection<KeptConnection>("agent/connections", {
		secret: true,
		read(value) {
			const { connection, order } = (value ?? {}) as Partial<KeptConnection>;
			return isConnection(connection)
				? { connection, order: Number(order) || 0 }
				: null;
		},
	});
	/** As they are there, as far as it is known here. */
	let known = new Map<string, string>();
	/** Only until the page is closed. */
	let forgotten: Connection[] = [];
	let last: Promise<unknown> = Promise.resolve();

	const textOf = (value: KeptConnection) => JSON.stringify(value);
	async function load(): Promise<Connection[]> {
		const all = (await kept.all())
			.map(({ value }) => value)
			.sort((a, b) => a.order - b.order);
		known = new Map(all.map((each) => [each.connection.id, textOf(each)]));
		return all.map(({ connection }) => connection);
	}
	/** Only what is another one: two tabs do not undo what the other did. */
	async function save(connections: Connection[]) {
		const next = new Map<string, KeptConnection>();
		connections.forEach((connection, order) => {
			if (isConnection(connection) && !connection.forget)
				next.set(connection.id, { connection, order });
		});
		const changed = [...next].filter(
			([id, value]) => known.get(id) !== textOf(value),
		);
		const gone = [...known.keys()].filter((id) => !next.has(id));
		await kept.put(...changed.map(([key, value]) => ({ key, value })));
		await kept.remove(...gone);
		known = new Map([...next].map(([id, value]) => [id, textOf(value)]));
	}
	async function read(): Promise<Connection[]> {
		const here = await load();
		const ids = new Set(here.map(({ id }) => id));
		const before = await old.read();
		const all = [...here, ...before.filter(({ id }) => !ids.has(id))];
		if (before.length)
			try {
				await save(all);
				await old.write([]);
			} catch (error) {
				console.error("[yueagent]", error);
			}
		return [...all, ...forgotten];
	}
	/** One after the other: each goes by what the one before it has left. */
	const inTurn = <T>(task: () => Promise<T>): Promise<T> => {
		const done = last.then(task, task);
		last = done.catch(() => {});
		return done;
	};
	return {
		read: () => inTurn(read),
		write(connections) {
			forgotten = connections.filter(({ forget }) => forget);
			return inTurn(() => save(connections));
		},
		subscribe: (listener) => kept.subscribe(() => listener()),
	};
}
