import type { Translate } from "../../i18n";
import type { VersionInfo } from "../../versions/store/versionStore";

/** A row of the history list. */
export type HistoryRow =
	| { kind: "day"; key: string; time: number }
	| { kind: "version"; key: string; version: VersionInfo; nested: boolean }
	/** Consecutive automatic versions, folded under one row. */
	| { kind: "run"; key: string; count: number; expanded: boolean };

/** An automatic version nobody named or pinned. */
export const isPlainAuto = (version: VersionInfo) =>
	version.kind === "auto" && !version.name && !version.pinned;

export type VersionFilter = "all" | "named" | "auto" | "pinned";

/** Whether a version passes the list's filter and search (name and note). */
export function matchesFilter(
	version: VersionInfo,
	filter: VersionFilter,
	query: string,
	title: string,
): boolean {
	if (filter === "named" && !version.name) return false;
	if (filter === "auto" && version.kind !== "auto") return false;
	if (filter === "pinned" && !version.pinned) return false;
	const q = query.trim().toLocaleLowerCase();
	if (!q) return true;
	return [title, version.name ?? "", version.note ?? ""].some((text) =>
		text.toLocaleLowerCase().includes(q),
	);
}

/** A file name for an exported version. */
export function exportFileName(title: string, createdAt: number): string {
	const date = new Date(createdAt);
	const pad = (n: number) => String(n).padStart(2, "0");
	const stamp = `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}${pad(date.getMinutes())}`;
	const safe = Array.from(title, (c) =>
		c.charCodeAt(0) < 32 || '\\/:*?"<>|'.includes(c) ? " " : c,
	)
		.join("")
		.replace(/\s+/g, " ")
		.trim();
	return `${safe || "version"} ${stamp}.md`;
}

/** Local calendar day of a timestamp, e.g. "2026-12-9". */
export function dayKey(time: number): string {
	const date = new Date(time);
	return `${date.getFullYear()}-${date.getMonth() + 1}-${date.getDate()}`;
}

/**
 * Lay out versions (newest first) as rows: a heading per day, and runs of
 * two or more plain automatic versions (not named or pinned) in a row folded
 * unless expanded, holding the selected version, or `fold` is off.
 */
export function historyRows(
	versions: readonly VersionInfo[],
	expanded: ReadonlySet<string>,
	selected: string | null,
	fold = true,
): HistoryRow[] {
	const rows: HistoryRow[] = [];
	let day = "";
	let i = 0;
	while (i < versions.length) {
		const version = versions[i];
		const key = dayKey(version.createdAt);
		if (key !== day) {
			day = key;
			rows.push({ kind: "day", key: `day:${key}`, time: version.createdAt });
		}
		let end = i;
		while (
			fold &&
			end < versions.length &&
			isPlainAuto(versions[end]) &&
			dayKey(versions[end].createdAt) === key
		)
			end++;
		if (end - i >= 2) {
			const runKey = `run:${version.id}`;
			const run = versions.slice(i, end);
			const open =
				expanded.has(runKey) || run.some((item) => item.id === selected);
			rows.push({
				kind: "run",
				key: runKey,
				count: run.length,
				expanded: open,
			});
			if (open)
				for (const item of run)
					rows.push({
						kind: "version",
						key: item.id,
						version: item,
						nested: true,
					});
			i = end;
			continue;
		}
		rows.push({ kind: "version", key: version.id, version, nested: false });
		i++;
	}
	return rows;
}

/** The title of a version in the list. */
export function versionTitle(version: VersionInfo, t: Translate): string {
	if (version.name) return version.name;
	if (version.kind === "manual") return t("versions.manual");
	return t(`versions.triggers.${version.trigger ?? "idle"}`);
}

/** What there is to say about a version beside its name or time. */
export function versionKind(version: VersionInfo, t: Translate): string {
	return version.kind === "manual"
		? t("versions.savedByHand")
		: t(`versions.triggers.${version.trigger ?? "idle"}`);
}

/**
 * How much longer or shorter each version is than the one before it, as far as
 * that one is loaded; `complete` when nothing older is left.
 */
export function lengthChanges(
	versions: readonly VersionInfo[],
	complete: boolean,
): Map<string, number> {
	const changes = new Map<string, number>();
	for (const [i, version] of versions.entries()) {
		const before = versions[i + 1];
		if (before)
			changes.set(version.id, version.stats.chars - before.stats.chars);
		else if (complete) changes.set(version.id, version.stats.chars);
	}
	return changes;
}

/** Date and time formatters in the interface language. */
export function dateFormats(t: Translate) {
	const locale = t("versions.locale");
	const make = (options: Intl.DateTimeFormatOptions) => {
		try {
			return new Intl.DateTimeFormat(locale, options);
		} catch {
			return new Intl.DateTimeFormat(undefined, options);
		}
	};
	const day = make({ year: "numeric", month: "long", day: "numeric" });
	const time = make({ hour: "2-digit", minute: "2-digit" });
	const full = make({
		year: "numeric",
		month: "short",
		day: "numeric",
		hour: "2-digit",
		minute: "2-digit",
	});
	return {
		/** "Today", "Yesterday" or the date. */
		day(at: number, now = Date.now()): string {
			const key = dayKey(at);
			if (key === dayKey(now)) return t("versions.today");
			const yesterday = new Date(now);
			yesterday.setDate(yesterday.getDate() - 1);
			if (key === dayKey(yesterday.getTime())) return t("versions.yesterday");
			return day.format(at);
		},
		time: (at: number) => time.format(at),
		full: (at: number) => full.format(at),
	};
}
