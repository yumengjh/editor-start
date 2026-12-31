/** Which pictures are still used, by all that is kept: the documents, their versions, the records. */

/** Where versions are kept: the parts of the editor's `KVStore` that are used here. */
interface Versions {
	transaction<T>(
		stores: readonly "blocks"[],
		mode: "readonly",
		run: (tx: {
			keys(store: "blocks"): Promise<string[]>;
			get<V>(store: "blocks", key: string): Promise<V | undefined>;
		}) => Promise<T>,
	): Promise<T>;
}

/**
 * All documents, also those that can still be brought back. The editor's
 * `DocumentSource` for exports has the same form.
 */
export interface Documents {
	/**
	 * Before anything is removed: what other devices wrote is here, or a
	 * rejection with words for the user. Meanwhile what is known is shown.
	 */
	ready?(): Promise<void>;
	list(): Promise<{ id: string; title: string }[]>;
	/** Null or a rejection: it could not be read, and then nothing is cleaned up. */
	read(id: string): Promise<unknown>;
	/** Where its versions are; null: it has none. */
	versions?(id: string): Promise<{
		// The editor's store takes more than is asked of it here.
		store: { transaction: (...args: never[]) => Promise<unknown> };
		close?(): void;
	} | null>;
}

/** One of them could not be read: what is in it is not known. */
export class UnreadDocument extends Error {
	constructor(
		readonly title: string,
		cause?: unknown,
	) {
		super(`Images: "${title}" could not be read`, { cause });
		this.name = "UnreadDocument";
	}
}

/** Which documents there are is not known, such as before a sync; `message` is the app's own. */
export class UnlistedDocuments extends Error {
	constructor(cause: unknown) {
		super(cause instanceof Error ? cause.message : String(cause), { cause });
		this.name = "UnlistedDocuments";
	}
}

/**
 * What names a picture wherever it is served from: 32 signs of the hash of its
 * content, before the ending.
 */
const MARK = /[0-9a-f]{32}(?=\.[a-z0-9]+)/gi;
export const markOf = (name: string) =>
	name.match(MARK)?.[0].toLowerCase() ?? "";

/** The marks in whatever JSON can hold, wherever they stand. */
export function marksIn(value: unknown, found = new Set<string>()) {
	const left: unknown[] = [value];
	while (left.length) {
		const next = left.pop();
		if (typeof next === "string") {
			// The bytes of a picture name none, and there are many of them.
			if (!next.startsWith("data:"))
				for (const mark of next.match(MARK) ?? [])
					found.add(mark.toLowerCase());
		} else if (next && typeof next === "object")
			for (const [key, each] of Object.entries(next)) left.push(key, each);
	}
	return found;
}

export interface Usage {
	/** The titles of the documents that have it, by mark. */
	documents: Map<string, string[]>;
	/** Only in an earlier version, or in what plugins keep. */
	others: Set<string>;
}

const AT_ONCE = 200;

export async function usageOf(
	documents: Documents,
	/** What else is kept, such as suggestions that were not decided on. */
	records: readonly unknown[],
	/** Seen in an open editor: undo may bring it back. */
	seen: Iterable<string>,
	{ isFinal = true } = {},
): Promise<Usage> {
	const usage: Usage = { documents: new Map(), others: new Set(seen) };
	for (const record of records) marksIn(record, usage.others);
	/** Named by their content, so the same in every store: each is read once. */
	const read = new Set<string>();
	const list = async () => {
		if (isFinal) await documents.ready?.();
		return documents.list();
	};
	const all = await list().catch((error: unknown) => {
		throw new UnlistedDocuments(error);
	});
	for (const { id, title } of all) {
		try {
			const content = await documents.read(id);
			if (content === null || content === undefined)
				throw new Error("There is no such document");
			for (const mark of marksIn(content))
				usage.documents.set(mark, [
					...(usage.documents.get(mark) ?? []),
					title,
				]);
			const versions = await documents.versions?.(id);
			if (!versions) continue;
			try {
				await readVersions(versions.store as Versions, read, usage.others);
			} finally {
				versions.close?.();
			}
		} catch (error) {
			throw new UnreadDocument(title, error);
		}
	}
	return usage;
}

async function readVersions(
	store: Versions,
	read: Set<string>,
	found: Set<string>,
) {
	const keys = await store.transaction(["blocks"], "readonly", (tx) =>
		tx.keys("blocks"),
	);
	const fresh = keys.filter((key) => !read.has(key));
	for (let at = 0; at < fresh.length; at += AT_ONCE) {
		const part = fresh.slice(at, at + AT_ONCE);
		const blocks = await store.transaction(["blocks"], "readonly", (tx) =>
			Promise.all(part.map((key) => tx.get("blocks", key))),
		);
		for (const block of blocks) marksIn(block, found);
		for (const key of part) read.add(key);
	}
}
