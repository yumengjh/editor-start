import { describe, expect, it } from "vitest";
import { createTranslator } from "../../i18n";
import type { VersionInfo } from "../../versions/store/versionStore";
import { dateFormats, historyRows, versionTitle } from "./format";

const HOUR = 3_600_000;
const NOON = new Date(2026, 11, 9, 12, 0).getTime();

function version(
	id: string,
	createdAt: number,
	kind: VersionInfo["kind"] = "auto",
	extra: Partial<VersionInfo> = {},
): VersionInfo {
	return {
		id,
		docId: "doc",
		createdAt,
		kind,
		contributors: [],
		root: id,
		frontier: new Uint8Array(),
		stats: { blocks: 1, chars: 1 },
		...extra,
	};
}

const describeRows = (rows: ReturnType<typeof historyRows>) =>
	rows.map((row) =>
		row.kind === "day"
			? `day ${new Date(row.time).getDate()}`
			: row.kind === "run"
				? `run ${row.count}${row.expanded ? " open" : ""}`
				: `${row.nested ? "  " : ""}${row.version.id}`,
	);

describe("history rows", () => {
	const versions = [
		version("m1", NOON, "manual", { name: "Release" }),
		version("a1", NOON - HOUR),
		version("a2", NOON - 2 * HOUR),
		version("a3", NOON - 3 * HOUR),
		version("m2", NOON - 4 * HOUR, "manual"),
		version("a4", NOON - 5 * HOUR),
		version("a5", NOON - 24 * HOUR),
		version("a6", NOON - 25 * HOUR),
	];

	it("groups by day and folds runs of automatic versions", () => {
		expect(describeRows(historyRows(versions, new Set(), null))).toEqual([
			"day 9",
			"m1",
			"run 3",
			"m2",
			"a4",
			"day 8",
			"run 2",
		]);
	});

	it("opens runs the user expanded or that hold the selection", () => {
		expect(
			describeRows(historyRows(versions, new Set(["run:a1"]), "a6")),
		).toEqual([
			"day 9",
			"m1",
			"run 3 open",
			"  a1",
			"  a2",
			"  a3",
			"m2",
			"a4",
			"day 8",
			"run 2 open",
			"  a5",
			"  a6",
		]);
	});

	it("names versions and formats days", () => {
		const t = createTranslator({ locale: "en" });
		expect(versionTitle(versions[0], t)).toBe("Release");
		expect(versionTitle(versions[4], t)).toBe("Saved version");
		expect(
			versionTitle(
				version("b", NOON, "auto", { trigger: "before-restore" }),
				t,
			),
		).toBe("Before restoring a version");
		const formats = dateFormats(t);
		expect(formats.day(NOON - HOUR, NOON)).toBe("Today");
		expect(formats.day(NOON - 24 * HOUR, NOON)).toBe("Yesterday");
		expect(formats.day(NOON - 72 * HOUR, NOON)).toContain("2026");
	});
});
