import type { Translate } from "../../i18n";
import type { VersionInfo } from "../../versions/store/versionStore";

/** A row of the history list. */
export type HistoryRow =
	| { kind: "day"; key: string; time: number }
	| { kind: "version"; key: string; version: VersionInfo; nested: boolean }
	/** Consecutive automatic versions, folded under one row. */
	| { kind: "run"; key: string; count: number; expanded: boolean };

/** Local calendar day of a timestamp, e.g. "2026-12-9". */
export function dayKey(time: number): string {
	const date = new Date(time);
	return `${date.getFullYear()}-${date.getMonth() + 1}-${date.getDate()}`;
}

/**
 * Lay out versions (newest first) as rows: a heading per day, and runs of
 * two or more automatic versions in a row folded unless expanded or holding
 * the selected version.
 */
export function historyRows(
	versions: readonly VersionInfo[],
	expanded: ReadonlySet<string>,
	selected: string | null,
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
			end < versions.length &&
			versions[end].kind === "auto" &&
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
