/**
 * Keyed state subscriptions. A selector passed to `useEditor` usually reads
 * one or two top-level keys of the editor state (`s.mode`,
 * `s.settings.typewriter`…). Recording those keys lets the store notify the
 * selector only when one of them changes, instead of running every selector
 * on every state change.
 */

/** One subscription and the top-level state keys its selector reads. */
export interface StateWatcher {
	/** Keys the selector has read so far. Only grows, so a key is never missed. */
	keys: Set<string>;
	/**
	 * Depends on the whole state: the selector read no key at all, returned
	 * the state itself, or enumerated it (spread, `Object.keys`…).
	 */
	all: boolean;
	notify(): void;
}

export function createWatcher(notify: () => void = () => {}): StateWatcher {
	return { keys: new Set(), all: false, notify };
}

/**
 * Run `selector` on `state`, recording the top-level keys it reads into
 * `watcher`. `grew` tells whether the recorded dependencies changed.
 */
export function readTracked<S extends object, T>(
	state: S,
	selector: (state: S) => T,
	watcher: StateWatcher,
): { value: T; grew: boolean } {
	const { keys } = watcher;
	const size = keys.size;
	let all = false;
	const track = (key: string | symbol) => {
		if (typeof key === "string") keys.add(key);
	};
	const proxy = new Proxy(state, {
		get(target, key, receiver) {
			track(key);
			return Reflect.get(target, key, receiver);
		},
		has(target, key) {
			track(key);
			return Reflect.has(target, key);
		},
		getOwnPropertyDescriptor(target, key) {
			track(key);
			return Reflect.getOwnPropertyDescriptor(target, key);
		},
		ownKeys(target) {
			all = true;
			return Reflect.ownKeys(target);
		},
	});
	let value = selector(proxy);
	if ((value as unknown) === proxy) {
		value = state as unknown as T;
		all = true;
	}
	// Reading nothing through the argument (e.g. closing over the store):
	// we cannot tell what it depends on.
	if (keys.size === 0) all = true;
	const grew = keys.size !== size || (all && !watcher.all);
	if (all) watcher.all = true;
	return { value, grew };
}

/** Watchers indexed by the keys they read. */
export class StateWatchers {
	private byKey = new Map<string, Set<StateWatcher>>();
	private everything = new Set<StateWatcher>();
	private active = new Set<StateWatcher>();

	/** Start notifying `watcher`; returns the unsubscribe function. */
	add(watcher: StateWatcher): () => void {
		this.active.add(watcher);
		this.index(watcher);
		return () => this.remove(watcher);
	}

	/** Run a watcher's selector, keeping its subscription in step with what it reads. */
	read<S extends object, T>(
		state: S,
		selector: (state: S) => T,
		watcher: StateWatcher,
	): T {
		const { value, grew } = readTracked(state, selector, watcher);
		if (grew) this.index(watcher);
		return value;
	}

	/** Notify the watchers that read one of the `changed` keys. */
	dispatch(changed: ReadonlySet<string>) {
		if (!this.active.size) return;
		const hit = new Set(this.everything);
		for (const key of changed) {
			const watchers = this.byKey.get(key);
			if (watchers) for (const watcher of watchers) hit.add(watcher);
		}
		for (const watcher of hit) watcher.notify();
	}

	private index(watcher: StateWatcher) {
		if (!this.active.has(watcher)) return;
		// Not read yet (or reads everything): notify on every change.
		if (watcher.all || watcher.keys.size === 0) {
			this.everything.add(watcher);
			return;
		}
		this.everything.delete(watcher);
		for (const key of watcher.keys) {
			let watchers = this.byKey.get(key);
			if (!watchers) {
				watchers = new Set();
				this.byKey.set(key, watchers);
			}
			watchers.add(watcher);
		}
	}

	private remove(watcher: StateWatcher) {
		this.active.delete(watcher);
		this.everything.delete(watcher);
		for (const key of watcher.keys) {
			const watchers = this.byKey.get(key);
			watchers?.delete(watcher);
			if (watchers && !watchers.size) this.byKey.delete(key);
		}
	}
}
