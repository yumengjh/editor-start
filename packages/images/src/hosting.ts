import { type Bytes, nameOf, readDataUrl, withoutPlace } from "./bytes";
import {
	type Field,
	HostingError,
	type ImageProvider,
	type Settings,
} from "./types";

/** The parts of the editor's storage that are used here. */
export interface Records<T> {
	all(): Promise<{ key: string; value: T }[]>;
	put(...entries: { key: string; value: T }[]): Promise<void>;
	remove(...keys: string[]): Promise<void>;
	subscribe(listener: () => void): () => void;
}
export interface Storage {
	collection<T>(
		name: string,
		options?: { doc?: string; secret?: boolean },
	): Records<T>;
}

/** The key under which it says who is used; else a provider's id. */
const USE = "use";
/** A dot: enough to see whether all of it works. */
const TRIAL =
	"data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";
const PUT_MS = 120_000;
/** GitHub's pages are made anew first, which takes about a minute. */
const READ_MS = 90_000;
const PAUSE_MS = 30_000;
/** The next picture would fail in the same way. */
const FOR_ALL = ["key", "access", "missing", "private", "network", "busy"];

export const problemOf = (error: unknown): HostingError =>
	error instanceof HostingError
		? error
		: new HostingError(
				"other",
				error instanceof Error ? error.message : String(error),
			);

const wait = (ms: number, signal?: AbortSignal) =>
	new Promise<void>((done, fail) => {
		const timer = setTimeout(done, ms);
		signal?.addEventListener("abort", () => {
			clearTimeout(timer);
			fail(new DOMException("Stopped", "AbortError"));
		});
	});

const loads = (src: string) =>
	new Promise<boolean>((done) => {
		const image = new Image();
		image.referrerPolicy = "no-referrer";
		image.onload = () => done(true);
		image.onerror = () => done(false);
		image.src = src;
	});

/** As someone else would see it: what was sent is no proof of that. */
async function readable(address: string, signal: AbortSignal) {
	const end = Date.now() + READ_MS;
	for (let pause = 600; ; pause = Math.min(pause * 2, 12_000)) {
		if (await loads(address)) return;
		if (Date.now() + pause > end) throw new HostingError("unreadable", address);
		await wait(pause, signal);
	}
}

/** Where the pictures of all documents of one storage go, and how they get there. */
export class Hosting {
	readonly providers: readonly ImageProvider[];
	/** What is kept is known. */
	readonly ready: Promise<void>;
	private open: Records<string | Record<string, string>>;
	private secret: Records<Record<string, string>>;
	private used = "";
	private values = new Map<string, Record<string, string>>();
	private secrets = new Map<string, Record<string, string>>();
	private listeners = new Set<() => void>();
	/** One after the other: two at once would be in each other's way. */
	private last: Promise<unknown> = Promise.resolve();
	private done = new Map<string, string>();
	private paused: { error: HostingError; until: number } | null = null;

	constructor(storage: Storage, providers: readonly ImageProvider[]) {
		this.providers = providers;
		this.open = storage.collection("images/settings");
		this.secret = storage.collection("images/secrets", { secret: true });
		this.ready = this.read();
		const again = () => void this.read();
		this.open.subscribe(again);
		this.secret.subscribe(again);
	}

	private async read() {
		try {
			const [open, secret] = await Promise.all([
				this.open.all(),
				this.secret.all(),
			]);
			this.used = "";
			this.values.clear();
			this.secrets.clear();
			for (const { key, value } of open)
				if (key === USE) this.used = String(value);
				else if (typeof value === "object") this.values.set(key, value);
			for (const { key, value } of secret) this.secrets.set(key, value);
		} catch (error) {
			console.error("Images: what is kept could not be read", error);
		}
		this.tell();
	}

	private tell() {
		for (const listener of [...this.listeners]) listener();
	}
	subscribe(listener: () => void): () => void {
		this.listeners.add(listener);
		return () => void this.listeners.delete(listener);
	}

	/** Whether there is something in a field that is not shown. */
	hasSecret = (provider: string, field: string) =>
		Boolean(this.secrets.get(provider)?.[field]);

	/** What is in a field at first; "" for a secret. */
	valueOf(provider: string, { key, secret, value = "" }: Field): string {
		return secret ? "" : (this.values.get(provider)?.[key] ?? value);
	}

	/** Who was chosen, also where a key is missing here: that is not synced. */
	get chosen(): ImageProvider | undefined {
		return this.providers.find(({ id }) => id === this.used);
	}

	private settingsOf(provider: ImageProvider): Settings {
		const all = {
			...this.values.get(provider.id),
			...this.secrets.get(provider.id),
		};
		return Object.fromEntries(
			provider.fields.map(({ key, value = "" }) => [key, all[key] ?? value]),
		);
	}

	/** Chosen, and all that it needs is here. */
	get isOn(): boolean {
		const { chosen } = this;
		if (!chosen) return false;
		const settings = this.settingsOf(chosen);
		return chosen.fields.every(
			({ key, optional }) => optional || settings[key],
		);
	}

	/**
	 * Tries it, with a picture of one dot, and keeps it when that can be seen.
	 * A secret that was left empty stays what it is.
	 */
	async use(id: string, typed: Settings, signal: AbortSignal) {
		const provider = this.providers.find((each) => each.id === id);
		if (!provider) throw new HostingError("other", id);
		const kept = this.settingsOf(provider);
		let settings: Settings = Object.fromEntries(
			provider.fields.map(({ key, secret }) => [
				key,
				(typed[key] ?? "").trim() || (secret ? kept[key] : ""),
			]),
		);
		const missing = provider.fields.find(
			({ key, optional }) => !optional && !settings[key],
		);
		if (missing) throw new HostingError("field", missing.key);
		settings = provider.tidy?.(settings) ?? settings;
		await provider.check?.(settings, signal);
		await this.put(provider, settings, TRIAL, signal);
		const pick = (secret: boolean) =>
			Object.fromEntries(
				provider.fields
					.filter((field) => Boolean(field.secret) === secret)
					.map(({ key }) => [key, settings[key] ?? ""]),
			);
		// The secret first: chosen without it would not work.
		await this.secret.put({ key: id, value: pick(true) });
		await this.open.put(
			{ key: id, value: pick(false) },
			{ key: USE, value: id },
		);
		this.done.clear();
		this.paused = null;
		await this.read();
	}

	/** New pictures stay in the document. What was filled in is kept for the next time. */
	async stop() {
		await this.open.put({ key: USE, value: "" });
		await this.read();
	}

	/** The user wants it tried at once. */
	retry() {
		this.paused = null;
	}

	/** The public address for a picture that is in the document as `src`. */
	async send(src: string, signal: AbortSignal): Promise<string> {
		await this.ready;
		const mine = this.last.then(async () => {
			if (signal.aborted) throw new DOMException("Stopped", "AbortError");
			const { chosen } = this;
			if (!chosen || !this.isOn) throw new HostingError("field");
			if (this.paused && Date.now() < this.paused.until)
				throw this.paused.error;
			try {
				return await this.put(chosen, this.settingsOf(chosen), src, signal);
			} catch (error) {
				const problem = problemOf(error);
				if (!signal.aborted && FOR_ALL.includes(problem.problem))
					this.paused = { error: problem, until: Date.now() + PAUSE_MS };
				throw error;
			}
		});
		this.last = mine.catch(() => {});
		return mine;
	}

	private async put(
		provider: ImageProvider,
		settings: Settings,
		src: string,
		signal: AbortSignal,
	): Promise<string> {
		const { type, bytes: all } = readDataUrl(src);
		const bytes: Bytes = withoutPlace(all);
		const name = await nameOf(type, bytes);
		const known = this.done.get(name);
		if (known) return known;
		const ending = new AbortController();
		const timer = setTimeout(() => ending.abort(), PUT_MS);
		const stop = () => ending.abort();
		signal.addEventListener("abort", stop);
		let address: string;
		try {
			address = await provider.put(
				{ name, type, bytes },
				settings,
				ending.signal,
			);
		} catch (error) {
			// It took too long; nobody stopped it.
			if (ending.signal.aborted && !signal.aborted)
				throw new HostingError("network");
			throw error;
		} finally {
			clearTimeout(timer);
			signal.removeEventListener("abort", stop);
		}
		await readable(address, signal);
		this.done.set(name, address);
		return address;
	}
}
