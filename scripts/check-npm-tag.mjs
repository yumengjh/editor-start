import { readFileSync } from "node:fs";

const tag = process.argv[2];
const pkg = JSON.parse(readFileSync(new URL("../packages/folio/package.json", import.meta.url), "utf8"));
const semver = /^v(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)(?:-[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/;
if (!tag || !semver.test(tag) || tag !== `v${pkg.version}`) {
	throw new Error(`Release tag must be v${pkg.version} (got ${tag ?? "no tag"}).`);
}
