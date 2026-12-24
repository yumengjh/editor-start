import {
	addressOf,
	check,
	fetcherOf,
	HttpError,
	headersOf,
	requestAt,
	type ServerOptions,
} from "./request";

/** Names in one request; the server takes no more. */
const MAX_NAMES = 1000;
/** Transfers at the same time. */
const AT_ONCE = 4;
/** The server keeps what nobody names for days: asked again long before. */
const KNOWN_MS = 60 * 60 * 1000;

/** From a storage of its own, not from the server. */
class StorageError extends HttpError {
	constructor(readonly answer: number) {
		super(502, "storage", `HTTP ${answer}`);
	}
}

interface Link {
	name: string;
	/** From where the server is mounted, or a complete one: that is elsewhere, and gets no headers. */
	url: string;
}

interface Waiting {
	name: string;
	resolve(link: Link | null): void;
	reject(error: unknown): void;
}

/** Asks for many names in one request: all that come before the last one is on its way. */
function together(ask: (names: string[]) => Promise<Link[]>) {
	const waiting: Waiting[] = [];
	const send = async () => {
		const batch = waiting.splice(0, MAX_NAMES);
		if (waiting.length) void send();
		try {
			const names = [...new Set(batch.map((each) => each.name))];
			const links = new Map((await ask(names)).map((l) => [l.name, l]));
			for (const { name, resolve } of batch) resolve(links.get(name) ?? null);
		} catch (error) {
			for (const { reject } of batch) reject(error);
		}
	};
	return (name: string) =>
		new Promise<Link | null>((resolve, reject) => {
			waiting.push({ name, resolve, reject });
			if (waiting.length === 1) setTimeout(send);
		});
}

/**
 * Large files on the server, by name (blobs/v1): on its disk, or in a storage
 * of its own that they are sent to and fetched from directly.
 */
export class BlobClient {
	private readonly known = new Map<string, number>();
	private readonly sending = new Map<string, Promise<void>>();
	private readonly turns: (() => void)[] = [];
	private busy = 0;
	private readonly missing: (name: string) => Promise<Link | null>;
	private readonly link: (name: string) => Promise<Link | null>;
	private readonly confirm: (name: string) => Promise<Link | null>;

	constructor(private readonly options: ServerOptions) {
		const post = <T>(path: string, names: string[]) =>
			requestAt<T>(options, "POST", `blobs/${path}`, { names });
		this.missing = together(
			async (names) =>
				(await post<{ missing: Link[] }>("check", names)).missing,
		);
		this.link = together(
			async (names) => (await post<{ links: Link[] }>("links", names)).links,
		);
		this.confirm = together(async (names) => {
			const { missing } = await post<{ missing: string[] }>("stored", names);
			return missing.map((name) => ({ name, url: "" }));
		});
	}

	/** Make sure that the server has it. `body` is only made when it does not. */
	put(name: string, body: () => Promise<Uint8Array<ArrayBuffer>>) {
		if (Date.now() - (this.known.get(name) ?? 0) < KNOWN_MS)
			return Promise.resolve();
		let sending = this.sending.get(name);
		if (!sending) {
			sending = this.send(name, body).finally(() => this.sending.delete(name));
			this.sending.set(name, sending);
		}
		return sending;
	}

	private async send(
		name: string,
		body: () => Promise<Uint8Array<ArrayBuffer>>,
	) {
		const link = await this.missing(name);
		if (link) {
			await this.inTurn(async () => {
				await this.fetch(link.url, "PUT", await body());
			});
			if (elsewhere(link.url) && (await this.confirm(name)))
				throw new HttpError(502, "blob-missing", "A file did not arrive");
		}
		this.known.set(name, Date.now());
	}

	async get(name: string): Promise<Uint8Array<ArrayBuffer>> {
		const link = await this.link(name);
		if (!link)
			throw new HttpError(404, "blob-missing", "The server lost a file");
		return this.inTurn(async () => {
			try {
				const response = await this.fetch(link.url, "GET");
				return new Uint8Array(await response.arrayBuffer());
			} catch (error) {
				// The storage lost it. The server only learns that when it looks, and
				// then takes the file again from a device that has it.
				if (
					error instanceof StorageError &&
					error.answer === 404 &&
					(await this.confirm(name))
				)
					throw new HttpError(404, "blob-missing", "The storage lost a file");
				throw error;
			}
		});
	}

	private async fetch(
		url: string,
		method: "GET" | "PUT",
		body?: Uint8Array<ArrayBuffer>,
	) {
		const other = elsewhere(url);
		const response = await fetcherOf(this.options)(
			other ? url : addressOf(this.options, url),
			{
				method,
				body,
				// A signed address has all it needs, and must not get the user's key.
				headers: other ? undefined : await headersOf(this.options),
			},
		);
		// Such as an address that waited too long for its turn: with a new one later.
		if (!response.ok && other) throw new StorageError(response.status);
		if (!response.ok) check(response, await response.text());
		return response;
	}

	private async inTurn<T>(run: () => Promise<T>): Promise<T> {
		if (this.busy >= AT_ONCE)
			await new Promise<void>((resolve) => this.turns.push(resolve));
		else this.busy++;
		try {
			return await run();
		} finally {
			const next = this.turns.shift();
			if (next) next();
			else this.busy--;
		}
	}
}

const elsewhere = (url: string) => /^https?:\/\//i.test(url);
