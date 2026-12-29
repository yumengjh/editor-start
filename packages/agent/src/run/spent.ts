/**
 * What was used of each model, day by day, over all documents. Only numbers
 * and names of models: nothing of what was said.
 */
import type { EditorStorage } from "@yumg/yueditor/storage";
import { addUsage } from "./prices";
import type { Settings } from "./settings";
import { createTally, dayOf, daysBefore, deviceId } from "./tally";
import type { Connection, Usage } from "./types";

export { dayOf, daysBefore };

export const PURPOSES = [
	"chat",
	"card",
	"check",
	"memory",
	"pictures",
	"predict",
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

const KEEPS_DAYS = 400;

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
	const tally = createTally({
		settings,
		kind: "spent",
		sum: (old, more) => ({ ...more, usage: addUsage(old?.usage, more.usage) }),
		today,
		days: KEEPS_DAYS,
	});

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
			tally.add(id, { day, service, name, model, purpose, usage: counts });
		},
		/** Since a day, that day as well; also what is not kept yet. In no order. */
		list: (from = ""): Spent[] =>
			[...settings.spent(), ...tally.pending()].filter(
				({ day }) => day >= from,
			),
		/** Before the settings end. Keeps what there is. */
		end: tally.end,
	};
}
