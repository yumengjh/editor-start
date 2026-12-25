/*
 * Writes `library.json`: what the editor's own sync leaves on a real server,
 * and what was in it. Only needed again when the format changes; everything is
 * random, so the whole file changes then.
 *
 *   cargo build --example serve --manifest-path packages/server-rs/Cargo.toml
 *   node packages/mcp-rs/tests/fixtures/make.mjs <serve> [<dist of @yumg/yueditor>]
 */
import { spawn } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = (path) => fileURLToPath(new URL(path, import.meta.url));
const [binary, dist = here("../../../folio/dist")] = process.argv.slice(2);
if (!binary) throw new Error("Which server?");
const load = (name) => import(pathToFileURL(resolve(dist, name)));
const sync = await load("sync.js");
const { canonicalizeBlock, MemoryKV, StoredVersionStore } = await load("versions.js");

const PASSWORD = "only for this test";
/** Not of anybody's: made up for this file. */
const AGENT = "ym_test_0000000000000000000000000000000000000000";
const subtle = crypto.subtle;
const utf8 = (text) => new TextEncoder().encode(text);
const base64 = (bytes) => Buffer.from(bytes).toString("base64");

/* ---------------------------------- content ------------------------------- */

const paragraph = (id, ...content) => ({ id, type: "paragraph", props: {}, content });
/** Not compressible, and the same each time. */
function noise(size, seed) {
	const bytes = new Uint8Array(size);
	for (let i = 0, x = seed; i < size; i++) {
		x = (Math.imul(x, 1664525) + 1013904223) >>> 0;
		bytes[i] = x >>> 24;
	}
	return bytes;
}
const picture = `data:image/png;base64,${base64(noise(30_000, 1))}`;
/** Short enough to stay in its block. */
const small = `data:image/png;base64,${base64(noise(600, 3))}`;
/** Its bytes do not end where a group of three does. */
const second = `data:image/webp;base64,${base64(noise(25_001, 2))}`;
/** Longer than 32768 characters, but no data URL. */
const long = "床前明月光，疑是地上霜。🌕\n".repeat(2_600);

const first = [
	{ id: "h", type: "heading", props: { level: 1 }, content: [{ text: "旅行计划 🧳" }] },
	paragraph("p1", { text: "先到" }, { text: "京都", marks: { bold: true, color: "red" } }, { text: "，再到 naïve café 👩‍👩‍👧‍👦\u2028\u0001\"\\/" }),
	paragraph("empty"),
	// Not a marker of a light read, although it looks like one.
	paragraph("sham", { text: `yueditor:file/${"0123456789abcdef".repeat(4)}` }),
	// Compressed.
	paragraph("p2", { text: "很长的一段，压缩以后更小。".repeat(60) }),
	{ id: "pic", type: "image", props: { src: picture, alt: "照片", width: 0.5, tiny: 1e-7 } },
	{
		id: "t",
		type: "table",
		props: { rows: [[[{ text: "一" }], [{ text: "二" }]], [[], [{ text: "三", marks: { link: "https://example.com/?a=1&b=<鱼>" } }]]], header: true },
	},
	{ id: "code", type: "code", props: { language: "text", code: long } },
	{ id: "file", type: "attachment", props: { src: second, name: "票.webp", size: 25_001 } },
];
/** As yueboard has it: many short strings, too much for the block, and a picture twice with another one. */
const board = {
	id: "board",
	type: "board",
	props: {
		data: {
			elements: [
				{ id: "i1", type: "image", src: picture, x: 0 },
				...Array.from({ length: 900 }, (_, i) => ({ id: `s${i}`, type: "note", text: `第 ${i} 个形状 ✏️`, x: i / 8, done: i % 3 === 0, more: [null, -1.5] })),
				{ id: "i2", type: "image", src: second },
				{ id: "tiny", type: "image", src: small },
				{ id: "i3", type: "image", src: picture },
			],
		},
	},
};
/** Of an application: nobody else knows which of these is a picture. */
const card = { id: "card", type: "card", props: { cover: second, body: long } };

/* ----------------------------------- sync --------------------------------- */

const folder = mkdtempSync(join(tmpdir(), "yueditor-fixture-"));
const file = join(folder, "test.db");
const server = spawn(binary, ["127.0.0.1:0", file], {
	env: { ...process.env, FILES: join(folder, "files") },
	stdio: ["ignore", "pipe", "inherit"],
});
try {
	const parts = Object.entries(await make()).map((part) => part.map((each) => JSON.stringify(each)).join(": "));
	writeFileSync(here("library.json"), `{\n${parts.join(",\n")}\n}\n`);
} finally {
	server.kill();
	rmSync(folder, { recursive: true, force: true });
}

async function make() {
	const address = await new Promise((done, failed) => {
		server.on("error", failed);
		server.on("exit", () => failed(new Error("The server ended")));
		server.stdout.on("data", (text) => done(/listening on (\S+)/.exec(text)[1]));
	});
	const at = { url: `http://${address}/api` };
	const keys = await sync.createVault(at, PASSWORD);

	function device(name) {
		const items = new Map();
		const documents = new Map();
		const state = memory();
		const library = sync.createLibrarySync({
			...at,
			name,
			state,
			pullInterval: 0,
			codec: sync.createVaultCodec({ ...at, keys }),
			host: {
				items: () => [...items.values()],
				async put(item, blocks) {
					items.set(item.id, item);
					if (blocks) documents.set(item.id, blocks);
				},
				async remove(ids) {
					for (const id of ids) items.delete(id);
				},
				read: async (id) => documents.get(id) ?? null,
			},
		});
		return {
			items,
			documents,
			library,
			put(id, type, props, blocks, version = 1) {
				if (blocks) documents.set(id, blocks);
				items.set(id, { id, type, props, ...(blocks && { version }) });
				library.changed();
			},
		};
	}

	const notes = device("index");
	notes.put("b1", "notebook", { name: "旅行 ✈️", order: 1 });
	notes.put("n1", "note", { notebookId: "b1", updatedAt: 1766620800000, pinned: true }, first);
	notes.put("n2", "note", { notebookId: "b1", updatedAt: 2, title: "长" }, [paragraph("a", { text: "画" }), board]);
	notes.put("n3", "note", { updatedAt: 3 }, []);
	notes.put("n4", "note", { updatedAt: 5 }, [card]);
	notes.put("gone", "note", { updatedAt: 4 }, [paragraph("x", { text: "删掉的" })]);
	await notes.library.sync();
	// Blocks that moved, were added in between, and are gone.
	const [h, p1, empty, sham, p2, ...others] = first;
	const half = paragraph("half", { text: "切开的 \ud83d 字" });
	const later = [h, p2, half, p1, sham, ...others];
	notes.put("n1", "note", { notebookId: "b1", updatedAt: 1766620900000 }, later, 2);
	notes.items.delete("gone");
	await notes.library.sync();
	if (!empty || notes.library.error) throw new Error("Not in step");
	notes.library.destroy();

	const stickers = device("stickers");
	stickers.put("s1", "sticker", { name: "鱼" }, [{ id: "file", type: "sticker", props: { src: second } }]);
	await stickers.library.sync();
	stickers.library.destroy();

	const contents = { v1: first, v2: later, v3: [paragraph("a", { text: "短" }), board, card] };
	const kv = new MemoryKV();
	const store = new StoredVersionStore(kv, { capture: () => ({ blocks: [] }) });
	const save = (id, about) =>
		store.add(
			{ contributors: [], stats: { blocks: contents[id].length, chars: 12 }, ...about, id, docId: "n1", root: "", frontier: new Uint8Array() },
			contents[id],
		);
	// Not by age: that is for whoever reads them.
	await save("v2", { kind: "auto", trigger: "idle", createdAt: 2000 });
	await save("v1", { kind: "manual", name: "出发前 🌅", note: "给妈妈看", createdBy: "me", contributors: ["me", "她"], createdAt: 1000 });
	await save("v3", { kind: "auto", trigger: "before-restore", note: long, createdAt: 3000 });
	await store.update("v3", { pinned: true });
	const versions = sync.createVersionSync({ ...at, keys, store: kv, state: memory() });
	await versions.sync("n1");
	await versions.sync("n3");
	versions.destroy();
	if ((await store.list("n1")).length !== 3) throw new Error("Versions are missing");

	const raw = await rawKeys(at);
	const strings = ["", "鱼忘", "a\u0000\b\t\n\u000b\f\r\u001f\u007f\"\\/<>&'", "\u2028\u2029\ufeff\ufffd\u0085", "👩‍👩‍👧‍👦 🇨🇳 é e\u0301", "\u{10ffff}"];
	const names = [];
	for (const value of strings) names.push([value, await nameOf(raw.name, value)]);
	const wellFormed = (blocks) => JSON.parse(JSON.stringify(blocks).replaceAll("\\ud83d", "\ufffd"));
	const pictures = { "@picture": picture, "@second": second, "@long": long };
	const shown = (value) => {
		if (typeof value === "string") return Object.keys(pictures).find((name) => pictures[name] === value) ?? value;
		if (Array.isArray(value)) return value.map(shown);
		if (value && typeof value === "object")
			return Object.fromEntries(Object.entries(value).map(([name, each]) => [name, shown(each)]));
		return value;
	};
	return {
		note: "Made by make.mjs, with keys of its own that open nothing else.",
		agent: AGENT,
		wrapped: await wrapped(raw),
		names,
		...stored(),
		/** What stands for the long strings below. */
		long: Object.fromEntries(Object.entries(pictures).map(([name, value]) => [name, { value: value === long ? value.slice(0, value.length / 2_600) : value, times: value === long ? 2_600 : 1 }])),
		plain: shown({
			items: Object.fromEntries([...notes.items.values()].map(({ id, type, props }) => [id, { type, props }])),
			documents: wellFormed({ n1: later, n2: notes.documents.get("n2"), n3: [], n4: [card] }),
			stickers: wellFormed({ s1: stickers.documents.get("s1") }),
			// A version has the one form that a block is hashed in.
			versions: wellFormed(
				Object.fromEntries(
					Object.entries(contents).map(([id, blocks]) => [id, blocks.map((block) => ({ ...canonicalizeBlock(block), id: block.id }))]),
				),
			),
		}),
	};
}

function memory() {
	const all = new Map();
	return {
		get: async (key) => all.get(key),
		set: async (key, value) => void all.set(key, structuredClone(value)),
		delete: async (key) => void all.delete(key),
	};
}

/** The tables and files of the server as they are. */
function stored() {
	const db = new DatabaseSync(file);
	const all = (sql) => db.prepare(sql).all();
	const heads = all("SELECT doc_id AS doc, rev, updated_at FROM yueditor_heads ORDER BY doc_id");
	const blocks = all("SELECT doc_id AS doc, id, key, block, hash FROM yueditor_blocks ORDER BY doc_id, key, id");
	db.close();
	const files = {};
	for (const entry of readdirSync(join(folder, "files"), { recursive: true, withFileTypes: true }))
		if (entry.isFile()) files[entry.name] = base64(readFileSync(join(entry.parentPath, entry.name)));
	return { heads, blocks, files };
}

/* ----------------------------------- keys --------------------------------- */

/** The keys that `openVault` makes cannot be read: the same again, by hand. */
async function rawKeys({ url }) {
	const answer = await (await fetch(`${url}/docs/vault/changes?since=`)).json();
	const { salt, iterations, key } = answer.changes[0].block.props;
	const password = await subtle.importKey("raw", utf8(PASSWORD), "PBKDF2", false, ["deriveBits"]);
	const pbkdf2 = { name: "PBKDF2", hash: "SHA-256", salt: Buffer.from(salt, "base64"), iterations };
	const outer = await subtle.importKey("raw", await subtle.deriveBits(pbkdf2, password, 256), "AES-GCM", false, ["decrypt"]);
	const sealed = Buffer.from(key, "base64");
	const aes = { name: "AES-GCM", iv: sealed.subarray(0, 12), additionalData: utf8("yueditor vault 1") };
	const main = await subtle.decrypt(aes, outer, sealed.subarray(12));
	return { seal: await hkdf(main, "yueditor seal 1"), name: await hkdf(main, "yueditor name 1") };
}

async function hkdf(from, info) {
	const key = await subtle.importKey("raw", from, "HKDF", false, ["deriveBits"]);
	const how = { name: "HKDF", hash: "SHA-256", salt: new Uint8Array(), info: utf8(info) };
	return new Uint8Array(await subtle.deriveBits(how, key, 256));
}

/** As the application's client does it for a new agent. */
async function wrapped({ seal, name }) {
	const info = "yueditor agent 1";
	const key = await subtle.importKey("raw", await hkdf(utf8(AGENT), info), "AES-GCM", false, ["encrypt"]);
	const iv = crypto.getRandomValues(new Uint8Array(12));
	const both = new Uint8Array([...seal, ...name]);
	const sealed = await subtle.encrypt({ name: "AES-GCM", iv, additionalData: utf8(info) }, key, both);
	return base64(new Uint8Array([...iv, ...new Uint8Array(sealed)]));
}

async function nameOf(raw, value) {
	const key = await subtle.importKey("raw", raw, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
	return Buffer.from(await subtle.sign("HMAC", key, utf8(JSON.stringify(value)))).toString("hex");
}
