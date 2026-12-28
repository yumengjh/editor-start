/**
 * What only matters on this device and is no loss when it is gone: how wide a
 * panel is, the emoji used last, a tip that was seen. It is in `localStorage`,
 * because it has to be there before something is drawn for the first time.
 * What a user would miss is a record instead: see storage.ts.
 */
export interface DeviceStore {
	/** Null: there is none. Check it: it can be of another version. */
	get(key: string): unknown;
	/** Null or undefined takes it away. Without room it is only not kept. */
	set(key: string, value: unknown): void;
}

export const device: DeviceStore = {
	get(key) {
		let text: string | null = null;
		try {
			text = globalThis.localStorage?.getItem(key) ?? null;
			return text === null ? null : JSON.parse(text);
		} catch {
			// Not allowed here; or it was written as plain text once.
			return text;
		}
	},
	set(key, value) {
		try {
			if (value === null || value === undefined)
				globalThis.localStorage?.removeItem(key);
			else globalThis.localStorage?.setItem(key, JSON.stringify(value));
		} catch {
			// Private mode, or full: it holds until the page closes.
		}
	},
};
