import { describe, expect, it } from "vitest";
import { createTranslator } from "../../i18n";
import type { VersionInfo } from "../../versions/store/versionStore";
import {
	dateFormats,
	exportFileName,
	historyRows,
	lengthChanges,
	matchesFilter,
	versionTitle,
} from "./format";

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

describe("named, pinned, filtered and exported versions", () => {
	const versions = [
		version("a1", NOON - HOUR),
		version("a2", NOON - 2 * HOUR, "auto", { pinned: true }),
		version("a3", NOON - 3 * HOUR, "auto", {
			name: "Draft",
			note: "for review",
		}),
		version("a4", NOON - 4 * HOUR),
		version("m1", NOON - 5 * HOUR, "manual", { note: "Sent to Ana" }),
	];

	it("does not fold named or pinned automatic versions into runs", () => {
		expect(describeRows(historyRows(versions, new Set(), null))).toEqual([
			"day 9",
			"a1",
			"a2",
			"a3",
			"a4",
			"m1",
		]);
	});

	it("lists every version flat when not folding", () => {
		const plain = [version("b1", NOON), version("b2", NOON - HOUR)];
		expect(describeRows(historyRows(plain, new Set(), null, false))).toEqual([
			"day 9",
			"b1",
			"b2",
		]);
	});

	it("filters by kind and searches names and notes", () => {
		const pick = (filter: Parameters<typeof matchesFilter>[1], query = "") =>
			versions
				.filter((v) => matchesFilter(v, filter, query, v.name ?? v.id))
				.map((v) => v.id);
		expect(pick("all")).toEqual(["a1", "a2", "a3", "a4", "m1"]);
		expect(pick("named")).toEqual(["a3"]);
		expect(pick("auto")).toEqual(["a1", "a2", "a3", "a4"]);
		expect(pick("pinned")).toEqual(["a2"]);
		expect(pick("all", "REVIEW")).toEqual(["a3"]);
		expect(pick("all", "ana")).toEqual(["m1"]);
		expect(pick("named", "ana")).toEqual([]);
	});

	it("names exported files after the version", () => {
		expect(exportFileName('Plan: "v2"/final', NOON)).toBe(
			"Plan v2 final 2026-12-09 1200.md",
		);
		expect(exportFileName("  ", NOON)).toBe("version 2026-12-09 1200.md");
	});
});

describe("how much a version changed", () => {
	const chars = (id: string, count: number) =>
		version(id, NOON, "auto", { stats: { blocks: 1, chars: count } });
	const versions = [chars("c", 12), chars("b", 20), chars("a", 20)];

	it("is the difference to the version before it", () => {
		expect([...lengthChanges(versions, true)]).toEqual([
			["c", -8],
			["b", 0],
			["a", 20],
		]);
	});
	it("is not known while an older one is still to load", () => {
		expect(lengthChanges(versions, false).has("a")).toBe(false);
	});
});
