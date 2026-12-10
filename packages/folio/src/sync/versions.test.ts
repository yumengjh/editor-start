import { describe, expect, it } from "vitest";
import { createServerCore } from "../../../server/src/core";
import { createFetchHandler } from "../../../server/src/fetch";
import { createMemoryStorage } from "../../../server/src/storage/memory";
import type { Block } from "../model/types";
import { EditorStore } from "../store/store";
import { createVersionController } from "../versions/integration/controller";
import { MemoryKV } from "../versions/store/kv";
import { createHttpSync } from "./http";

const p = (id: string, text = id): Block => ({
	id,
	type: "paragraph",
	props: {},
	content: [{ text }],
});
const text = (blocks: readonly Block[]) =>
	blocks.map((b) => b.content?.[0]?.text ?? "").join(" | ");

function setup() {
	const stores = new Map<string, MemoryKV>();
	const core = createServerCore<undefined>({
		storage: createMemoryStorage(),
		authorize: () => true,
		versions: {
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
	const handle = createFetchHandler(core, { prefix: "/api" });
	const fetch: typeof globalThis.fetch = async (input, init) =>
		handle(new Request(new URL(String(input), "http://host"), init));
	const open = (blocks: Block[]) => {
		const provider = createHttpSync({
			url: "/api",
			docId: "doc",
			fetch,
			pushDelay: 60_000,
			pullInterval: 0,
			kv: new MemoryKV(),
			versions: true,
		});
		const store = new EditorStore(blocks);
		const session = provider.connect(store);
		const backend = provider.versions;
		if (!backend) throw new Error("no backend");
		const controller = createVersionController({
			store,
			docId: "doc",
			backend,
			auto: false,
		});
		return { store, session, controller, provider };
	};
	return { core, open };
}

describe("server versions in the editor", () => {
	it("saves on the server after pushing, then compares and restores like local versions", async () => {
		const { core, open } = setup();
		const a = open([p("a", "one"), p("b", "two")]);
		await a.session.flush();

		// Unpushed edits are pushed before the version is saved.
		a.store.update("b", () => p("b", "two edited"));
		const saved = await a.controller.save("草稿");
		expect(saved).toMatchObject({ kind: "manual", name: "草稿" });
		expect(text(await a.controller.blocksOf(saved.id))).toBe(
			"one | two edited",
		);
		expect(await core.versions.list(undefined, "doc")).toHaveLength(2);

		// Another device sees the version and restores it after more edits.
		const b = open([]);
		await b.session.pull();
		b.store.update("a", () => p("a", "ONE"));
		await b.session.flush();
		const listed = await b.controller.list();
		expect(listed.map((v) => v.name ?? v.trigger)).toEqual([
			"草稿",
			"interval",
		]);
		const comparison = await b.controller.compare(saved.id, null);
		expect(comparison.changes.map((c) => c.kind)).toEqual(["modified"]);
		expect(await b.controller.restore(saved.id)).toBe(true);
		expect(text(b.store.state.blocks)).toBe("one | two edited");
		await b.session.flush();
		expect(text((await core.getDocument("doc"))?.blocks ?? [])).toBe(
			"one | two edited",
		);

		await b.controller.update(saved.id, { name: "定稿" });
		expect((await a.controller.get(saved.id))?.name).toBe("定稿");
		await a.controller.remove(saved.id);
		expect(await b.controller.get(saved.id)).toBeUndefined();
		for (const device of [a, b]) {
			device.controller.dispose();
			device.session.destroy();
		}
	});
});
