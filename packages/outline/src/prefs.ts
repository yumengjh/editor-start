import type { Prefs } from "./fit";

export const DEFAULTS: Prefs = {
	outline: "list",
	drawer: "left",
	pages: false,
	page: "outline",
};
const KEY = "outline";

/** For a host with settings of its own. What `get` leaves out is as usual. */
export interface PrefsSource {
	get(): Partial<Prefs>;
	set(patch: Partial<Prefs>): void;
	/** Tells when they are changed elsewhere. */
	subscribe?(listener: () => void): () => void;
}

interface Device {
	get(key: string): unknown;
	set(key: string, value: unknown): void;
}

/** Of this device: how its windows stand is not for the others. */
export const onDevice = (device: Device): PrefsSource => {
	const get = () => {
		const kept = device.get(KEY);
		return kept && typeof kept === "object" ? (kept as Partial<Prefs>) : {};
	};
	return { get, set: (patch) => device.set(KEY, { ...get(), ...patch }) };
};

const VIEWS: readonly unknown[] = ["list", "dashes", "off"];

/** It may come from anybody. */
export function readPrefs(source: PrefsSource): Prefs {
	const { outline, drawer, pages, page } = source.get();
	return {
		outline: VIEWS.includes(outline)
			? (outline as Prefs["outline"])
			: DEFAULTS.outline,
		drawer: drawer === "right" ? "right" : "left",
		pages: pages === true,
		page: typeof page === "string" ? page : DEFAULTS.page,
	};
}
