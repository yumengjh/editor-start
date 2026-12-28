/**
 * What was used of each model, day by day, over all documents. Only numbers
 * and names of models: nothing of what was said.
 */
import type { EditorStorage } from "@yumg/yueditor/storage";
import { addUsage } from "./prices";
import type { Settings } from "./settings";
import type { Connection, Usage } from "./types";

export const PURPOSES = [
	"chat",
	"card",
	"check",
	"memory",
	"pictures",
] as const;
/** In the conversation, beside the text, to compare with what was asked for, … */
export type Purpose = (typeof PURPOSES)[number];

/** Of one day, on one device. */
export interface Spent {
	/** Where the user is, "2026-12-27". */
	day: string;
	/** Of `services`, or "custom". */
	service: string;
	/** What the connection is called. */
	name: string;
	model: string;
	purpose: Purpose;
	usage: Usage;
}

const DEVICE = "yueditor.agent.device";
/** Many requests come one after the other: they are kept together. */
const WAIT_MS = 1000;
const KEEPS_DAYS = 400;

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
function deviceId(device?: EditorStorage["device"]): string {
	const known = device?.get(DEVICE);
	if (typeof known === "string" && /^[a-z0-9]{10}$/.test(known)) return known;
	// Where it cannot be kept it is one for as long as the page is open.
	const made = Math.random().toString(36).slice(2, 12).padEnd(10, "0");
	device?.set(DEVICE, made);
	return made;
}

/** Always as short: names of models can be longer than an id may be in a library. */
function shortOf(text: string): string {
	let a = 0xdeadbeef;
	let b = 0x41c6ce57;
	for (let i = 0; i < text.length; i++) {
		const code = text.charCodeAt(i);
		a = Math.imul(a ^ code, 2654435761);
		b = Math.imul(b ^ code, 1597334677);
	}
	const mix = (x: number, y: number) =>
		Math.imul(x ^ (x >>> 16), 2246822507) ^
		Math.imul(y ^ (y >>> 13), 3266489909);
	a = mix(a, b);
	b = mix(b, a);
	return (b >>> 0).toString(36) + (a >>> 0).toString(36);
}

/** `today`: the day where the user is. */
export function createSpent(
	settings: Settings,
	today: () => string,
	store?: EditorStorage["device"],
) {
	const device = deviceId(store);
	/** Not kept yet, by the id it will have. */
	const pending = new Map<string, Spent>();
	const writing = new Set<string>();
	let timer: ReturnType<typeof setTimeout> | undefined;
	let isSwept = false;

	const hold = (id: string, spent: Spent) => {
		const old = pending.get(id);
		pending.set(id, { ...spent, usage: addUsage(old?.usage, spent.usage) });
	};
	const later = () => {
		timer ??= setTimeout(flush, WAIT_MS);
	};

	async function write(id: string, spent: Spent) {
		writing.add(id);
		const old = settings.get("spent", id);
		const kept = await settings.set("spent", id, {
			...spent,
			usage: addUsage(old?.usage, spent.usage),
		});
		writing.delete(id);
		// There was no room for it: it goes along with what comes next.
		if (!kept) hold(id, spent);
	}

	/** Once is enough for as long as a page is open. */
	function sweep() {
		if (isSwept) return;
		isSwept = true;
		const from = daysBefore(today(), KEEPS_DAYS);
		for (const { id, day } of settings.spent())
			if (day < from) void settings.set("spent", id, null);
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
		for (const [id, spent] of [...pending]) {
			// It would be counted twice if that failed.
			if (writing.has(id)) {
				later();
				continue;
			}
			pending.delete(id);
			void write(id, spent);
		}
	}
	globalThis.addEventListener?.("pagehide", flush);

	return {
		/** `usage` of one request or of several, with what it cost, if that is known. */
		add({
			connection,
			purpose,
			usage,
		}: {
			connection: Connection;
			purpose: Purpose;
			usage: Usage;
		}): void {
			const { service, name } = connection;
			const model = connection.model.trim().replace(/^models\//, "");
			const day = today();
			const { first: _, ...counts } = usage;
			// One for each currency, and one for what nobody knows the price of:
			// they cannot be summed, and a sum without some of it would be wrong.
			const what = [service, name, model, usage.cost?.currency ?? ""];
			const id = `${day}-${device}-${purpose}-${shortOf(what.join("\n"))}`;
			hold(id, { day, service, name, model, purpose, usage: counts });
			later();
		},
		/** Since a day, that day as well; also what is not kept yet. In no order. */
		list: (from = ""): Spent[] =>
			[...settings.spent(), ...pending.values()].filter(
				({ day }) => day >= from,
			),
		/** Before the settings end. Keeps what there is. */
		end() {
			flush();
			globalThis.removeEventListener?.("pagehide", flush);
		},
	};
}
