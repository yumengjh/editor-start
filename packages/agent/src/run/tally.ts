/**
 * Counters among the settings: one record for each day, device and thing that
 * is counted. Many come one after the other, so they are kept together.
 */
import type { EditorStorage } from "@yumg/yueditor/storage";
import type { Settings, SettingValues } from "./settings";

const DEVICE = "yueditor.agent.device";
const WAIT_MS = 1000;

export function dayOf(date: Date): string {
	const two = (n: number) => String(n).padStart(2, "0");
	return `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())}`;
}

export function daysBefore(day: string, count: number): string {
	// At noon: some days have 23 hours.
	const date = new Date(`${day}T12:00:00`);
	date.setDate(date.getDate() - count);
	return dayOf(date);
}

/** Each device counts for itself: of two that count in one place, one is lost. */
export function deviceId(device?: EditorStorage["device"]): string {
	const known = device?.get(DEVICE);
	if (typeof known === "string" && /^[a-z0-9]{10}$/.test(known)) return known;
	// Where it cannot be kept it is one for as long as the page is open.
	const made = Math.random().toString(36).slice(2, 12).padEnd(10, "0");
	device?.set(DEVICE, made);
	return made;
}

export function createTally<K extends "spent" | "tried">({
	settings,
	kind,
	sum,
	today,
	days,
}: {
	settings: Settings;
	kind: K;
	/** The same record with more of it. */
	sum(
		old: SettingValues[K] | null | undefined,
		more: SettingValues[K],
	): SettingValues[K];
	/** The day where the user is. */
	today(): string;
	/** So long they are kept. */
	days: number;
}) {
	type Value = SettingValues[K];
	/** Not kept yet, by the id it will have. */
	const pending = new Map<string, Value>();
	const writing = new Set<string>();
	let timer: ReturnType<typeof setTimeout> | undefined;
	let isSwept = false;

	const hold = (id: string, value: Value) =>
		void pending.set(id, sum(pending.get(id), value));
	const later = () => {
		timer ??= setTimeout(flush, WAIT_MS);
	};

	async function write(id: string, value: Value) {
		writing.add(id);
		const kept = await settings.set(
			kind,
			id,
			sum(settings.get(kind, id), value),
		);
		writing.delete(id);
		// There was no room for it: it goes along with what comes next.
		if (!kept) hold(id, value);
	}

	/** Once is enough for as long as a page is open. */
	function sweep() {
		if (isSwept) return;
		isSwept = true;
		const from = daysBefore(today(), days);
		for (const { id, day } of settings[kind]())
			if (day < from) void settings.set(kind, id, null);
	}

	/** Without a wait where the store has none: the page may be about to go. */
	function flush() {
		clearTimeout(timer);
		timer = undefined;
		if (!pending.size) return;
		// What is not known yet would be written over.
		const ready = settings.ready();
		if (ready) {
			void ready.then(later);
			return;
		}
		sweep();
		for (const [id, value] of [...pending]) {
			// It would be counted twice if that failed.
			if (writing.has(id)) {
				later();
				continue;
			}
			pending.delete(id);
			void write(id, value);
		}
	}
	globalThis.addEventListener?.("pagehide", flush);

	return {
		add(id: string, value: Value): void {
			hold(id, value);
			later();
		},
		/** What is not kept yet. */
		pending: (): Value[] => [...pending.values()],
		/** Forgets what is not kept yet. */
		drop: () => pending.clear(),
		/** Before the settings end. Keeps what there is. */
		end() {
			flush();
			globalThis.removeEventListener?.("pagehide", flush);
		},
	};
}
