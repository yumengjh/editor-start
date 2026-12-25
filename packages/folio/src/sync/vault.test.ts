import { beforeAll, describe, expect, it } from "vitest";
import { createServerCore } from "../../../server/src/core";
import { createFetchHandler } from "../../../server/src/fetch";
import { createMemoryStorage } from "../../../server/src/storage/memory";
import type { Block } from "../model/types";
import type { VersionEvent } from "../versions/integration/controller";
import { MemoryKV } from "../versions/store/kv";
import { StoredVersionStore } from "../versions/store/versionStore";
import { fakeBlobs } from "./blobs.fixture";
import {
	changeVaultPassword,
	createVault,
	createVaultCodec,
	hasVault,
	openVault,
	type VaultKeys,
	wrapKeysForAgent,
} from "./vault";
import { createVersionSync } from "./versionSync";

const p = (id: string, text: string): Block => ({
	id,
	type: "paragraph",
	props: {},
	content: [{ text }],
});
const base64 = (size: number, seed: number) =>
	btoa(
		Array.from({ length: size }, (_, i) =>
			String.fromCharCode((i * i * seed + i * 7) % 256),
		).join(""),
	);
const picture = (id: string, seed: number, size = 60_000): Block => ({
	id,
	type: "image",
	props: { src: `data:image/png;base64,${base64(size, seed)}`, width: 300 },
});

function server() {
	const core = createServerCore<undefined>({
		storage: createMemoryStorage(),
		authorize: () => true,
	});
	const handle = createFetchHandler(core, { prefix: "/api" });
	const blobs = fakeBlobs();
	const srv = {
		core,
		blobs,
		sent: [] as string[],
		requests: [] as string[],
		url: "/api",
		headers: { authorization: "Bearer key" },
		fetch: (async (input, init) => {
			const url = new URL(String(input), "http://host");
			srv.requests.push(`${init?.method} ${url.pathname}`);
			if (typeof init?.body === "string") srv.sent.push(init.body);
			const request = new Request(url, init);
			return (await blobs.handle(request)) ?? handle(request);
		}) as typeof fetch,
	};
	return srv;
}

let keys: VaultKeys;
beforeAll(async () => {
	keys = await createVault(server(), "correct horse");
});

describe("the vault", () => {
	it("opens with its password, also after that was changed", async () => {
		const srv = server();
		expect(await hasVault(srv)).toBe(false);
		await expect(openVault(srv, "pass")).rejects.toMatchObject({
			code: "missing",
		});
		const mine = await createVault(srv, "pass é");
		expect(await hasVault(srv)).toBe(true);
		await expect(createVault(srv, "other")).rejects.toMatchObject({
			code: "exists",
		});
		await expect(openVault(srv, "pass")).rejects.toMatchObject({
			code: "password",
		});
		const sealed = await createVaultCodec({ ...srv, keys: mine }).seal(
			p("1", "text"),
			"doc",
		);
		await changeVaultPassword(srv, "pass é", "next");
		await expect(openVault(srv, "pass é")).rejects.toMatchObject({
			code: "password",
		});
		const theirs = await openVault(srv, "next");
		const codec = createVaultCodec({ ...srv, keys: theirs });
		expect(await codec.open(sealed, "doc")).toEqual(p("1", "text"));
		expect(srv.sent.join()).not.toMatch(/pass|next/);
	});

	it("gives back every block as it was, and shows nothing of it", async () => {
		const srv = server();
		const codec = createVaultCodec({ ...srv, keys });
		const odd = `data:text/plain;base64,${"A".repeat(40_001)}`;
		const blocks: Block[] = [
			p("1", "geheim 🐟 \ud800"),
			{ id: "2", type: "divider", props: {} },
			picture("3", 3),
			picture("3b", 5, 60_001),
			picture("3c", 5, 60_002),
			// Would come back as something else, if taken for a file.
			{ id: "4", type: "file", props: { a: odd, b: `${odd}AB=` } },
			{ id: "5", type: "code", props: { text: "geheim ".repeat(9000) } },
			{
				id: "6",
				type: "board",
				props: { items: [1, { deep: ["x", picture("", 3).props.src] }, null] },
			},
			// Many short strings are long together.
			{
				id: "7",
				type: "table",
				props: {
					rows: Array.from({ length: 4000 }, (_, i) => [`geheim ${i}`, i]),
				},
			},
		];
		for (const block of blocks) {
			const sealed = await codec.seal(block, "doc");
			srv.sent.push(JSON.stringify(sealed));
			expect(JSON.stringify(sealed).length).toBeLessThan(60_000);
			expect(await codec.open(sealed, "doc")).toEqual(block);
		}
		expect(srv.sent.join()).not.toMatch(/geheim|image|board/);
		// The same picture in two blocks is there once.
		expect(srv.blobs.files.size).toBe(7);
		// Its bytes, not their base64.
		const sizes = [...srv.blobs.files.values()].map((file) => file.length);
		expect(sizes.filter((size) => size > 60_000 && size < 60_100)).toHaveLength(
			3,
		);
	});

	it("refuses what was not sealed for this place, or not at all", async () => {
		const srv = server();
		const codec = createVaultCodec({ ...srv, keys });
		const sealed = await codec.seal(p("1", "text"), "doc");
		const damaged = { code: "damaged" };
		await expect(codec.open(sealed, "other")).rejects.toMatchObject(damaged);
		await expect(
			codec.open({ ...sealed, id: "2" }, "doc"),
		).rejects.toMatchObject(damaged);
		await expect(codec.open(p("1", "text"), "doc")).rejects.toMatchObject(
			damaged,
		);
		const large = await codec.seal(picture("3", 3), "doc");
		const [name] = srv.blobs.files.keys();
		const other = await codec.seal(picture("4", 4), "doc");
		const [second] = (other.props as { blobs: string[] }).blobs;
		srv.blobs.files.set(name, srv.blobs.files.get(second) as Uint8Array);
		await expect(codec.open(large, "doc")).rejects.toMatchObject(damaged);
		srv.blobs.files.delete(name);
		await expect(codec.open(large, "doc")).rejects.toMatchObject({
			code: "blob-missing",
		});
	});

	it("sends a file once, fetches none that is here, and none of it with the key when it is elsewhere", async () => {
		const srv = server();
		srv.blobs.elsewhere = true;
		const codec = createVaultCodec({ ...srv, keys });
		const block = picture("1", 3);
		const sealed = await codec.seal(block, "doc");
		await codec.seal({ ...block, id: "2" }, "doc");
		expect(srv.requests).toEqual([
			"POST /api/blobs/check",
			expect.stringMatching(/^PUT \/[0-9a-f]{64}$/),
			"POST /api/blobs/stored",
		]);
		// Another device has it already.
		srv.requests.length = 0;
		await createVaultCodec({ ...srv, keys }).seal(block, "doc");
		expect(srv.requests).toEqual(["POST /api/blobs/check"]);

		srv.requests.length = 0;
		const near = { ...block, props: { ...block.props, width: 100 } };
		expect(await codec.open(sealed, "doc", near)).toEqual(block);
		expect(srv.requests).toEqual([]);
		expect(await codec.open(sealed, "doc")).toEqual(block);
		expect(srv.requests).toHaveLength(2);

		// The storage lost it, and the server does not know yet.
		srv.requests.length = 0;
		srv.blobs.lost = [...srv.blobs.files.keys()];
		await expect(codec.open(sealed, "doc")).rejects.toMatchObject({
			code: "blob-missing",
		});
		expect(srv.requests.at(-1)).toBe("POST /api/blobs/stored");
	});
});

describe("the keys for an agent", () => {
	const AGENT = `ym_${"0123456789abcdefghjkmnpqrstvwxyz".repeat(2).slice(0, 40)}`;
	const bytes = (text: string) =>
		Uint8Array.from(atob(text), (c) => c.charCodeAt(0));
	/** As the server does it, written out once more. */
	async function open(wrapped: string, agentKey: string) {
		const utf8 = (text: string) => new TextEncoder().encode(text);
		const about = utf8("yueditor agent 1");
		const from = await crypto.subtle.importKey(
			"raw",
			utf8(agentKey),
			"HKDF",
			false,
			["deriveKey"],
		);
		const key = await crypto.subtle.deriveKey(
			{ name: "HKDF", hash: "SHA-256", salt: new Uint8Array(), info: about },
			from,
			{ name: "AES-GCM", length: 256 },
			false,
			["decrypt"],
		);
		const all = bytes(wrapped);
		const both = await crypto.subtle.decrypt(
			{ name: "AES-GCM", iv: all.subarray(0, 12), additionalData: about },
			key,
			all.subarray(12),
		);
		const hmac = { name: "HMAC", hash: "SHA-256" };
		return {
			seal: await crypto.subtle.importKey(
				"raw",
				both.slice(0, 32),
				"AES-GCM",
				false,
				["encrypt", "decrypt"],
			),
			name: await crypto.subtle.importKey("raw", both.slice(32), hmac, false, [
				"sign",
			]),
		};
	}

	it("open what the devices seal, and name files as they do", async () => {
		const srv = server();
		const mine = await createVault(srv, "correct horse");
		const sealed = await createVaultCodec({ ...srv, keys: mine }).seal(
			picture("a", 3),
			"doc",
		);
		const wrapped = await wrapKeysForAgent(srv, "correct horse", AGENT);
		expect(bytes(wrapped)).toHaveLength(12 + 64 + 16);
		const codec = createVaultCodec({
			...srv,
			keys: await open(wrapped, AGENT),
		});
		expect(await codec.open(sealed, "doc")).toEqual(picture("a", 3));
		const again = await codec.seal(picture("a", 3), "doc");
		expect(again.props.blobs).toEqual(sealed.props.blobs);
		await expect(open(wrapped, `${AGENT.slice(0, -1)}0`)).rejects.toThrow();
		// Another password does not change them.
		await changeVaultPassword(srv, "correct horse", "battery staple");
		const later = await wrapKeysForAgent(srv, "battery staple", AGENT);
		expect(later).not.toBe(wrapped);
		await expect(
			createVaultCodec({ ...srv, keys: await open(later, AGENT) }).open(
				sealed,
				"doc",
			),
		).resolves.toEqual(picture("a", 3));
	});

	it("are not given without the password, or for a key one could guess", async () => {
		const srv = server();
		await expect(wrapKeysForAgent(srv, "pass", AGENT)).rejects.toMatchObject({
			code: "missing",
		});
		await createVault(srv, "pass");
		await expect(wrapKeysForAgent(srv, "word", AGENT)).rejects.toMatchObject({
			code: "password",
		});
		await expect(wrapKeysForAgent(srv, "pass", "ym_short")).rejects.toThrow(
			RangeError,
		);
		// The server hears nothing of the key.
		await wrapKeysForAgent(srv, "pass", AGENT);
		expect(srv.sent.join()).not.toContain(AGENT);
	});
});

describe("versions", () => {
	class Device {
		kv = new MemoryKV();
		time = 1000;
		versions = new StoredVersionStore(this.kv, {
			capture: () => ({ blocks: [] }),
			now: () => this.time++,
		});
		events: string[] = [];
		kept = new Map<string, unknown>();
		now: Block[] | null = null;
		sync;
		constructor(srv: ReturnType<typeof server>) {
			this.sync = createVersionSync({
				...srv,
				keys,
				store: this.kv,
				state: {
					get: async (key) => structuredClone(this.kept.get(key)),
					set: async (key, value) =>
						void this.kept.set(key, structuredClone(value)),
					delete: async (key) => void this.kept.delete(key),
				},
				read: async () => this.now,
				onChange: (_, event: VersionEvent) => this.events.push(event.type),
			});
		}
		save(blocks: Block[], name?: string) {
			const kind = name ? "manual" : "auto";
			return this.versions.create("note", { kind, name }, { blocks });
		}
		async all() {
			const out = [];
			for (const { root, ...info } of await this.versions.list("note")) {
				const { roots, store } = await this.versions.loadManifests([info.id]);
				out.push({ ...info, count: roots[0].count, root: store.get(root) });
			}
			return out;
		}
	}

	it("come to another device, and go from it when they are deleted", async () => {
		const srv = server();
		const [a, b] = [new Device(srv), new Device(srv)];
		b.time = 5000;
		const image = picture("i", 3);
		const first = await a.save([p("1", "one"), image], "Erste");
		await a.save([p("1", "one"), p("2", "two"), image]);
		await a.sync.sync("note");
		expect(srv.sent.join()).not.toMatch(/Erste|one/);
		// Two versions with the same picture: it is there once.
		expect(srv.blobs.files.size).toBe(1);

		await b.save([p("1", "own"), image]);
		b.now = [image];
		srv.requests.length = 0;
		await b.sync.sync("note");
		expect(
			srv.requests.filter((each) => /links|GET.*blobs/.test(each)),
		).toEqual([]);
		expect(b.events).toEqual(["created", "created"]);
		await a.sync.sync("note");
		expect(await a.all()).toEqual(await b.all());
		expect(await a.all()).toHaveLength(3);

		// Each changes something else about the same one.
		await a.versions.update(first.id, { pinned: true });
		await b.versions.update(first.id, { note: "Notiz" });
		await a.sync.sync("note");
		await b.sync.sync("note");
		await a.sync.sync("note");
		expect(await a.versions.get(first.id)).toMatchObject({
			name: "Erste",
			note: "Notiz",
			pinned: true,
		});
		expect(await a.all()).toEqual(await b.all());

		await b.versions.remove(first.id);
		await b.sync.sync("note");
		await a.sync.sync("note");
		expect(a.events.at(-1)).toBe("removed");
		expect(await a.versions.get(first.id)).toBeUndefined();
		expect(await a.all()).toHaveLength(2);
		srv.sent.length = 0;
		await a.sync.sync("note");
		expect(srv.sent).toEqual([]);
	});

	it("are all gone with their document, on a device that never saw them too", async () => {
		const srv = server();
		const [a, b] = [new Device(srv), new Device(srv)];
		await a.save([p("1", "one")], "Eins");
		await a.sync.sync("note");
		await b.sync.erase("note");
		expect((await srv.core.getDocument("versions.note"))?.blocks).toEqual([]);
		expect(await b.all()).toEqual([]);
		await a.sync.sync("note");
		expect(await a.all()).toEqual([]);
	});
});
