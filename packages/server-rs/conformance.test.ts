import { type ChildProcess, spawn } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { EditorStore } from "../folio/src/store/store";
import { createHttpSync } from "../folio/src/sync/http";
import { createLibrarySync } from "../folio/src/sync/library";
import { createVault, createVaultCodec, openVault } from "../folio/src/sync/vault";
import { createVersionSync } from "../folio/src/sync/versionSync";
import {
	canonicalJson,
	hashBlock,
	MemoryKV,
	StoredVersionStore,
} from "../folio/src/versions";
import { createServerCore } from "../server/src/core";
import { createFetchHandler } from "../server/src/fetch";
import { createMemoryStorage } from "../server/src/storage/memory";
import type {
	Block,
	PullResponse,
	PushChange,
	PushResponse,
} from "../server/src/types";

/*
 * The Rust server against the TypeScript core: the same requests to both, and
 * the same answers, byte for byte where bytes count. Build it first:
 *
 *   cargo build --release --example serve --manifest-path packages/server-rs/Cargo.toml
 */
const target =
	process.env.CARGO_TARGET_DIR ??
	fileURLToPath(new URL("./target", import.meta.url));
const binary = `${target}/release/examples/serve`;
const MAX_PULL = 7;

let rust: ChildProcess;
let base = "";
const core = createServerCore<undefined>({
	storage: createMemoryStorage(),
	authorize: () => true,
	policy: { maxPullLimit: MAX_PULL },
});
const typescript = createFetchHandler(core, { prefix: "/api" });

interface Answer {
	status: number;
	json: unknown;
}
const read = async (response: Response): Promise<Answer> => ({
	status: response.status,
	json: await response.json(),
});

/** Ask both. Page tokens are each server's own and are left out. */
async function both(path: string, init?: RequestInit) {
	const [ours, theirs] = await Promise.all([
		fetch(`${base}${path}`, init).then(read),
		typescript(new Request(`http://host/api${path}`, init)).then(read),
	]);
	return { ours, theirs };
}
const withoutPage = ({ status, json }: Answer) => {
	const { next, ...rest } = json as Record<string, unknown>;
	return { status, next: Boolean(next), rest };
};
async function same(path: string, init?: RequestInit): Promise<Answer> {
	const { ours, theirs } = await both(path, init);
	expect(withoutPage(ours)).toEqual(withoutPage(theirs));
	return ours;
}
const post = (body: unknown): RequestInit => ({
	method: "POST",
	headers: { "content-type": "application/json" },
	body: typeof body === "string" ? body : JSON.stringify(body),
});
const push = (pushId: string, cursor: string, changes: unknown[]) =>
	post({ v: 1, model: "blocks/v1", pushId, base: cursor, changes });

/** The whole document, page by page, from both. */
async function load(doc: string, since = ""): Promise<PullResponse> {
	const pages = { ours: "", theirs: "" };
	let first = true;
	const changes: PullResponse["changes"] = [];
	for (;;) {
		const query = (page: string) =>
			first
				? `/docs/${doc}/changes?since=${since}`
				: `/docs/${doc}/changes?page=${encodeURIComponent(page)}`;
		const ours = await fetch(`${base}${query(pages.ours)}`).then(read);
		const theirs = await typescript(
			new Request(`http://host/api${query(pages.theirs)}`),
		).then(read);
		expect(withoutPage(ours)).toEqual(withoutPage(theirs));
		first = false;
		const page = ours.json as PullResponse;
		changes.push(...page.changes);
		if (!page.next) return { ...page, changes };
		pages.ours = page.next;
		pages.theirs = (theirs.json as PullResponse).next as string;
	}
}

function random(seed: number) {
	let state = seed;
	return (below: number) => {
		state = (state * 1103515245 + 12345) & 0x7fffffff;
		return Math.floor((state / 0x7fffffff) * below) % below;
	};
}

/** Blocks with everything that makes a hash hard to agree on. */
function hardBlock(id: string, pick: (n: number) => number): Block {
	const texts = ["", "a", "鱼忘", "😀", "😀".slice(0, 1), '"\\/\b\u0001\u2028\u007f'];
	const marks = [
		undefined,
		{},
		{ bold: true },
		{ bold: false, italic: true },
		{ color: "#f00", bold: true, other: 1 },
		{ link: "https://example.com/?a=1&b=<2>" },
	];
	const run = () => {
		const chosen = marks[pick(marks.length)];
		const text = texts[pick(texts.length)];
		return chosen ? { text, marks: chosen } : { text };
	};
	const runs = () => Array.from({ length: pick(5) }, run);
	const numbers = [0, -0, 1, 1.5, 1e21, 1e-7, 0.1 + 0.2, 2 ** 53, -123.456e-10, 5e-324, 1e300];
	const props: Record<string, unknown> = {
		z: numbers[pick(numbers.length)],
		"！": texts[pick(texts.length)],
		"😀": null,
		nested: { b: [1, { d: numbers[pick(numbers.length)], c: true }], a: {} },
	};
	const type = ["paragraph", "table", "table", "custom/one"][pick(4)];
	if (type === "table")
		props.rows =
			pick(4) === 0
				? [["not a cell"]]
				: Array.from({ length: pick(3) }, () => [runs(), runs()]);
	return {
		id,
		type,
		props,
		...(pick(3) ? { content: runs() } : {}),
	} as unknown as Block;
}

describe.skipIf(!existsSync(binary))("the Rust server", () => {
	beforeAll(async () => {
		rust = spawn(binary, ["127.0.0.1:0"], {
			env: { MAX_PULL: String(MAX_PULL) },
			stdio: ["ignore", "pipe", "inherit"],
		});
		base = await new Promise<string>((resolve, reject) => {
			rust.on("exit", (code) => reject(new Error(`ended with ${code}`)));
			rust.stdout?.once("data", (line) =>
				resolve(`http://${String(line).trim().split(" ").pop()}/api`),
			);
		});
	});
	afterAll(() => void rust?.kill());

	it("hashes blocks as the editor does", async () => {
		const pick = random(11);
		const blocks = Array.from({ length: 400 }, (_, i) => hardBlock(`b${i}`, pick));
		const put = blocks.map((block, i) => ({
			op: "put",
			id: block.id,
			block,
			baseHash: null,
			after: blocks[i - 1]?.id ?? null,
		}));
		const { ours, theirs } = await both("/docs/hashes/push", push("p", "", put));
		expect(ours).toEqual(theirs);
		const { changes } = await load("hashes");
		expect(changes.length).toBe(blocks.length);
		for (const [i, change] of changes.entries()) {
			if ("deleted" in change) throw new Error("nothing was deleted");
			// What went in comes out, half characters and all.
			expect(canonicalJson(change.block)).toBe(canonicalJson(blocks[i]));
			expect(change.hash).toBe(await hashBlock(blocks[i]));
		}
	});

	it("answers random pushes from stale clients the same way", async () => {
		/** What happened, to be sure that everything did. */
		const met = new Set<string>();
		for (const seed of [1, 2, 3, 4]) {
			const pick = random(seed);
			const doc = `random-${seed}`;
			const cursors = [""];
			/** Hashes seen for a block, to base changes on. */
			const seen = new Map<string, string[]>();
			const id = () => `b${pick(24)}`;
			for (let round = 0; round < 150; round++) {
				const changes = new Map<string, PushChange>();
				for (let i = pick(6); i >= 0; i--) {
					const at = id();
					const known = seen.get(at);
					const baseHash = known?.[known.length - 1 - pick(Math.min(2, known.length))];
					const after = pick(4) ? id() : null;
					const kind = pick(5);
					if (kind === 0) changes.set(at, { op: "move", id: at, after });
					else if (kind === 1 && baseHash) changes.set(at, { op: "delete", id: at, baseHash });
					else {
						const block = { id: at, type: "paragraph", props: {}, content: [{ text: `t${pick(4)}` }] } as Block;
						if (baseHash && pick(3)) changes.set(at, { op: "put", id: at, block, baseHash });
						else changes.set(at, { op: "put", id: at, block, baseHash: baseHash ?? null, after });
					}
				}
				const cursor = cursors[Math.max(0, cursors.length - 1 - pick(4))];
				const request = push(`${seed}-${round}`, cursor, [...changes.values()]);
				const { status, json } = await same(`/docs/${doc}/push`, request);
				expect(status).toBe(200);
				const response = json as PushResponse;
				if (response.status === "ok") cursors.push(response.cursor);
				else for (const { kind } of response.conflicts) met.add(kind);
				met.add(response.pull ? `${response.status}, pull` : response.status);
				// A retry gets the same again.
				if (pick(10) === 0) expect((await same(`/docs/${doc}/push`, request)).json).toEqual(json);
				if (round % 10 === 0) {
					const all = await load(doc);
					for (const change of all.changes)
						if ("hash" in change) seen.set(change.id, [...(seen.get(change.id) ?? []), change.hash]);
					await load(doc, cursors[pick(cursors.length)]);
				}
			}
			expect((await load(doc)).changes.length).toBeGreaterThan(5);
		}
		expect([...met].sort()).toEqual([
			"conflict",
			"conflict, pull",
			"delete-edit",
			"edit-delete",
			"edit-edit",
			"ok",
			"ok, pull",
		]);
	});

	it("refuses the same requests", async () => {
		const block = { id: "a", type: "paragraph", props: {} };
		const put = { op: "put", id: "a", block, baseHash: null, after: null };
		const hash = "0".repeat(32);
		const requests: [string, RequestInit?][] = [
			["/docs/d/info"],
			["/docs/d/changes"],
			["/docs/d/changes?since=bad"],
			["/docs/d/nope"],
			["/docs/d/info/more"],
			["/nope"],
			["/docs/%ff/info"],
			[`/docs/${"x".repeat(257)}/info`],
			["/docs/d/info", { method: "POST" }],
			["/docs/d/push"],
			["/docs/d/versions"],
			["/docs/d/push", { method: "POST", body: "{}" }],
			["/docs/d/push", post("{")],
			["/docs/d/push", post("[]")],
			["/docs/d/push", post({})],
			["/docs/d/push", post({ v: 2 })],
			["/docs/d/push", post({ v: 1, model: "other" })],
			["/docs/d/push", post({ v: 1, model: "blocks/v1" })],
			["/docs/d/push", post({ v: 1, model: "blocks/v1", pushId: "x" })],
			["/docs/d/push", post({ v: 1, model: "blocks/v1", pushId: "x", base: "" })],
			["/docs/d/push", push("x", "nope", [])],
			["/docs/d/push", push("x", "", [])],
			["/docs/d/push", push("x", "", [1])],
			["/docs/d/push", push("x", "", [{ op: "put" }])],
			["/docs/d/push", push("x", "", [{ op: "what", id: "a" }])],
			["/docs/d/push", push("x", "", [{ op: "move", id: "a" }])],
			["/docs/d/push", push("x", "", [{ op: "move", id: "a", after: 3 }])],
			["/docs/d/push", push("x", "", [{ op: "delete", id: "a" }])],
			["/docs/d/push", push("x", "", [{ op: "put", id: "a" }])],
			["/docs/d/push", push("x", "", [put, put])],
			["/docs/d/push", push("x", "", [{ ...put, id: "b" }])],
			["/docs/d/push", push("x", "", [{ ...put, after: undefined }])],
			["/docs/d/push", push("x", "", [{ ...put, baseHash: "no" }])],
			["/docs/d/push", push("x", "", [{ ...put, block: { ...block, extra: 1 } }])],
			["/docs/d/push", push("x", "", [{ ...put, block: { ...block, type: "" } }])],
			["/docs/d/push", push("x", "", [{ ...put, block: { ...block, props: [] } }])],
			["/docs/d/push", push("x", "", [{ ...put, block: { ...block, content: {} } }])],
			["/docs/d/push", push("x", "", [{ ...put, block: { ...block, content: [{}] } }])],
			["/docs/d/push", push("x", "", [{ ...put, block: { ...block, content: [{ text: "a", marks: 1 }] } }])],
			["/docs/d/push", push("x", "", [{ ...put, block: { ...block, props: { big: "x".repeat(600 << 10) } } }])],
			["/docs/d/push", push("x", "", [{ ...put, baseHash: hash }])],
			["/docs/d/push", push("x", "", [{ op: "delete", id: "a", baseHash: hash }])],
			["/docs/d/push", post({ pad: "x".repeat(5 << 20) })],
		];
		for (const [path, init] of requests) {
			const { ours, theirs } = await both(path, init);
			const what = `${path.slice(0, 60)} ${String(init?.body).slice(0, 160)}`;
			expect({ what, ...ours }).toEqual({ what, ...theirs });
		}
	});

	it("keeps two editors in step", async () => {
		const p = (id: string, text: string): Block => ({ id, type: "paragraph", props: {}, content: [{ text }] });
		const client = (blocks: Block[]) => {
			const store = new EditorStore(blocks);
			const session = createHttpSync({
				url: base,
				docId: "editors",
				pushDelay: 60_000,
				pullInterval: 0,
				kv: new MemoryKV(),
			}).connect(store);
			return { store, session };
		};
		const a = client(Array.from({ length: 20 }, (_, i) => p(`p${i}`, `line ${i}`)));
		await a.session.flush();
		const b = client([]);
		await b.session.pull();
		expect(b.store.state.blocks).toEqual(a.store.state.blocks);
		a.store.update("p3", () => p("p3", "by a"));
		b.store.update("p3", () => p("p3", "by b"));
		b.store.update("p9", () => p("p9", "nine"));
		await a.session.flush();
		await b.session.flush();
		await a.session.pull();
		const texts = a.store.state.blocks.map((block) => block.content?.[0]?.text);
		expect(texts.slice(3, 5)).toEqual(["by a", "by b"]);
		expect(texts).toContain("nine");
		expect(b.store.state.blocks).toEqual(a.store.state.blocks);
		a.session.destroy();
		b.session.destroy();
	});

	it("keeps two libraries in step", async () => {
		type Props = { updatedAt: number };
		class Device {
			notes = new Map<string, Props>();
			texts = new Map<string, Block[]>();
			private kept = new Map<string, unknown>();
			sync = createLibrarySync({
				url: base,
				pushDelay: 60_000,
				pullInterval: 0,
				state: {
					get: async (key) => structuredClone(this.kept.get(key)),
					set: async (key, value) =>
						void this.kept.set(key, structuredClone(value)),
					delete: async (key) => void this.kept.delete(key),
				},
				host: {
					items: () =>
						[...this.notes].map(([id, props]) => ({
							id,
							type: "note",
							props: { ...props },
							version: props.updatedAt,
						})),
					put: async ({ id, props }, blocks) => {
						this.notes.set(id, props as Props);
						if (blocks) this.texts.set(id, blocks);
					},
					remove: async (ids) => ids.forEach((id) => this.erase(id)),
					read: async (id) => this.texts.get(id) ?? null,
				},
			});
			erase(id: string) {
				this.notes.delete(id);
				this.texts.delete(id);
			}
			all() {
				return [...this.notes].sort().map((note) => {
					return [...note, this.texts.get(note[0])];
				});
			}
		}
		const pick = random(23);
		const devices = [new Device(), new Device()];
		const written: string[] = [];
		for (let step = 0; step < 120; step++) {
			const device = devices[pick(2)];
			if (pick(5) === 0) {
				await device.sync.sync();
				continue;
			}
			// Many blocks: several pages of `MAX_PULL`.
			const id = `n${pick(3)}`;
			const blocks = [...(device.texts.get(id) ?? [])];
			const block = { id: `l${step}`, type: "paragraph", props: {} };
			const text = `line ${step}`;
			blocks.splice(pick(blocks.length + 1), 0, {
				...block,
				content: [{ text }],
			});
			written.push(text);
			device.texts.set(id, blocks);
			device.notes.set(id, { updatedAt: step });
			device.sync.changed();
		}
		const [a, b] = devices;
		for (const device of [a, b, a, b, a]) await device.sync.sync();
		expect(b.all()).toEqual(a.all());
		const lines = [...a.texts.values()].flat().map((b) => b.content?.[0].text);
		expect(lines.sort()).toEqual(written.sort());

		a.erase("n0");
		for (const device of [a, b]) await device.sync.sync();
		expect([...b.notes.keys()].sort()).toEqual(["n1", "n2"]);
		for (const { sync } of devices) sync.destroy();
	});

	it("keeps sealed blocks, files and versions, and nothing to read", async () => {
		const folder = mkdtempSync(join(tmpdir(), "yueditor-files-"));
		const data = join(folder, "sync.db");
		const files = join(folder, "files");
		const server = spawn(binary, ["127.0.0.1:0", data], {
			env: { FILES: files },
			stdio: ["ignore", "pipe", "inherit"],
		});
		try {
			const url = await new Promise<string>((resolve) => {
				server.stdout.once("data", (line) =>
					resolve(`http://${String(line).trim().split(" ").pop()}/api`),
				);
			});
			const keys = await createVault({ url }, "correct horse");
			expect(await openVault({ url }, "correct horse")).toBeTruthy();
			const noise = Array.from({ length: 90_000 }, (_, i) =>
				String.fromCharCode((i * i * 31 + (i >> 3)) % 256),
			).join("");
			const picture: Block = {
				id: "i",
				type: "image",
				props: { src: `data:image/png;base64,${btoa(noise)}` },
			};
			const text: Block = {
				id: "t",
				type: "paragraph",
				props: {},
				content: [{ text: "geheime Notiz" }],
			};
			const codec = createVaultCodec({ url, keys });
			const open = (blocks: Block[]) => {
				const store = new EditorStore(blocks);
				const kv = new MemoryKV();
				const options = { url, docId: "sealed", codec, kv, pullInterval: 0 };
				return { store, session: createHttpSync(options).connect(store) };
			};
			const a = open([text, picture]);
			await a.session.flush();
			const b = open([]);
			await b.session.pull();
			expect(b.store.state.blocks).toEqual([text, picture]);
			a.session.destroy();
			b.session.destroy();

			const versions = [new MemoryKV(), new MemoryKV()].map((store) => {
				const kept = new Map<string, unknown>();
				const state = {
					get: async (key: string) => kept.get(key),
					set: async (key: string, value: unknown) => void kept.set(key, value),
					delete: async (key: string) => void kept.delete(key),
				};
				return {
					list: new StoredVersionStore(store, { capture: () => ({ blocks: [] }) }),
					sync: createVersionSync({ url, keys, store, state }),
				};
			});
			const [here, there] = versions;
			await here.list.create("d", { kind: "manual", name: "Erste" }, { blocks: [text, picture] });
			await here.sync.sync("d");
			await there.sync.sync("d");
			expect((await there.list.list("d")).map(({ name }) => name)).toEqual(["Erste"]);

			const stored = readdirSync(files, { recursive: true, withFileTypes: true })
				.filter((each) => each.isFile())
				.map((each) => readFileSync(join(each.parentPath, each.name)));
			// The note and its version have the same picture.
			expect(stored).toHaveLength(1);
			for (const bytes of [readFileSync(data), ...stored])
				for (const word of ["geheime", "Erste", "image", "correct", noise.slice(9, 40)])
					expect(bytes.includes(word, 0, "latin1")).toBe(false);
		} finally {
			server.kill();
			rmSync(folder, { recursive: true, force: true });
		}
	});
});
