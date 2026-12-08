import { useEffect, useState, useSyncExternalStore } from "react";
import type { FolioVersion } from "../../options";
import type { EditorStore } from "../../store/store";
import {
	createVersionController,
	type VersionController,
} from "../../versions/integration/controller";
import { openVersionDatabase } from "../../versions/integration/kv";
import type { VersionInfo } from "../../versions/store/versionStore";

export interface VersionsSettings {
	enabled: boolean;
	/** Automatic versions and safe points. */
	auto: boolean;
	/** Keep versions in IndexedDB under this key; in memory without one. */
	storageKey?: string;
}

/** What the history overlay shows. */
export interface VersionsView {
	readonly enabled: boolean;
	readonly open: boolean;
	/** The version being compared; null for none. */
	readonly selected: string | null;
	/** Compare the selected version with the document, or with the version before it. */
	readonly against: "current" | "previous";
	/** Versions outlive the page (IndexedDB) or only this session (memory). */
	readonly persistent: boolean;
	/** Bumps when the controller changes (connected, disconnected). */
	readonly generation: number;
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
	};
	if (version.name !== undefined) result.name = version.name;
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

	constructor(
		readonly store: EditorStore,
		settings: VersionsSettings,
	) {
		this.view = {
			enabled: settings.enabled,
			open: false,
			selected: null,
			against: "current",
			persistent: Boolean(settings.storageKey),
			generation: 0,
		};
		hosts.set(store, this);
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
		this.setView({ open: true, selected, against: "current" });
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

	compareAgainst(against: VersionsView["against"]) {
		this.setView({ against });
	}

	/* ------------------------------ lifecycle ------------------------------ */

	/** Start versions for the store; returns the teardown. */
	connect(settings: VersionsSettings): () => void {
		if (!settings.enabled) {
			this.setView({ enabled: false, open: false });
			this.rejectWaiting(new Error("Folio: version history is turned off"));
			return () => {};
		}
		const database = openVersionDatabase(settings.storageKey);
		const controller = createVersionController({
			store: this.store,
			docId: settings.storageKey ?? "folio",
			kv: database.kv,
			auto: settings.auto,
		});
		this.controller = controller;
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

	private rejectWaiting(error: Error) {
		for (const { reject } of this.waiting.splice(0)) reject(error);
	}

	/** The controller, waiting for setup when the editor has just mounted. */
	ready(): Promise<VersionController> {
		if (this.controller) return Promise.resolve(this.controller);
		if (!this.view.enabled)
			return Promise.reject(new Error("Folio: version history is turned off"));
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

	openHistory() {
		this.open();
	}

	async restoreVersion(id: string): Promise<boolean> {
		const controller = await this.ready();
		return controller.restore(id);
	}
}

/** Create the versions host of an editor and keep its controller connected. */
export function useVersionsHost(
	store: EditorStore,
	settings: VersionsSettings,
): VersionsHost {
	const [host] = useState(() => new VersionsHost(store, settings));
	const { enabled, auto, storageKey } = settings;
	useEffect(
		() => host.connect({ enabled, auto, storageKey }),
		[host, enabled, auto, storageKey],
	);
	return host;
}

/** Read the overlay state of a host. */
export function useVersionsView(host: VersionsHost): VersionsView {
	return useSyncExternalStore(host.subscribe, host.getView, host.getView);
}
