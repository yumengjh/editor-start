/**
 * What time it is where the user is. For agents outside a device says how far
 * that is from UTC: their server knows neither, nor the rules of time zones.
 */
import type { Settings } from "./settings";

export interface Clock {
	/** "Asia/Shanghai" */
	zone: string;
	/** Minutes to add to UTC. */
	offset: number;
	/** When that changes next, within a year. */
	next?: { at: number; offset: number };
}

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
const DAYS = [
	"Sunday",
	"Monday",
	"Tuesday",
	"Wednesday",
	"Thursday",
	"Friday",
	"Saturday",
];

/** `offsetAt`: of a time, in minutes. Only tests have another one. */
const here = (at: number) => -new Date(at).getTimezoneOffset();
const zoneName = () => {
	try {
		return Intl.DateTimeFormat().resolvedOptions().timeZone || "";
	} catch {
		return "";
	}
};

export function clockAt(
	now: number,
	offsetAt = here,
	zone = zoneName(),
): Clock {
	const offset = offsetAt(now);
	const clock: Clock = { zone: zone || "local", offset };
	for (let day = 1; day <= 366; day++) {
		let after = now + day * DAY;
		if (offsetAt(after) === offset) continue;
		let before = after - DAY;
		while (after - before > MINUTE) {
			const middle = (before + after) / 2;
			if (offsetAt(middle) === offset) before = middle;
			else after = middle;
		}
		// Clocks are changed on a full minute.
		const at = Math.floor(after / MINUTE) * MINUTE;
		return { ...clock, next: { at, offset: offsetAt(after) } };
	}
	return clock;
}

/** As the server for other agents tells it (packages/mcp-rs/src/context.rs). */
export function timeAt(now: number, offsetAt = here, zone = zoneName()) {
	const offset = offsetAt(now);
	const local = new Date(now + offset * MINUTE);
	const two = (n: number) => String(n).padStart(2, "0");
	const away = Math.abs(offset);
	return {
		now: `${local.toISOString().slice(0, 19)}${offset < 0 ? "-" : "+"}${two(Math.floor(away / 60))}:${two(away % 60)}`,
		weekday: DAYS[local.getUTCDay()],
		zone: zone || null,
	};
}

/** Said again only when it is another one: every device says it. */
export async function keepClock(settings: Settings): Promise<void> {
	// Nobody else reads what stays in this browser.
	if (settings.isLocal) return;
	await settings.ready();
	const clock = clockAt(Date.now());
	const known = settings.get("clock", "clock");
	const same = (a: Clock["next"], b: Clock["next"]) =>
		a?.at === b?.at && a?.offset === b?.offset;
	if (
		known?.zone === clock.zone &&
		known.offset === clock.offset &&
		same(known.next, clock.next)
	)
		return;
	await settings.set("clock", "clock", clock);
}
