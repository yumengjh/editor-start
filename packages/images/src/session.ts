import { isEmbedded, sizeOf, toDataUrl } from "./bytes";
import { type Hosting, problemOf, type Records, type Way } from "./hosting";
import { HostingError } from "./types";
import { marksIn } from "./usage";

export interface Block {
	id: string;
	type: string;
	props: Record<string, unknown>;
}

/** The parts of the editor that are used here. */
export interface Editor {
	readonly store: object;
	readonly storageKey: string | undefined;
	readonly locale: string;
	t(key: string, vars?: Record<string, string | number>): string;
	getBlocks(): Block[];
	getBlock(id: string): Block | undefined;
	/** Those of a block of any type: also of what others add. */
	getPictures(block: Block): string[];
	replacePicture(from: string, to: string): void;
	getTargets(): Block[];
	updateBlocks(ids: string[], change: { props: Record<string, unknown> }): void;
	isReadOnly(): boolean;
	refresh(): void;
}

export interface Change {
	origin: string;
	blockIds?: readonly string[];
}

const FETCH_MS = 60_000;

const open = new Set<Session>();
/** What the open editors of this page had, also what was deleted in them. */
export const seenNow = () => [...open].flatMap(({ seen }) => [...seen]);

/**
 * The pictures of one editor. Each is in the document first, and its address
 * takes its place once it can be seen there: nothing is lost when the page
 * closes, there is no network, or a key is over.
 */
export class Session {
	/** What each block had when it was last looked at: only what is new is sent. */
	private known = new Map<string, readonly string[]>();
	private failed = new Map<string, HostingError>();
	private sending = new Map<string, Way>();
	/** Pictures of the place that were in it since it was opened: undo has them. */
	readonly seen = new Set<string>();
	/** Those that are to go when the document is opened the next time. */
	private waiting: Records<true> | null;
	private notes: Records<boolean> | null;
	private stopping = new AbortController();
	private ended = false;
	private listeners = new Set<() => void>();
	/** Its pictures stay in this document. */
	isLeftOut = false;
	/** Of those that were asked for together, for "2 of 5". */
	total = 0;

	constructor(
		readonly editor: Editor,
		readonly hosting: Hosting,
		collection: <T>(name: string, doc: string) => Records<T>,
	) {
		const doc = editor.storageKey;
		this.waiting = doc ? collection("images/waiting", doc) : null;
		this.notes = doc ? collection("images/notes", doc) : null;
	}

	begin(): () => void {
		open.add(this);
		this.look();
		const online = () => this.again((it) => it.problem === "network");
		window.addEventListener("online", online);
		const off = this.hosting.subscribe(() => this.tell());
		void this.goOn();
		return () => {
			this.ended = true;
			open.delete(this);
			this.stopping.abort();
			window.removeEventListener("online", online);
			off();
		};
	}

	/** Whether what belongs to a document can be kept. */
	get knowsDocument(): boolean {
		return Boolean(this.notes);
	}

	/** What was on its way when the page was closed. */
	private async goOn() {
		await this.hosting.ready;
		try {
			const [notes, waiting] = await Promise.all([
				this.notes?.all(),
				this.waiting?.all(),
			]);
			if (this.ended) return;
			this.isLeftOut = Boolean(notes?.find(({ key }) => key === "off")?.value);
			const ids = (waiting ?? []).map(({ key }) => key);
			const there = ids.filter((id) => this.picturesOf(id).length);
			const gone = ids.filter((id) => !there.includes(id));
			if (gone.length) await this.waiting?.remove(...gone);
			this.send(there);
		} catch (error) {
			console.error("Images: what is waiting could not be read", error);
		}
		this.tell();
	}

	/** Those of a block that are in the document itself. */
	private picturesOf(block: Block | string): string[] {
		const it = typeof block === "string" ? this.editor.getBlock(block) : block;
		return it ? this.editor.getPictures(it).filter(isEmbedded) : [];
	}

	/** Remembers what is there; returns the pictures that were not, or were others. */
	private look(ids?: readonly string[]): string[] {
		const blocks = ids
			? ids.flatMap((id) => this.editor.getBlock(id) ?? [])
			: this.editor.getBlocks();
		return blocks.flatMap((block) => {
			for (const src of this.editor.getPictures(block)) marksIn(src, this.seen);
			const all = this.picturesOf(block);
			const known = this.known.get(block.id);
			if (!all.length && !known) return [];
			this.known.set(block.id, all);
			return all.every((src) => known?.includes(src)) ? [] : [block.id];
		});
	}

	changed({ origin, blockIds }: Change) {
		const found = this.look(blockIds);
		// Not what others wrote, a document that was opened, or a step back.
		if (origin === "edit" || origin === "source") this.send(found);
		if (found.length) this.tell();
	}

	/* -------------------------------- sending -------------------------------- */

	/** Those that are in the document itself. */
	embedded(): { id: string; src: string }[] {
		return this.editor
			.getBlocks()
			.flatMap((block) =>
				this.picturesOf(block).map((src) => ({ id: block.id, src })),
			);
	}

	size = () =>
		[...new Set(this.embedded().map(({ src }) => src))].reduce(
			(sum, src) => sum + sizeOf(src),
			0,
		);

	get left(): number {
		return this.sending.size;
	}

	errorOf = (src: unknown): HostingError | undefined =>
		typeof src === "string" ? this.failed.get(src) : undefined;
	/** Undefined: it is not on its way. */
	wayOf = (src: unknown): Way | undefined =>
		typeof src === "string" ? this.sending.get(src) : undefined;

	private onWay(src: string, way: Way) {
		const before = this.sending.get(src);
		if (!before) return;
		this.sending.set(src, way);
		// It is told of dozens of times a second: a ring has no use for all of them.
		const step = (it: Way) =>
			it.at === "sending" && it.done !== undefined
				? Math.floor(it.done * 40)
				: it.at;
		if (step(before) !== step(way) && !this.ended) this.tell();
	}

	/** All that are in the document, because the user wants it. */
	sendAll() {
		this.hosting.retry();
		this.send(
			this.embedded().map(({ id }) => id),
			true,
		);
	}

	/** `asked`: also where the pictures of this document stay by themselves. */
	send(ids: readonly string[], asked = false) {
		if (!ids.length || this.editor.isReadOnly()) return;
		void this.hosting.ready.then(() => {
			if (this.ended || !this.hosting.isOn || (this.isLeftOut && !asked))
				return;
			this.wait(ids);
			const sources = new Set(ids.flatMap((id) => this.picturesOf(id)));
			if (!this.sending.size) this.total = 0;
			for (const src of sources) void this.one(src);
			this.tell();
		});
	}

	private async one(src: string) {
		if (this.sending.has(src)) return;
		this.sending.set(src, { at: "waiting" });
		this.failed.delete(src);
		this.total++;
		const { signal } = this.stopping;
		try {
			const address = await this.hosting.send(src, signal, (way) =>
				this.onWay(src, way),
			);
			if (!this.ended && !signal.aborted) this.swap(src, address);
		} catch (error) {
			if (!signal.aborted) this.failed.set(src, problemOf(error));
		}
		this.sending.delete(src);
		if (!this.ended) this.tell();
	}

	/** Also in the steps of undo, and in every block that has the same one. */
	private swap(src: string, address: string) {
		marksIn(address, this.seen);
		if (this.editor.isReadOnly()) return;
		const ids = this.embedded().flatMap((it) => (it.src === src ? it.id : []));
		this.editor.replacePicture(src, address);
		// A drawing may have others that are still on their way.
		const done = ids.filter((id) => !this.picturesOf(id).length);
		if (done.length) this.waiting?.remove(...done).catch(console.error);
	}

	private wait(ids: readonly string[]) {
		this.waiting
			?.put(...ids.map((key) => ({ key, value: true as const })))
			.catch(console.error);
	}

	/** Those that did not get there, once more. */
	again(which: (error: HostingError) => boolean = () => true) {
		this.hosting.retry();
		const sources = [...this.failed].flatMap(([src, error]) =>
			which(error) ? src : [],
		);
		const wanted = new Set(sources);
		this.send(
			this.embedded().flatMap(({ id, src }) => (wanted.has(src) ? id : [])),
			true,
		);
	}

	/** What has not gone yet stays in the document. */
	stop() {
		this.stopping.abort();
		this.stopping = new AbortController();
		this.forget();
	}

	/** They are not to go by themselves the next time either. */
	private forget() {
		this.failed.clear();
		this.waiting
			?.all()
			.then((all) => this.waiting?.remove(...all.map(({ key }) => key)))
			.catch(console.error);
		this.tell();
	}

	async leaveOut(on: boolean) {
		this.isLeftOut = on;
		if (on) this.stop();
		this.tell();
		if (on) await this.notes?.put({ key: "off", value: true });
		else await this.notes?.remove("off");
	}

	/** A picture that has an address, into the document. The other one stays where it is. */
	async takeBack(id: string) {
		const src = this.editor.getBlock(id)?.props.src;
		if (typeof src !== "string") return;
		let picture: Blob;
		const timeout = new AbortController();
		const timer = setTimeout(() => timeout.abort(), FETCH_MS);
		try {
			const answer = await fetch(src, {
				signal: timeout.signal,
				referrerPolicy: "no-referrer",
				// Shown before, it may be kept without what lets a page read it.
				cache: "reload",
			});
			if (!answer.ok) throw new HostingError("unreadable", src);
			picture = await answer.blob();
		} catch (error) {
			if (error instanceof HostingError) throw error;
			throw new HostingError(navigator.onLine === false ? "network" : "cors");
		} finally {
			clearTimeout(timer);
		}
		if (!picture.type.startsWith("image/"))
			throw new HostingError("unreadable", src);
		const bytes = new Uint8Array(await picture.arrayBuffer());
		// Another one is there by now, or it is gone.
		if (this.ended || this.editor.getBlock(id)?.props.src !== src) return;
		const embedded = toDataUrl(picture.type.split(";")[0], bytes);
		this.known.set(id, [embedded]);
		this.editor.updateBlocks([id], { props: { src: embedded } });
	}

	/* -------------------------------------------------------------------------- */

	subscribe(listener: () => void): () => void {
		this.listeners.add(listener);
		return () => void this.listeners.delete(listener);
	}
	private tell() {
		if (this.ended) return;
		this.editor.refresh();
		for (const listener of [...this.listeners]) listener();
	}
}
