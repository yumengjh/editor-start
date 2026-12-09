const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const WEEK = 7 * DAY;

export interface RetentionVersion {
	readonly id: string;
	readonly kind: "manual" | "auto";
	readonly createdAt: number;
	/** Pinned and named versions are kept like manual ones. */
	readonly pinned?: boolean;
	readonly name?: string;
}

/**
 * Keep manual, named and pinned versions, all recent versions, and the newest
 * other automatic version in each older UTC hour, day, or Monday-start week.
 * Provide the versions of one document.
 */
export function retainedVersionIds(
	versions: readonly RetentionVersion[],
	now: number,
): Set<string> {
	const kept = new Set<string>();
	const newest = new Map<string, RetentionVersion>();
	for (const version of versions) {
		const { id, kind, createdAt } = version;
		const age = now - createdAt;
		if (kind === "manual" || version.pinned || version.name || age < DAY) {
			kept.add(id);
			continue;
		}
		let bucket: string;
		if (age < WEEK) bucket = `hour:${Math.floor(createdAt / HOUR)}`;
		else if (age < 30 * DAY) bucket = `day:${Math.floor(createdAt / DAY)}`;
		// The epoch was a Thursday. Shift the origin to Monday.
		else bucket = `week:${Math.floor((createdAt + 3 * DAY) / WEEK)}`;
		const previous = newest.get(bucket);
		if (
			!previous ||
			createdAt > previous.createdAt ||
			(createdAt === previous.createdAt && id < previous.id)
		) {
			newest.set(bucket, version);
		}
	}
	for (const version of newest.values()) kept.add(version.id);
	return kept;
}
