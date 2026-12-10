import { MemoryKV } from "@yumg/yueditor/versions";
import { describe, expect, it } from "vitest";
import { createServerCore } from "./core";
import { createFetchHandler } from "./fetch";
import { createMemoryStorage } from "./storage/memory";
import { paragraph, SimClient } from "./testing";
import type { Action } from "./types";

type Ctx = { user: string; deny?: Action[] };

function setup(options: { versions?: boolean; safePointBlocks?: number } = {}) {
	const clock = { t: 1_000_000 };
	const stores = new Map<string, MemoryKV>();
	const errors: unknown[] = [];
	const core = createServerCore<Ctx>({
		storage: createMemoryStorage(),
		authorize: (ctx, _doc, action) => !ctx.deny?.includes(action),
		now: () => clock.t,
		onError: (error) => errors.push(error),
		identify: (ctx) => ctx.user,
		policy: { safePointBlocks: options.safePointBlocks ?? 200 },
		versions:
			options.versions === false
				? undefined
				: {
						kv: (docId) => {
							let kv = stores.get(docId);
							if (!kv) {
								kv = new MemoryKV();
								stores.set(docId, kv);
							}
							return kv;
						},
					},
	});
	const handle = createFetchHandler(core, {
		prefix: "/api",
		context: (request) => ({
			user: request.headers.get("x-user") ?? "anon",
			deny: (request.headers.get("x-deny")?.split(",") ?? []) as Action[],
		}),
		onError: () => {},
	});
	return { core, clock, handle, errors };
}

const me: Ctx = { user: "me" };

async function edit(
	client: SimClient<Ctx>,
	mutate: (blocks: typeof client.local) => typeof client.local,
) {
	client.local = mutate(client.local);
	await client.sync();
}

function textOf(block: unknown): string {
	const content = (block as { content?: { text: string }[] }).content;
	return content?.map((run) => run.text).join("") ?? "";
}

describe("server versions", () => {
	it("is off unless configured", async () => {
		const { core } = setup({ versions: false });
		const info = await core.info(me, "d");
		expect(info.features.versions).toBe(false);
		expect(info.can.version).toBe(false);
		await expect(core.versions.list(me, "d")).rejects.toMatchObject({
			code: "unsupported",
		});
	});

	it("saves an automatic version on the first push and then at most every 30 minutes", async () => {
		const { core, clock, errors } = setup();
		const client = new SimClient(core, "d", me);
		await client.pull();
		await edit(client, () => [paragraph("a", "one")]);
		let list = await core.versions.list(me, "d");
		expect(list).toHaveLength(1);
		expect(list[0]).toMatchObject({
			kind: "auto",
			trigger: "interval",
			contributors: ["me"],
		});
		expect(list[0].cursor).toBe(client.cursor);

		clock.t += 60_000;
		await edit(client, (blocks) => [...blocks, paragraph("b", "two")]);
		expect(await core.versions.list(me, "d")).toHaveLength(1);

		clock.t += 31 * 60_000;
		await edit(client, (blocks) => [...blocks, paragraph("c", "three")]);
		list = await core.versions.list(me, "d");
		expect(list).toHaveLength(2);
		expect(list[0].stats.blocks).toBe(3);
		expect(errors).toEqual([]);
	});

	it("keeps the state before a push that changes many blocks", async () => {
		const { core, clock } = setup({ safePointBlocks: 2 });
		const client = new SimClient(core, "d", me);
		await client.pull();
		await edit(client, () => [paragraph("a", "one")]);
		clock.t += 1_000;
		await edit(client, (blocks) => [...blocks, paragraph("b", "two")]);
		clock.t += 1_000;
		await edit(client, (blocks) => [
			...blocks,
			paragraph("c", "c"),
			paragraph("e", "e"),
			paragraph("f", "f"),
		]);
		const list = await core.versions.list(me, "d");
		expect(list.map((v) => [v.trigger, v.stats.blocks])).toEqual([
			["before-bulk", 2],
			["interval", 1],
		]);

		// The same state is not saved twice.
		clock.t += 1_000;
		await edit(client, (blocks) => [
			...blocks,
			paragraph("g", "g"),
			paragraph("h", "h"),
			paragraph("i", "i"),
		]);
		expect(await core.versions.list(me, "d")).toHaveLength(3);
	});

	it("serves versions over HTTP: create, list, rename, read content, delete", async () => {
		const { core, handle } = setup();
		await core.importDocument("d", [
			paragraph("a", "Alpha"),
			paragraph("b", "Beta"),
		]);
		const call = (
			method: string,
			path: string,
			body?: unknown,
			extra: Record<string, string> = {},
		) =>
			handle(
				new Request(`http://host/api/docs/d/versions${path}`, {
					method,
					headers: {
						"x-user": "me",
						"content-type": "application/json",
						...extra,
					},
					body: body === undefined ? undefined : JSON.stringify(body),
				}),
			);

		const created = await call("POST", "", { name: "发布前" });
		expect(created.status).toBe(201);
		const version = await created.json();
		expect(version).toMatchObject({
			kind: "manual",
			name: "发布前",
			contributors: ["me"],
		});

		const listed = await (await call("GET", "?limit=10")).json();
		expect(listed.versions.map((v: { id: string }) => v.id)).toEqual([
			version.id,
		]);

		const id = encodeURIComponent(version.id);
		const renamed = await (
			await call("PATCH", `/${id}`, { name: "定稿", pinned: true })
		).json();
		expect(renamed).toMatchObject({ name: "定稿", pinned: true });

		const manifests = await (
			await call("POST", "/manifests", { ids: [version.id] })
		).json();
		const root = manifests.nodes[manifests.roots[0].hash];
		expect(root.level).toBe(0);
		const hashes = root.entries.map((entry: { hash: string }) => entry.hash);
		const content = await (await call("POST", "/blocks", { hashes })).json();
		expect(hashes.map((hash: string) => textOf(content.blocks[hash]))).toEqual([
			"Alpha",
			"Beta",
		]);

		expect(
			(
				await call("DELETE", `/${id}`, undefined, {
					"x-deny": "version.delete",
				})
			).status,
		).toBe(403);
		expect((await call("PATCH", `/${id}`, { name: 3 })).status).toBe(400);
		expect((await call("POST", "/manifests", { ids: ["nope"] })).status).toBe(
			404,
		);
		expect((await call("DELETE", `/${id}`)).status).toBe(204);
		expect((await (await call("GET", "")).json()).versions).toEqual([]);
	});

	it("reports what the caller may do with versions", async () => {
		const { core } = setup();
		const info = await core.info({ user: "me", deny: ["version.delete"] }, "d");
		expect(info.features.versions).toBe(true);
		expect(info.can).toMatchObject({ version: true, deleteVersion: false });
	});

	it("restores a version as an ordinary commit that other clients pull", async () => {
		const { core, clock } = setup();
		const alice = new SimClient(core, "d", { user: "alice" });
		await alice.pull();
		await edit(alice, () => [
			paragraph("a", "A"),
			paragraph("b", "B"),
			paragraph("c", "C"),
		]);
		const saved = await core.versions.create(me, "d", { name: "三段" });
		const bob = new SimClient(core, "d", { user: "bob" });
		await bob.pull();

		clock.t += 1_000;
		await edit(alice, () => [
			paragraph("c", "C"),
			paragraph("a", "A2"),
			paragraph("x", "new"),
		]);
		const restored = await core.versions.restore(me, "d", saved.id);

		await bob.pull();
		expect(bob.local.map((b) => [b.id, textOf(b)])).toEqual([
			["a", "A"],
			["b", "B"],
			["c", "C"],
		]);
		expect(bob.cursor).toBe(restored.cursor);
		const list = await core.versions.list(me, "d");
		expect(list[0]).toMatchObject({ kind: "auto", trigger: "before-restore" });
		await expect(
			core.versions.restore({ user: "me", deny: ["write"] }, "d", saved.id),
		).rejects.toMatchObject({
			code: "forbidden",
		});
		await expect(
			core.versions.restore(me, "d", "missing"),
		).rejects.toMatchObject({ code: "not-found" });
	});
});
