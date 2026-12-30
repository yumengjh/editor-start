import type { FolioAPI } from "../../options";
import type { OpenSide, SideLook, SidePanel } from "../../side";
import { retryableImport } from "../lazyImport";

/** What draws it: a chunk of its own, fetched when there is one. */
export type SideLayer = typeof import("./Side");
const loadLayer: () => Promise<SideLayer> = retryableImport(
	() => import("./Side"),
);

export class OpenedSide implements OpenSide {
	look: SideLook = "docked";
	private readonly listeners = new Set<() => void>();

	constructor(
		readonly id: number,
		readonly panel: SidePanel,
		readonly editor: FolioAPI,
		private readonly host: SideHost,
	) {}

	subscribe(listener: () => void) {
		this.listeners.add(listener);
		return () => {
			this.listeners.delete(listener);
		};
	}

	wear(look: SideLook) {
		if (look === this.look) return;
		this.look = look;
		for (const listener of [...this.listeners]) listener();
	}

	close() {
		this.host.close(this);
	}
}

export interface ShownSide {
	layer: SideLayer;
	opened: OpenedSide;
	/** On its way out; it can still come back. */
	leaving: boolean;
}

/** Which panel is beside the document: the part in the first download. */
export class SideHost {
	private opened: OpenedSide | null = null;
	private leaving = false;
	private count = 0;
	private layer: SideLayer | null = null;
	private loading = false;
	private shown: ShownSide | null = null;
	private readonly listeners = new Set<() => void>();

	/** `changed`: buttons that show whether it is open look again. */
	constructor(
		private readonly changed: () => void,
		/** How much a docked one takes of the editor. */
		readonly onRoom: (width: number) => void,
	) {}

	getShown = (): ShownSide | null => this.shown;

	subscribe = (listener: () => void): (() => void) => {
		this.listeners.add(listener);
		return () => {
			this.listeners.delete(listener);
		};
	};

	getName(): string | null {
		return this.opened && !this.leaving ? this.opened.panel.name : null;
	}

	open(panel: SidePanel, editor: FolioAPI): OpenSide {
		const before = this.opened;
		if (before?.panel === panel) {
			if (!this.leaving) return before;
		} else {
			this.opened = new OpenedSide(++this.count, panel, editor, this);
			if (before && !this.leaving) before.panel.onClose?.();
		}
		this.leaving = false;
		this.publish();
		if (!this.layer) void this.load();
		this.changed();
		return this.opened as OpenedSide;
	}

	close(which = this.opened) {
		const { opened } = this;
		if (!opened || opened !== which || this.leaving) return;
		this.leaving = true;
		// Never seen: nothing to move out.
		if (!this.shown) this.opened = null;
		this.publish();
		opened.panel.onClose?.();
		this.changed();
	}

	/** One that comes up from below: another thing needs the bottom of the phone. */
	closeSheet() {
		if (this.opened?.look === "sheet") this.close();
	}

	/** It is out of sight. */
	gone(which: OpenedSide) {
		if (this.opened !== which || !this.leaving) return;
		this.opened = null;
		this.publish();
	}

	/** At once: that of a plugin that goes, or of an editor that does. */
	drop(plugin?: string) {
		const { opened } = this;
		if (!opened) return;
		const { name } = opened.panel;
		if (
			plugin !== undefined &&
			name !== plugin &&
			!name.startsWith(`${plugin}:`)
		)
			return;
		this.close();
		this.gone(opened);
	}

	async load() {
		if (this.loading || this.layer) return;
		this.loading = true;
		try {
			this.layer = await loadLayer();
			this.publish();
		} catch (error) {
			console.error("[folio]", error);
			// Pressing the button again tries again.
			this.close();
		} finally {
			this.loading = false;
		}
	}

	private publish() {
		const { layer, opened, leaving } = this;
		if (!this.shown && !(layer && opened)) return;
		this.shown = layer && opened ? { layer, opened, leaving } : null;
		for (const listener of [...this.listeners]) listener();
	}
}
