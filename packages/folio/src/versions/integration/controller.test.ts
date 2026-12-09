import { afterEach, describe, expect, it, vi } from "vitest";
import "../../blocks/schemas";
import { fromText, textOf } from "../../model/inline";
import type { Block } from "../../model/types";
import { EditorStore } from "../../store/store";
import { canonicalizeBlock } from "../canonical";
import type { AutoVersionClock } from "../store/autoRunner";
import { MemoryKV } from "../store/kv";
import type { VersionInfo } from "../store/versionStore";
import { createVersionController, type VersionController } from "./controller";

const MINUTE = 60_000;

// Reads the (possibly fake) global timers at call time.
const clock: AutoVersionClock = {
	now: () => Date.now(),
	setTimer(callback, delay) {
		const timer = setTimeout(callback, delay);
		return () => clearTimeout(timer);
	},
};

function paragraph(id: string, text = `text of ${id}`): Block {
	return { id, type: "paragraph", props: {}, content: fromText(text) };
}

function doc(count: number, prefix = "p"): Block[] {
	return Array.from({ length: count }, (_, i) => paragraph(`${prefix}${i}`));
}

/** Ids and content, for comparing documents across block identities. */
function shape(blocks: readonly Block[]) {
	return blocks.map((block) => ({ id: block.id, ...canonicalizeBlock(block) }));
}

function setup(blocks: Block[] = doc(6), auto = true) {
	const store = new EditorStore(blocks);
	const controller = createVersionController({
		store,
		docId: "doc",
		kv: new MemoryKV(),
		auto,
		clock,
	});
	controllers.push(controller);
	return { store, controller };
}

const controllers: VersionController[] = [];

afterEach(() => {
	for (const controller of controllers.splice(0)) controller.dispose();
	vi.useRealTimers();
});

/** Resolves with the next version the controller creates. */
function nextVersion(controller: VersionController): Promise<VersionInfo> {
	return new Promise((resolve) => {
		const off = controller.subscribe((event) => {
			if (event.type !== "created") return;
			off();
			resolve(event.version);
		});
	});
}

/** Let pending hashing and storage work finish (real timers only). */
const settle = () => new Promise((resolve) => setTimeout(resolve, 30));

/** Wait (real timers) until `ready` holds. */
async function until(ready: () => boolean) {
	for (let i = 0; i < 200 && !ready(); i++) await settle();
	expect(ready()).toBe(true);
}

/** Every version the controller creates from now on, in order. */
function record(controller: VersionController): VersionInfo[] {
	const created: VersionInfo[] = [];
	controller.subscribe((event) => {
		if (event.type === "created") created.push(event.version);
	});
	return created;
}

/** The blocks of a version, rebuilt through a comparison with nothing. */
async function contentOf(controller: VersionController, id: string) {
	const tree = await controller.comparer.tree(id);
	await controller.comparer.content.load(tree.entries.map((e) => e.hash));
	return tree.entries.map((entry) => ({
		id: entry.id,
		...canonicalizeBlock(
			controller.comparer.content.get(entry.hash) as Omit<Block, "id">,
		),
	}));
}

function edit(store: EditorStore, id: string, text: string) {
	store.update(id, (block) => ({ ...block, content: fromText(text) }));
}

describe("automatic versions", () => {
	it("saves the document once edits pause for five minutes", async () => {
		vi.useFakeTimers();
		const { store, controller } = setup();
		edit(store, "p1", "first edit");
		await vi.advanceTimersByTimeAsync(3 * MINUTE);
		edit(store, "p1", "second edit");
		const created = nextVersion(controller);
		await vi.advanceTimersByTimeAsync(5 * MINUTE - 1);
		expect(await controller.list()).toEqual([]);
		await vi.advanceTimersByTimeAsync(1);
		const version = await created;
		expect(version).toMatchObject({ kind: "auto", trigger: "idle" });
		expect(await contentOf(controller, version.id)).toEqual(
			shape(store.state.blocks),
		);
		// Nothing changed since: no second version.
		await vi.advanceTimersByTimeAsync(40 * MINUTE);
		expect(await controller.list()).toHaveLength(1);
	});

	it("saves unsaved edits when the page is hidden", async () => {
		const { store, controller } = setup();
		await controller.pageHidden();
		expect(await controller.list()).toEqual([]);
		edit(store, "p2", "before leaving");
		await controller.pageHidden();
		const [version] = await controller.list();
		expect(version).toMatchObject({ kind: "auto", trigger: "session-end" });
		expect(await contentOf(controller, version.id)).toEqual(
			shape(store.state.blocks),
		);
	});

	it("does nothing automatic when auto versions are off", async () => {
		const { store, controller } = setup(doc(6), false);
		store.commit(doc(3, "q"), { origin: "load" });
		edit(store, "q1", "edited");
		await controller.pageHidden();
		await settle();
		expect(await controller.list()).toEqual([]);
		await controller.save("manual");
		expect(await controller.list()).toHaveLength(1);
	});
});

describe("safe points", () => {
	it("versions the document a whole-document replacement overwrites", async () => {
		const original = doc(6);
		const { store, controller } = setup(original);
		const created = nextVersion(controller);
		store.commit(doc(3, "q"), { origin: "load", focus: null });
		const version = await created;
		expect(version).toMatchObject({ kind: "auto", trigger: "before-import" });
		expect(await contentOf(controller, version.id)).toEqual(shape(original));
	});

	it("versions the replaced document even after source-mode replacement", async () => {
		const original = doc(300);
		const { store, controller } = setup(original);
		const created = nextVersion(controller);
		store.setFromSource(
			Array.from({ length: 300 }, (_, i) => `# Heading ${i}`).join("\n\n"),
		);
		const version = await created;
		expect(version).toMatchObject({ kind: "auto", trigger: "before-bulk" });
		expect(await contentOf(controller, version.id)).toEqual(shape(original));
	});

	it("versions the document before a bulk delete", async () => {
		const original = doc(260);
		const { store, controller } = setup(original);
		const created = nextVersion(controller);
		store.remove(original.slice(10, 250).map((block) => block.id));
		const version = await created;
		expect(version).toMatchObject({ kind: "auto", trigger: "before-bulk" });
		expect(version.stats.blocks).toBe(260);
		expect(await contentOf(controller, version.id)).toEqual(shape(original));
	});

	it("takes no safe point for small edits or a blank document", async () => {
		const { store, controller } = setup(doc(20));
		edit(store, "p1", "typed");
		store.remove(["p2", "p3", "p4"]);
		await settle();
		expect(await controller.list()).toEqual([]);

		const blank = setup([
			{ id: "e", type: "paragraph", props: {}, content: [] },
		]);
		blank.store.commit(doc(5), { origin: "load" });
		await settle();
		expect(await blank.controller.list()).toEqual([]);
	});

	it("queues the safe points of changes made while one saves", async () => {
		const first = doc(6);
		const { store, controller } = setup(first);
		const created = record(controller);
		const second = doc(4, "q");
		store.commit(second, { origin: "load" });
		store.commit(doc(3, "r"), { origin: "load" });
		await until(() => created.length === 2);
		expect(created.map((version) => version.trigger)).toEqual([
			"before-import",
			"before-import",
		]);
		expect(await contentOf(controller, created[0].id)).toEqual(shape(first));
		expect(await contentOf(controller, created[1].id)).toEqual(shape(second));
	});

	it("saves edits made during a safe point when the page is hidden", async () => {
		const { store, controller } = setup(doc(6));
		const created = record(controller);
		store.commit(doc(3, "q"), { origin: "load" });
		edit(store, "q1", "typed right after the import");
		await controller.pageHidden();
		expect(created.map((version) => version.trigger)).toEqual([
			"before-import",
			"session-end",
		]);
		expect(await contentOf(controller, created[1].id)).toEqual(
			shape(store.state.blocks),
		);
	});

	it("still versions the new document once edits pause after the safe point", async () => {
		vi.useFakeTimers();
		const { store, controller } = setup(doc(6));
		const safe = nextVersion(controller);
		store.commit(doc(3, "q"), { origin: "load" });
		expect(await safe).toMatchObject({ trigger: "before-import" });
		const idle = nextVersion(controller);
		await vi.advanceTimersByTimeAsync(5 * MINUTE);
		const version = await idle;
		expect(version).toMatchObject({ trigger: "idle" });
		expect(await contentOf(controller, version.id)).toEqual(
			shape(store.state.blocks),
		);
	});
});

/** A version, then edits of every kind: modify, delete, insert, move. */
async function editedDocument() {
	const original = doc(6);
	const { store, controller } = setup(original);
	const version = await controller.save("Draft");
	edit(store, "p1", "rewritten paragraph");
	store.remove(["p2"]);
	store.insertAfter("p3", [paragraph("new", "a new paragraph")]);
	store.move(["p5"], 0);
	const edited = store.state.blocks;
	expect(edited.map((block) => block.id)).toEqual([
		"p5",
		"p0",
		"p1",
		"p3",
		"new",
		"p4",
	]);
	return { store, controller, version, original, edited };
}

describe("restore", () => {
	it("restores a whole version as one undo step, after a safe point", async () => {
		const { store, controller, version, original, edited } =
			await editedDocument();
		const safe = nextVersion(controller);
		expect(await controller.restore(version.id)).toBe(true);
		expect(shape(store.state.blocks)).toEqual(shape(original));
		// Untouched blocks keep their identity.
		expect(store.state.blocks[0]).toBe(edited[1]);
		expect(store.state.blocks[3]).toBe(edited[3]);
		const before = await safe;
		expect(before).toMatchObject({ kind: "auto", trigger: "before-restore" });
		expect(await contentOf(controller, before.id)).toEqual(shape(edited));

		store.undo();
		expect(store.state.blocks).toBe(edited);
		expect(store.state.canUndo).toBe(true);
		store.redo();
		expect(shape(store.state.blocks)).toEqual(shape(original));
		// Restoring a version the document already matches changes nothing.
		expect(await controller.restore(version.id)).toBe(false);
	});

	it("puts a deleted block back at its position", async () => {
		const { store, controller, version, edited } = await editedDocument();
		const comparison = await controller.compare(version.id, null);
		const removed = comparison.changes.find(
			(change) => change.kind === "removed",
		);
		expect(removed).toMatchObject({ before: { id: "p2", index: 2 } });
		expect(await controller.restoreChange(comparison, removed as never)).toBe(
			true,
		);
		expect(store.state.blocks.map((block) => block.id)).toEqual([
			"p5",
			"p0",
			"p1",
			"p2",
			"p3",
			"new",
			"p4",
		]);
		expect(textOf(store.state.blocks[3].content)).toBe("text of p2");
		// Everything else stays as edited.
		expect(textOf(store.state.blocks[2].content)).toBe("rewritten paragraph");
		store.undo();
		expect(store.state.blocks).toBe(edited);
	});

	it("reverts a modified block and leaves the other changes", async () => {
		const { store, controller, version } = await editedDocument();
		const comparison = await controller.compare(version.id, null);
		const modified = comparison.changes.find(
			(change) => change.kind === "modified",
		);
		expect(modified).toMatchObject({ after: { id: "p1" } });
		await controller.restoreChange(comparison, modified as never);
		const blocks = store.state.blocks;
		expect(blocks.map((block) => block.id)).toEqual([
			"p5",
			"p0",
			"p1",
			"p3",
			"new",
			"p4",
		]);
		expect(textOf(blocks[2].content)).toBe("text of p1");
		// The comparison is now out of date.
		expect(await controller.restoreChange(comparison, modified as never)).toBe(
			false,
		);
	});

	it("moves a moved block back and removes an added one", async () => {
		const { store, controller, version } = await editedDocument();
		let comparison = await controller.compare(version.id, null);
		const moved = comparison.changes.find((change) => change.kind === "moved");
		expect(moved).toMatchObject({ before: { id: "p5", index: 5 } });
		await controller.restoreChange(comparison, moved as never);
		expect(store.state.blocks.map((block) => block.id)).toEqual([
			"p0",
			"p1",
			"p3",
			"new",
			"p4",
			"p5",
		]);
		comparison = await controller.compare(version.id, null);
		const added = comparison.changes.find((change) => change.kind === "added");
		expect(added).toMatchObject({ after: { id: "new" } });
		await controller.restoreChange(comparison, added as never);
		expect(store.state.blocks.map((block) => block.id)).toEqual([
			"p0",
			"p1",
			"p3",
			"p4",
			"p5",
		]);
	});
});

describe("comparisons and the version list", () => {
	it("compares a version with the live document and with another version", async () => {
		const { store, controller, version } = await editedDocument();
		const live = await controller.compare(version.id, null);
		const summary = live.changes.map((change) => [
			change.kind,
			"after" in change ? change.after.id : change.before.id,
		]);
		expect(summary).toEqual(
			expect.arrayContaining([
				["moved", "p5"],
				["modified", "p1"],
				["added", "new"],
				["removed", "p2"],
			]),
		);
		expect(live.changes).toHaveLength(4);
		expect(live.target.blocks).toBe(store.state.blocks);

		const second = await controller.save("Second");
		const stored = await controller.compare(version.id, second.id);
		expect(stored.changes.map((change) => change.kind).sort()).toEqual(
			["added", "modified", "moved", "removed"].sort(),
		);
		expect(stored.target.blocks).toBeNull();
		expect(stored.target.version?.name).toBe("Second");
	});

	it("names, notes, pins and removes versions", async () => {
		const { store, controller } = setup();
		edit(store, "p0", "changed");
		await controller.pageHidden();
		const [auto] = await controller.list();
		const events: string[] = [];
		controller.subscribe((event) => events.push(event.type));
		const named = await controller.update(auto.id, {
			name: "  Milestone ",
			note: "before review",
			pinned: true,
		});
		expect(named).toMatchObject({
			id: auto.id,
			kind: "auto",
			name: "Milestone",
			note: "before review",
			pinned: true,
		});
		expect(await controller.get(auto.id)).toEqual(named);
		const manual = await controller.save();
		const second = await controller.save("second");
		expect(manual.name).toBeUndefined();
		expect((await controller.list()).map((v) => v.id)).toEqual([
			second.id,
			manual.id,
			auto.id,
		]);
		// Automatic or manual, one or several at once.
		await controller.remove(manual.id, auto.id);
		expect((await controller.list()).map((v) => v.id)).toEqual([second.id]);
		expect(events).toEqual([
			"updated",
			"created",
			"created",
			"removed",
			"removed",
		]);
		expect(await controller.update("missing", { name: "x" })).toBeUndefined();
	});

	it("exports a version as Markdown and its blocks", async () => {
		const { store, controller } = setup([
			{
				id: "h",
				type: "heading",
				props: { level: 1 },
				content: fromText("Title"),
			},
			paragraph("p", "Body text"),
		]);
		const version = await controller.save("v");
		edit(store, "p", "changed later");
		expect(await controller.exportMarkdown(version.id)).toBe(
			"# Title\n\nBody text\n",
		);
		const blocks = await controller.blocksOf(version.id);
		expect(blocks.map((b) => [b.id, textOf(b.content ?? [])])).toEqual([
			["h", "Title"],
			["p", "Body text"],
		]);
	});
});
