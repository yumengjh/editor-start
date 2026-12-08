import { describe, expect, it } from "vitest";
import { MemoryKV } from "./kv";

function gate() {
	let open!: () => void;
	const wait = new Promise<void>((resolve) => {
		open = resolve;
	});
	return { open, wait };
}

const stores = ["versions", "nodes"] as const;

describe("MemoryKV", () => {
	it("rolls back writes and deletions across stores after callback failure", async () => {
		const kv = new MemoryKV();
		await kv.transaction(stores, "readwrite", async (tx) => {
			await tx.put("versions", "v1", "root");
			await tx.put("nodes", "root", 1);
		});

		const failure = new Error("failed to save");
		await expect(
			kv.transaction(stores, "readwrite", async (tx) => {
				await tx.delete("versions", "v1");
				await tx.put("versions", "v2", "root");
				await tx.put("nodes", "root", 2);
				await tx.put("nodes", "child", 3);
				expect(await tx.keys("versions")).toEqual(["v2"]);
				expect(await tx.keys("nodes")).toEqual(["child", "root"]);
				expect(await tx.get("versions", "v1")).toBeUndefined();
				expect(await tx.get("nodes", "root")).toBe(2);
				throw failure;
			}),
		).rejects.toBe(failure);

		await kv.transaction(stores, "readonly", async (tx) => {
			expect(await tx.keys("versions")).toEqual(["v1"]);
			expect(await tx.get("versions", "v1")).toBe("root");
			expect(await tx.keys("nodes")).toEqual(["root"]);
			expect(await tx.get("nodes", "root")).toBe(1);
		});
	});

	it("serializes overlapping readers and writers across stores", async () => {
		const kv = new MemoryKV();
		const started = gate();
		const release = gate();
		const first = kv.transaction(stores, "readwrite", async (tx) => {
			await tx.put("versions", "current", "root");
			started.open();
			await release.wait;
			await tx.put("nodes", "root", 1);
		});
		await started.wait;

		const read = kv.transaction(stores, "readonly", async (tx) => [
			await tx.get("versions", "current"),
			await tx.get("nodes", "root"),
		]);
		const next = kv.transaction(stores, "readwrite", async (tx) => {
			const count = await tx.get<number>("nodes", "root");
			expect(count).toBe(1);
			await tx.put("nodes", "root", 2);
			await tx.delete("versions", "current");
		});
		release.open();

		const [, observed] = await Promise.all([first, read, next]);
		expect(observed).toEqual(["root", 1]);
		await kv.transaction(stores, "readonly", async (tx) => {
			expect(await tx.get("versions", "current")).toBeUndefined();
			expect(await tx.get("nodes", "root")).toBe(2);
		});
	});

	it("clones input and output values, including pending writes", async () => {
		const kv = new MemoryKV(["custom"]);
		const original = { bytes: new Uint8Array([1]) };
		const read = await kv.transaction(["custom"], "readwrite", async (tx) => {
			await tx.put("custom", "record", original);
			original.bytes[0] = 2;
			const copy = await tx.get<typeof original>("custom", "record");
			expect(copy).toEqual({ bytes: new Uint8Array([1]) });
			return copy;
		});
		if (!read) throw new Error("Expected the stored value");
		read.bytes[0] = 3;

		await kv.transaction(["custom"], "readonly", async (tx) => {
			const committed = await tx.get<typeof original>("custom", "record");
			if (!committed) throw new Error("Expected the committed value");
			committed.bytes[0] = 4;
			await expect(tx.get("custom", "record")).resolves.toEqual({
				bytes: new Uint8Array([1]),
			});
		});
	});

	it("enforces store scope, access mode, and transaction lifetime", async () => {
		const kv = new MemoryKV();
		const scope = ["versions"];
		const expired = await kv.transaction(scope, "readonly", async (tx) => {
			await expect(tx.get("nodes", "root")).rejects.toMatchObject({
				name: "NotFoundError",
			});
			await expect(tx.put("versions", "key", 1)).rejects.toMatchObject({
				name: "ReadOnlyError",
			});
			await expect(tx.delete("versions", "current")).rejects.toMatchObject({
				name: "ReadOnlyError",
			});
			return tx;
		});
		await expect(expired.keys("versions")).rejects.toMatchObject({
			name: "TransactionInactiveError",
		});
	});
});
