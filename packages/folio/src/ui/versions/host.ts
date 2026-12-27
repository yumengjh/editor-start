import { useEffect, useState, useSyncExternalStore } from "react";
import type { Block } from "../../model/types";
import type { FolioVersion } from "../../options";
import type { EditorStore } from "../../store/store";
import type {
	VersionChanges,
	VersionController,
} from "../../versions/integration/controller";
import type { KVStore } from "../../versions/store/kv";
import type {
	VersionBackend,
	VersionInfo,
	VersionPatch,
} from "../../versions/store/versionStore";
import { retryableImport } from "../lazyImport";

export interface VersionsSettings {
	enabled: boolean;
	/** Automatic versions and safe points. */
	auto: boolean;
	/** Keep versions in IndexedDB under this key; in memory without one. */
	storageKey?: string;
	/** Keep versions in the host's own store instead, as those of `docId`. */
	kv?: KVStore;
	docId?: string;
	/** Tells what others do to the versions in that store. */
	changes?: VersionChanges;
	/** Keep versions on a server instead (from the sync provider). */
	backend?: VersionBackend;
	/** The document id on that server. */
	backendDocId?: string;
}

export type CompareLayout = "split" | "unified";

interface Preferences {
	layout: CompareLayout;
	onlyChanges: boolean;
}

type Runtime = typeof import("../../versions/integration/versionsRuntime");
const loadRuntime: () => Promise<Runtime> = retryableImport(
	() => import("../../versions/integration/versionsRuntime"),
);

const prefsKey = (storageKey?: string) =>
	`${storageKey ?? "folio"}:versions:prefs`;

function readPreferences(storageKey?: string): Preferences {
	const fallback: Preferences = { layout: "split", onlyChanges: false };
	try {
		const raw = globalThis.localStorage?.getItem(prefsKey(storageKey));
		if (!raw) return fallback;
		const value = JSON.parse(raw) as Partial<Preferences>;
		return {
			layout: value.layout === "unified" ? "unified" : "split",
			onlyChanges: value.onlyChanges === true,
		};
	} catch {
		return fallback;
	}
}

/** What the history overlay shows. */
export interface VersionsView {
	readonly enabled: boolean;
	readonly open: boolean;
	/** The version being compared; null for none. */
	readonly selected: string | null;
	/**
	 * Compare the selected version with the document, with the version before
	 * it, or with another version (`base`).
	 */
	readonly against: "current" | "previous" | "version";
	/** The other version when comparing two versions. */
	readonly base: string | null;
	/** Read the comparison the other way round (target on the left). */
	readonly swapped: boolean;
	/** Two columns (base | target) or one. */
	readonly layout: CompareLayout;
	/** Leave unchanged blocks out instead of folding them. */
	readonly onlyChanges: boolean;
	/** Read the version itself, without what has changed (where pages are narrow). */
	readonly preview: boolean;
	/** Versions outlive the page (IndexedDB) or only this session (memory). */
	readonly persistent: boolean;
	/** Bumps when the controller changes (connected, disconnected). */
	readonly generation: number;
	/** The versions code failed to download; `retry()` tries again. */
	readonly failed: boolean;
}

const hosts = new WeakMap<EditorStore, VersionsHost>();

/** The versions host of an editor store, if versions are set up for it. */
export function versionsHostOf(store: EditorStore): VersionsHost | undefined {
	return hosts.get(store);
}

/** Whether the editor of `store` offers version history. */
export function hasVersions(store: EditorStore): boolean {
	return Boolean(hosts.get(store)?.getView().enabled);
}

export function toPublicVersion(version: VersionInfo): FolioVersion {
	const result: FolioVersion = {
		id: version.id,
		createdAt: version.createdAt,
		kind: version.kind,
		blocks: version.stats.blocks,
		characters: version.stats.chars,
		pinned: version.pinned === true,
	};
	if (version.name !== undefined) result.name = version.name;
	if (version.note !== undefined) result.note = version.note;
	if (version.trigger !== undefined) result.trigger = version.trigger;
	return result;
}

/**
 * Versions of one editor instance: owns the version controller (created in
 * an effect, so Strict Mode's extra setup leaves nothing running), the
 * overlay state the UI reads with `useSyncExternalStore`, and the public API.
 */
export class VersionsHost {
	private view: VersionsView;
	private readonly listeners = new Set<() => void>();
	private controller: VersionController | null = null;
	private waiting: Array<{
		resolve(controller: VersionController): void;
		reject(error: Error): void;
	}> = [];

	private storageKey?: string;
	/** Set when the versions code failed to load; calls reject with it. */
	private failure: Error | null = null;
	/** Downloads the versions code again after a failure. */
	private reload: (() => void) | null = null;

	constructor(
		readonly store: EditorStore,
		settings: VersionsSettings,
	) {
		this.storageKey = settings.storageKey;
		this.view = {
			enabled: settings.enabled,
			open: false,
			selected: null,
			against: "current",
			base: null,
			swapped: false,
			preview: false,
			...readPreferences(settings.storageKey),
			persistent: Boolean(settings.storageKey ?? settings.kv),
			generation: 0,
			failed: false,
		};
	}

	/* ------------------------------ view state ----------------------------- */

	getView = (): VersionsView => this.view;

	subscribe = (listener: () => void): (() => void) => {
		this.listeners.add(listener);
		return () => {
			this.listeners.delete(listener);
		};
	};

	private setView(patch: Partial<VersionsView>) {
		this.view = { ...this.view, ...patch };
		for (const listener of [...this.listeners]) listener();
	}

	/** The live controller, or null while versions are off or not set up yet. */
	get current(): VersionController | null {
		return this.controller;
	}

	/** Open the history, at the newest version (or `selected`) compared with the document. */
	open(selected: string | null = null) {
		if (!this.view.enabled) return;
		this.setView({
			open: true,
			selected,
			against: "current",
			base: null,
			swapped: false,
			preview: false,
		});
	}

	close() {
		if (this.view.open) this.setView({ open: false });
	}

	toggle() {
		if (this.view.open) this.close();
		else this.open();
	}

	select(selected: string | null) {
		this.setView({ selected });
	}

	/** From one version back to all of them. */
	showList() {
		const { against } = this.view;
		this.setView({
			selected: null,
			against: against === "version" ? "current" : against,
			base: null,
			swapped: false,
		});
	}

	setPreview(preview: boolean) {
		this.setView({ preview });
	}

	compareAgainst(against: "current" | "previous") {
		this.setView({ against, swapped: false });
	}

	/**
	 * Closes what is open in the history, such as a menu, or goes from a version
	 * back to the list; false when there is nothing of the kind.
	 */
	closeInner: (() => boolean) | null = null;

	/** A step back: out of a menu, a version's page or the like first. Returns whether the history closed. */
	back(): boolean {
		if (this.closeInner?.()) return false;
		this.close();
		return true;
	}

	/** Compare the selected version with `base`; null goes back to the document. */
	compareWith(base: string | null) {
		this.setView(
			base
				? { against: "version", base, swapped: false }
				: { against: "current", base: null, swapped: false },
		);
	}

	swap() {
		this.setView({ swapped: !this.view.swapped });
	}

	setLayout(layout: CompareLayout) {
		this.setView({ layout });
		this.savePreferences();
	}

	setOnlyChanges(onlyChanges: boolean) {
		this.setView({ onlyChanges });
		this.savePreferences();
	}

	private savePreferences() {
		const { layout, onlyChanges } = this.view;
		try {
			globalThis.localStorage?.setItem(
				prefsKey(this.storageKey),
				JSON.stringify({ layout, onlyChanges }),
			);
		} catch {
			// Private mode or quota: the preference lasts for this page only.
		}
	}

	/** Drop references to versions that no longer exist. */
	private forget(id: string) {
		if (this.view.selected === id) this.setView({ selected: null });
		if (this.view.base === id)
			this.setView({ against: "current", base: null, swapped: false });
	}

	/* ------------------------------ lifecycle ------------------------------ */

	/**
	 * Start versions for the store; returns the teardown. The controller code
	 * is loaded here, after mount, so it stays out of the editor's first
	 * download; calls made meanwhile wait in `ready()`.
	 */
	connect(settings: VersionsSettings): () => void {
		if (!settings.enabled) {
			this.setView({ enabled: false, open: false });
			this.rejectWaiting(new Error("Folio: version history is turned off"));
			return () => {};
		}
		let stopped = false;
		let teardown: (() => void) | undefined;
		const start = () => {
			this.failure = null;
			this.reload = null;
			if (this.view.failed) this.setView({ failed: false });
			loadRuntime().then(
				(runtime) => {
					if (!stopped) teardown = this.attach(runtime, settings);
				},
				(reason: unknown) => {
					if (stopped) return;
					this.failure =
						reason instanceof Error ? reason : new Error(String(reason));
					this.reload = start;
					this.setView({ failed: true });
					this.rejectWaiting(this.failure);
				},
			);
		};
		start();
		return () => {
			stopped = true;
			this.reload = null;
			teardown?.();
		};
	}

	private attach(
		{ createVersionController, openVersionDatabase }: Runtime,
		settings: VersionsSettings,
	): () => void {
		const { backend, kv } = settings;
		// A store of the host's stays open: it is not the editor's to close.
		const database =
			backend || kv
				? { kv, persistent: true, close() {} }
				: openVersionDatabase(settings.storageKey);
		const controller = createVersionController({
			store: this.store,
			docId: backend
				? (settings.backendDocId ?? "folio")
				: (settings.docId ?? settings.storageKey ?? "folio"),
			kv: database.kv,
			backend,
			auto: settings.auto,
			changes: backend ? undefined : settings.changes,
		});
		this.controller = controller;
		this.storageKey = settings.storageKey;
		const offEvents = controller.subscribe((event) => {
			if (event.type === "removed") this.forget(event.id);
		});
		this.setView({
			enabled: true,
			persistent: database.persistent,
			generation: this.view.generation + 1,
		});
		for (const { resolve } of this.waiting.splice(0)) resolve(controller);

		// Save edits not in a version yet when the page is hidden or left.
		const onHidden = () => {
			if (document.visibilityState === "hidden")
				void controller.pageHidden().catch(() => undefined);
		};
		const onPageHide = () => {
			void controller.pageHidden().catch(() => undefined);
		};
		document.addEventListener("visibilitychange", onHidden);
		window.addEventListener("pagehide", onPageHide);
		return () => {
			document.removeEventListener("visibilitychange", onHidden);
			window.removeEventListener("pagehide", onPageHide);
			offEvents();
			if (this.controller === controller) {
				this.controller = null;
				this.setView({ generation: this.view.generation + 1 });
			}
			// Version the last edits, then stop.
			void controller
				.pageHidden()
				.catch(() => undefined)
				.finally(() => {
					controller.dispose();
					database.close();
				});
		};
	}

	/** Download the versions code again after it failed. */
	retry() {
		this.reload?.();
	}

	private rejectWaiting(error: Error) {
		for (const { reject } of this.waiting.splice(0)) reject(error);
	}

	/** The controller, waiting for setup when the editor has just mounted. */
	ready(): Promise<VersionController> {
		if (this.controller) return Promise.resolve(this.controller);
		if (!this.view.enabled)
			return Promise.reject(new Error("Folio: version history is turned off"));
		if (this.failure) return Promise.reject(this.failure);
		return new Promise((resolve, reject) => {
			this.waiting.push({ resolve, reject });
		});
	}

	/* ------------------------------ public API ----------------------------- */

	async saveVersion(name?: string): Promise<FolioVersion> {
		const controller = await this.ready();
		return toPublicVersion(await controller.save(name));
	}

	async listVersions(): Promise<FolioVersion[]> {
		const controller = await this.ready();
		return (await controller.list()).map(toPublicVersion);
	}

	async getVersion(id: string): Promise<Block[] | undefined> {
		const controller = await this.ready();
		return (await controller.get(id)) && controller.blocksOf(id);
	}

	openHistory() {
		this.open();
	}

	async restoreVersion(id: string): Promise<boolean> {
		const controller = await this.ready();
		return controller.restore(id);
	}

	async updateVersion(
		id: string,
		patch: VersionPatch,
	): Promise<FolioVersion | undefined> {
		const controller = await this.ready();
		const version = await controller.update(id, patch);
		return version && toPublicVersion(version);
	}

	async deleteVersion(id: string): Promise<void> {
		const controller = await this.ready();
		await controller.remove(id);
	}

	async exportVersion(id: string): Promise<string> {
		const controller = await this.ready();
		return controller.exportMarkdown(id);
	}
}

/** Create the versions host of an editor and keep its controller connected. */
export function useVersionsHost(
	store: EditorStore,
	settings: VersionsSettings,
): VersionsHost {
	const [host] = useState(() => new VersionsHost(store, settings));
	// Register the instance React keeps. Strict Mode calls the state initializer
	// twice, so registering in the constructor could leave the discarded,
	// never-connected host registered and the history button would do nothing.
	hosts.set(store, host);
	const { enabled, auto, storageKey, kv, docId, changes } = settings;
	const { backend, backendDocId } = settings;
	useEffect(
		() =>
			host.connect({
				enabled,
				auto,
				storageKey,
				kv,
				docId,
				changes,
				backend,
				backendDocId,
			}),
		[
			host,
			enabled,
			auto,
			storageKey,
			kv,
			docId,
			changes,
			backend,
			backendDocId,
		],
	);
	return host;
}

/** Read the overlay state of a host. */
export function useVersionsView(host: VersionsHost): VersionsView {
	return useSyncExternalStore(host.subscribe, host.getView, host.getView);
}
