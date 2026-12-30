import { type Bytes, nameOf, readDataUrl, withoutPlace } from "./bytes";
import { shrink } from "./shrink";
import {
	type Field,
	HostingError,
	type ImageProvider,
	type Settings,
	type StoredPicture,
} from "./types";
import { markOf } from "./usage";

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
	/** All that is kept, to see which pictures it names. */
	records?(): Promise<{ name: string; value: unknown }[]>;
}

/** How far a picture is on its way. */
export type Way =
	/** Others go first, or it is made smaller. */
	| { at: "waiting" }
	/** `done` from 0 to 1, where that is known. */
	| { at: "sending"; done?: number }
	/** It is there; whether others can see it is looked at. */
	| { at: "checking" };

/** What was removed together, to bring it back. */
export interface Cleaning {
	place: string;
	pictures: (Pick<StoredPicture, "name" | "size" | "id"> & {
		/** Missing in what an earlier version wrote. */
		address?: string;
	})[];
	/** It was begun, and nobody knows whether it got there: see `resume`. */
	pending?: true;
}

export type Found = StoredPicture & {
	/** When it was sent from here; undefined: it was not, or nobody knows. */
	sentAt?: number;
};

/**
 * What was there the last time, so that there is something to see at once. Small,
 * as it is synced like all that is kept: an address is `before`, the name, `after`.
 */
interface Seen {
	before: string;
	after: string;
	files: [name: string, size: number, id: string][];
}

/** For a row in an app's settings. */
export interface PlaceState {
	/** "GitHub"; undefined: pictures stay in the document. */
	name?: string;
	/** One can look at what is there. */
	canManage: boolean;
	/** As of the last look; undefined: nobody looked yet. */
	count?: number;
	size?: number;
}

/** How far a removal is. */
export type Step = "checking" | "removing";

/** The key under which it says who is used; else a provider's id. */
const USE = "use";
/** "off": pictures are sent as they are. */
const SHRINK = "shrink";
/** A dot: enough to see whether all of it works. */
const TRIAL =
	"data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";
const PUT_MS = 120_000;
/** GitHub's pages are made anew first, which takes about a minute. */
const READ_MS = 90_000;
const PAUSE_MS = 30_000;
/** For how long it is not asked again whether a picture is there. */
const KNOWN_MS = 24 * 3600_000;
const REMOVE_MS = 90_000;
/** For how long a service may still show what is gone from it. */
const LAG_MS = 10 * 60_000;
/** About 3 MB of addresses are 300 KB so; more is only asked for anew each time. */
const MOST_SEEN = 3000;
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
	private done = new Map<string, { address: string; until: number }>();
	/** What was sent from here, by place and name, and when: only that is cleaned up. */
	private sent: Records<number>;
	private cleaned: Records<Cleaning>;
	/** Pictures are made smaller before they are sent. */
	shrinks = true;
	private seenThere: Records<Seen>;
	private seenIn = new Map<string, Seen>();
	/** The same object until something changes. */
	state: PlaceState = { canManage: false };
	/** While pictures are removed or brought back, also from a page that was left. */
	working: Promise<unknown> | null = null;
	private paused: { error: HostingError; until: number } | null = null;

	constructor(storage: Storage, providers: readonly ImageProvider[]) {
		this.providers = providers;
		this.open = storage.collection("images/settings");
		this.secret = storage.collection("images/secrets", { secret: true });
		this.sent = storage.collection("images/sent");
		this.cleaned = storage.collection("images/cleaned");
		this.seenThere = storage.collection("images/seen");
		// Another page or device removed some: they have to be sent again.
		this.cleaned.subscribe(() => this.done.clear());
		this.ready = this.read();
		const again = () => void this.read();
		this.open.subscribe(again);
		this.secret.subscribe(again);
		this.seenThere.subscribe(again);
	}

	private async read() {
		try {
			const [open, secret, seen] = await Promise.all([
				this.open.all(),
				this.secret.all(),
				this.seenThere.all(),
			]);
			this.used = "";
			this.shrinks = true;
			this.values.clear();
			this.secrets.clear();
			for (const { key, value } of open)
				if (key === USE) this.used = String(value);
				else if (key === SHRINK) this.shrinks = value !== "off";
				else if (typeof value === "object") this.values.set(key, value);
			for (const { key, value } of secret) this.secrets.set(key, value);
			this.seenIn = new Map(seen.map(({ key, value }) => [key, value]));
		} catch (error) {
			console.error("Images: what is kept could not be read", error);
		}
		this.tell();
	}

	private stateNow(): PlaceState {
		const { chosen, canManage } = this;
		const seen = canManage && this.seenIn.get(this.managed().place);
		return {
			...(chosen && { name: chosen.name }),
			canManage,
			...(seen && {
				count: seen.files.length,
				size: seen.files.reduce((sum, [, size]) => sum + size, 0),
			}),
		};
	}

	private tell() {
		const now = this.stateNow();
		if (JSON.stringify(now) !== JSON.stringify(this.state)) this.state = now;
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
		await this.put(provider, settings, TRIAL, signal, () => {});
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

	async setShrinks(on: boolean) {
		if (on) await this.open.remove(SHRINK);
		else await this.open.put({ key: SHRINK, value: "off" });
		await this.read();
	}

	/** The user wants it tried at once. */
	retry() {
		this.paused = null;
	}

	/** The public address for a picture that is in the document as `src`. */
	async send(
		src: string,
		signal: AbortSignal,
		onWay: (way: Way) => void = () => {},
	): Promise<string> {
		await this.ready;
		const mine = this.last.then(async () => {
			if (signal.aborted) throw new DOMException("Stopped", "AbortError");
			const { chosen } = this;
			if (!chosen || !this.isOn) throw new HostingError("field");
			if (this.paused && Date.now() < this.paused.until)
				throw this.paused.error;
			try {
				const settings = this.settingsOf(chosen);
				return await this.put(chosen, settings, src, signal, onWay);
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
		onWay: (way: Way) => void,
	): Promise<string> {
		const whole = readDataUrl(src);
		const bare: Bytes = withoutPlace(whole.bytes);
		const own = await nameOf(whole.type, bare);
		const known = this.done.get(own);
		if (known && Date.now() < known.until) return known.address;
		// Taken back, and now sent again: as it is it is there, so it is not made smaller once more.
		const there = await this.isThere(provider, settings, own, signal);
		if (there) return this.see(there.name, there.address, signal, onWay);
		const { type, bytes } = this.shrinks
			? await shrink(whole.type, bare)
			: { type: whole.type, bytes: bare };
		const name = bytes === bare ? own : await nameOf(type, bytes);
		if (name !== own) {
			const known = this.done.get(name);
			if (known && Date.now() < known.until) return known.address;
			const there = await this.isThere(provider, settings, name, signal);
			if (there) return this.see(there.name, there.address, signal, onWay);
		}
		onWay({ at: "sending" });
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
				(done) =>
					onWay(done < 1 ? { at: "sending", done } : { at: "checking" }),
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
		// It is there now, also when it cannot be seen yet.
		if (src !== TRIAL) await this.note(provider, settings, [name]);
		return this.see(name, address, signal, onWay);
	}

	private async see(
		name: string,
		address: string,
		signal: AbortSignal,
		onWay: (way: Way) => void,
	) {
		onWay({ at: "checking" });
		await readable(address, signal);
		this.done.set(name, { address, until: Date.now() + KNOWN_MS });
		return address;
	}

	/**
	 * One that was sent from here before, on any device, need not be sent again.
	 * The service is asked: it may have been removed there by hand, and its old
	 * address may still show it for a while.
	 */
	private async isThere(
		provider: ImageProvider,
		settings: Settings,
		name: string,
		signal: AbortSignal,
	): Promise<{ name: string; address: string } | null> {
		const { manage, find } = provider;
		if (!manage || !find) return null;
		const place = `${manage.place(settings)}/`;
		const mark = markOf(name);
		// The ending may be another one: a server says "image/jpg" as well.
		const key = (await this.sent.all()).find(
			({ key }) => key.startsWith(place) && markOf(key) === mark,
		)?.key;
		if (!key) return null;
		const old = key.slice(place.length);
		const address = await find(old, settings, signal).catch(() => null);
		if (!address) return null;
		// As if it were new: it is not to be cleaned up now.
		await this.note(provider, settings, [old]);
		return { name: old, address };
	}

	/* ------------------------------ what is there ------------------------------ */

	/** Who is used, where one can look at what is there. */
	get canManage(): boolean {
		return this.isOn && Boolean(this.chosen?.manage);
	}
	get canRestore(): boolean {
		return Boolean(this.chosen?.manage?.restore);
	}

	private managed() {
		const { chosen } = this;
		if (!chosen?.manage || !this.isOn) throw new HostingError("field");
		const settings = this.settingsOf(chosen);
		const { manage } = chosen;
		return { chosen, manage, settings, place: manage.place(settings) };
	}

	/** Without it a picture is only not cleaned up by itself. */
	private async note(
		{ manage }: ImageProvider,
		settings: Settings,
		names: readonly string[],
	) {
		if (!manage || !names.length) return;
		const place = manage.place(settings);
		const now = Date.now();
		await this.sent
			.put(...names.map((name) => ({ key: `${place}/${name}`, value: now })))
			.catch((error: unknown) =>
				console.error("Images: what was sent could not be noted", error),
			);
	}

	async list(signal: AbortSignal): Promise<Found[]> {
		await this.ready;
		const { manage, settings, place } = this.managed();
		const [all, sent, cleaned, trial] = await Promise.all([
			manage.list(settings, signal),
			this.sent.all(),
			this.cleanings(),
			nameOfTrial(),
		]);
		const times = new Map(sent.map(({ key, value }) => [key, value]));
		// Just removed, and the service does not know it everywhere yet.
		const gone = new Map<string, number>();
		for (const { key, value } of cleaned)
			if (!value.pending && Date.now() - Number(key) < LAG_MS)
				for (const { name } of value.pictures) gone.set(name, Number(key));
		return all
			.map((it) => ({ ...it, sentAt: times.get(`${place}/${it.name}`) }))
			.filter(
				({ name, sentAt = 0 }) =>
					name !== trial && sentAt >= (gone.get(name) ?? 0),
			);
	}

	/** Null: nobody has looked yet. */
	async seen(): Promise<Found[] | null> {
		await this.ready;
		const { place } = this.managed();
		const seen = this.seenIn.get(place);
		if (!seen) return null;
		const { before, after, files } = seen;
		const times = new Map(
			(await this.sent.all()).map(({ key, value }) => [key, value]),
		);
		return files.map(([name, size, id]) => ({
			name,
			size,
			id,
			address: before + name + after,
			sentAt: times.get(`${place}/${name}`),
		}));
	}

	/** Written only when it is another one: each time is something to sync. */
	async keepSeen(pictures: readonly Found[]) {
		const { place } = this.managed();
		const [first] = pictures;
		const [before = "", after = ""] = first?.address.split(first.name) ?? [];
		const fits =
			pictures.length <= MOST_SEEN &&
			pictures.every(({ name, address }) => address === before + name + after);
		const seen: Seen = {
			before,
			after,
			files: pictures
				.map(({ name, size, id }): Seen["files"][number] => [name, size, id])
				.sort(([a], [b]) => (a < b ? -1 : 1)),
		};
		const was = this.seenIn.get(place);
		if (!fits && !was) return;
		if (fits && JSON.stringify(was) === JSON.stringify(seen)) return;
		if (fits) this.seenIn.set(place, seen);
		else this.seenIn.delete(place);
		this.tell();
		await (fits
			? this.seenThere.put({ key: place, value: seen })
			: this.seenThere.remove(place)
		).catch((error: unknown) =>
			console.error("Images: what is there could not be kept", error),
		);
	}

	/** They are used here, so they are from here: what was sent before that was noted. */
	async claim(names: readonly string[]) {
		const { chosen, settings } = this.managed();
		await this.note(chosen, settings, names);
	}

	/** Nothing is sent meanwhile: one of them could be among it. */
	private inTurn<T>(run: () => Promise<T>): Promise<T> {
		const mine = this.last.then(run);
		this.last = mine.catch(() => {});
		return mine;
	}

	/**
	 * Goes on when its page is left. `chosen` as they were listed: one that was
	 * sent again since then stays. `unused` looks once more which of them may go.
	 * Resolves to those that are gone. `key`: of a cleaning that was cut off.
	 */
	remove(...all: Parameters<Hosting["removeNow"]>): Promise<Found[]> {
		return this.atWork(this.removeNow(...all));
	}
	private atWork<T>(work: Promise<T>): Promise<T> {
		const mine = work.catch(() => {});
		this.working = mine;
		void mine.then(() => {
			if (this.working === mine) this.working = null;
		});
		return work;
	}
	async removeNow(
		chosen: readonly Found[],
		unused: () => Promise<readonly Found[]>,
		onStep: (step: Step) => void = () => {},
		key = String(Date.now()),
	): Promise<Found[]> {
		const { manage, settings, place } = this.managed();
		const noted = (pictures: readonly Found[], pending?: true) =>
			this.cleaned.put({
				key,
				value: {
					place,
					pictures: pictures.map(({ name, size, id, address }) => ({
						name,
						size,
						id,
						address,
					})),
					...(pending && { pending }),
				},
			});
		const forget = () => this.cleaned.remove(key);
		// First: the page may be closed at any moment from here on.
		await noted(chosen, true);
		onStep("checking");
		let free: readonly Found[];
		try {
			free = await unused();
		} catch (error) {
			await forget().catch(console.error);
			throw error;
		}
		return this.inTurn(async () => {
			const sent = new Map(
				(await this.sent.all()).map((it) => [it.key, it.value]),
			);
			const pictures = free.filter(
				({ name, sentAt = 0 }) => (sent.get(`${place}/${name}`) ?? 0) <= sentAt,
			);
			if (!pictures.length) {
				await forget();
				return [];
			}
			onStep("removing");
			await noted(pictures, true);
			const ending = new AbortController();
			const timer = setTimeout(() => ending.abort(), REMOVE_MS);
			try {
				await manage.remove(pictures, settings, ending.signal);
			} catch (error) {
				const problem = ending.signal.aborted
					? new HostingError("network")
					: problemOf(error);
				// It may have got there all the same: `resume` finds out.
				if (problem.problem !== "network") await forget().catch(console.error);
				throw problem;
			} finally {
				clearTimeout(timer);
			}
			this.done.clear();
			if (manage.restore) await noted(pictures);
			else await forget();
			await this.sent
				.remove(...pictures.map(({ name }) => `${place}/${name}`))
				.catch(console.error);
			const names = new Set(pictures.map(({ name }) => name));
			const seen = await this.seen();
			if (seen)
				await this.keepSeen(seen.filter(({ name }) => !names.has(name)));
			return pictures;
		});
	}

	/**
	 * Those of a cleaning that was cut off that are there still; none: it did get
	 * there, and that is noted now.
	 */
	async leftOf(
		{ key, value }: { key: string; value: Cleaning },
		there: readonly Found[],
	): Promise<Found[]> {
		const names = new Set(value.pictures.map(({ name }) => name));
		const all = there.filter(({ name }) => names.has(name));
		const left = all.filter(({ sentAt = 0 }) => sentAt <= Number(key));
		if (left.length) return left;
		const gone = value.pictures.filter(
			({ name }) => !all.some((it) => it.name === name),
		);
		const { place } = value;
		if (gone.length && this.canRestore)
			await this.cleaned.put({ key, value: { place, pictures: gone } });
		else await this.cleaned.remove(key);
		await this.sent.remove(...gone.map(({ name }) => `${place}/${name}`));
		return [];
	}

	/** Of the place that is used, the latest first. */
	async cleanings(): Promise<{ key: string; value: Cleaning }[]> {
		const { place } = this.managed();
		return (await this.cleaned.all())
			.filter(({ value }) => value.place === place)
			.sort((a, b) => Number(b.key) - Number(a.key));
	}

	/** Also when its page is left. */
	restore(key: string, { pictures }: Cleaning) {
		const work = this.inTurn(async () => {
			const { chosen, manage, settings } = this.managed();
			const ending = new AbortController();
			const timer = setTimeout(() => ending.abort(), REMOVE_MS);
			try {
				await manage.restore?.(pictures, settings, ending.signal);
			} catch (error) {
				throw ending.signal.aborted ? new HostingError("network") : error;
			} finally {
				clearTimeout(timer);
			}
			// As if they were new: not cleaned up at once again.
			await this.note(
				chosen,
				settings,
				pictures.map(({ name }) => name),
			);
			await this.cleaned.remove(key);
		});
		return this.atWork(work);
	}
}

const all = new WeakMap<object, Hosting[]>();
/** One for a storage: what goes on in one place of the page is known in all. */
export function hostingFor(
	storage: Storage,
	providers: readonly ImageProvider[],
): Hosting {
	const ids = (of: readonly ImageProvider[]) => of.map(({ id }) => id).join();
	const mine = all.get(storage) ?? [];
	let hosting = mine.find((it) => ids(it.providers) === ids(providers));
	if (!hosting) {
		hosting = new Hosting(storage, providers);
		all.set(storage, [...mine, hosting]);
	}
	return hosting;
}

async function nameOfTrial() {
	const { type, bytes } = readDataUrl(TRIAL);
	return nameOf(type, withoutPlace(bytes));
}
