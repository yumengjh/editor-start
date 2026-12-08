import { describe, expect, it } from "vitest";
import { MemoryHub, type MemoryHubReceipt } from "./memoryHub";
import type { UpdateGroup } from "./protocol";

const doc = { docId: "draft", epoch: 0 };

function group(
	id: string,
	outline: number,
	content: number,
	scope: Pick<UpdateGroup, "docId" | "epoch"> = doc,
): UpdateGroup {
	return {
		...scope,
		id,
		updates: [
			{ streamId: "outline", update: Uint8Array.of(outline) },
			{ streamId: "content", update: Uint8Array.of(content) },
		],
	};
}

function peer(hub: MemoryHub, peerId: string, scope = doc) {
	const receipts: MemoryHubReceipt[] = [];
	const received: string[] = [];
	const state = { outline: 0, content: 0 };
	const client = hub.connect({
		...scope,
		peerId,
		merge(group) {
			const [outline, content] = group.updates;
			state.outline += outline.update[0];
			state.content += content.update[0];
			received.push(group.id);
		},
		onReceipt(receipt) {
			receipts.push(receipt);
		},
	});
	return { client, receipts, received, state };
}

function ack(id: string, seq: number, scope = doc): MemoryHubReceipt {
	return { type: "ack", ...scope, id, seq };
}

describe("MemoryHub", () => {
	it("delays and reorders complete groups and schedules ACKs independently", () => {
		const hub = new MemoryHub({
			schedule({ kind, groupId, peerId }) {
				if (groupId === "first" && kind === "send") return [8];
				if (groupId === "first" && kind === "ack") return [5];
				if (kind === "update" && peerId === "reader") {
					return [groupId === "first" ? 1 : 4];
				}
				return [0];
			},
		});
		const writer = peer(hub, "writer");
		const reader = peer(hub, "reader");
		writer.client.send(group("first", 3, 4));
		writer.client.send(group("second", 5, 6));
		expect(writer.client.pendingCount).toBe(2);

		hub.advanceBy(0);
		expect(writer.receipts).toEqual([ack("second", 1)]);
		expect(reader.received).toEqual([]);

		hub.advanceBy(4);
		expect(reader.received).toEqual(["second"]);
		expect(reader.state).toEqual({ outline: 5, content: 6 });

		hub.advanceBy(5);
		expect(reader.received).toEqual(["second", "first"]);
		expect(reader.state).toEqual({ outline: 8, content: 10 });
		expect(writer.state).toEqual(reader.state);
		expect(writer.client.pendingCount).toBe(1);
		expect(writer.receipts).toEqual([ack("second", 1)]);

		hub.flush();
		expect(hub.now).toBe(13);
		expect(writer.receipts).toEqual([ack("second", 1), ack("first", 2)]);
		expect(writer.client.pendingCount).toBe(0);
	});

	it("deduplicates upload, update, and ACK packets while keeping the acceptance sequence stable", () => {
		const hub = new MemoryHub({
			schedule({ kind }) {
				if (kind === "ack") return [2, 3];
				return [0, 0, 1];
			},
		});
		const writer = peer(hub, "writer");
		const reader = peer(hub, "reader");
		writer.client.send(group("same", 2, 3));
		writer.client.send(group("same", 2, 3));
		expect(writer.client.pendingCount).toBe(1);

		hub.advanceBy(1);
		expect(writer.receipts).toEqual([]);
		expect(writer.received).toEqual(["same"]);
		expect(reader.received).toEqual(["same"]);
		expect(reader.state).toEqual({ outline: 2, content: 3 });

		hub.advanceBy(1);
		expect(writer.receipts).toEqual([ack("same", 1)]);
		writer.client.send(group("same", 2, 3));
		hub.flush();

		expect(writer.receipts).toEqual([ack("same", 1), ack("same", 1)]);
		expect(writer.client.pendingCount).toBe(0);
		expect(writer.received).toEqual(["same"]);
		expect(reader.received).toEqual(["same"]);
		const late = peer(hub, "late");
		hub.flush();
		expect(late.received).toEqual(["same"]);
	});

	it("queues edits on both sides of a partition and converges after heal", () => {
		const hub = new MemoryHub({
			schedule({ kind, groupId }) {
				if (kind === "send" && groupId === "offline-first") return [3];
				return kind === "update" ? [0, 2] : [0];
			},
		});
		const left = peer(hub, "left");
		const right = peer(hub, "right");
		const observer = peer(hub, "observer");
		left.client.send(group("seed", 1, 2));
		hub.flush();

		hub.partition("right");
		left.client.send(group("online", 3, 4));
		right.client.send(group("offline-first", 5, 6));
		right.client.send(group("offline-second", 7, 8));
		hub.flush();
		expect(left.received).toEqual(["seed", "online"]);
		expect(observer.state).toEqual({ outline: 4, content: 6 });
		expect(right.received).toEqual(["seed"]);
		expect(right.receipts).toEqual([]);
		expect(right.client.pendingCount).toBe(2);

		hub.heal("right");
		hub.flush();
		expect(right.receipts).toEqual([
			ack("offline-second", 3),
			ack("offline-first", 4),
		]);
		expect(right.client.pendingCount).toBe(0);
		for (const replica of [left, right, observer]) {
			expect(replica.received).toEqual([
				"seed",
				"online",
				"offline-second",
				"offline-first",
			]);
			expect(replica.state).toEqual({ outline: 16, content: 20 });
		}
	});

	it("keeps acceptance through a lost ACK and retries the outbox after reconnect", () => {
		const hub = new MemoryHub({
			schedule: ({ kind }) => (kind === "ack" ? [10] : [0]),
		});
		const writer = peer(hub, "writer");
		writer.client.send(group("accepted", 2, 4));
		hub.advanceBy(0);
		expect(writer.received).toEqual(["accepted"]);
		expect(writer.client.pendingCount).toBe(1);

		writer.client.disconnect();
		writer.client.send(group("offline", 3, 5));
		const late = peer(hub, "late");
		late.client.send(group("while-disconnected", 1, 2));
		hub.flush();
		expect(late.received).toEqual(["accepted", "while-disconnected"]);
		expect(writer.received).toEqual(["accepted"]);
		expect(writer.receipts).toEqual([]);
		expect(writer.client.pendingCount).toBe(2);

		writer.client.reconnect();
		hub.flush();
		expect(writer.receipts).toEqual([ack("accepted", 1), ack("offline", 3)]);
		expect(writer.client.pendingCount).toBe(0);
		expect(writer.received).toEqual([
			"accepted",
			"while-disconnected",
			"offline",
		]);
		expect(late.received).toEqual(writer.received);
		expect(late.state).toEqual(writer.state);
	});

	it("replays a missing older group and drops packets from before the partition", () => {
		let replayDelay = 10;
		const hub = new MemoryHub({
			schedule({ kind, peerId, groupId }) {
				if (
					peerId === "reader" &&
					((kind === "update" && groupId === "older") || kind === "send")
				) {
					return [replayDelay];
				}
				return [0];
			},
		});
		const writer = peer(hub, "writer");
		const reader = peer(hub, "reader");
		writer.client.send(group("older", 1, 2));
		writer.client.send(group("newer", 3, 4));
		reader.client.send(group("outbound", 5, 6));
		hub.advanceBy(0);
		expect(reader.received).toEqual(["newer"]);

		hub.partition("reader");
		replayDelay = 20;
		hub.heal("reader");
		hub.advanceBy(10);
		expect(reader.received).toEqual(["newer"]);
		expect(writer.received).toEqual(["older", "newer"]);
		expect(reader.client.pendingCount).toBe(1);
		hub.advanceBy(10);
		expect(reader.received).toEqual(["newer", "older", "outbound"]);
		expect(reader.receipts).toEqual([ack("outbound", 3)]);
		expect(reader.state).toEqual(writer.state);
	});

	it("deduplicates only successful application of a whole group", () => {
		const hub = new MemoryHub({
			schedule: ({ peerId }) => (peerId === "reader" ? [0, 0, 1] : [0]),
		});
		const writer = peer(hub, "writer");
		let attempts = 0;
		const applied: UpdateGroup[] = [];
		hub.connect({
			...doc,
			peerId: "reader",
			merge(group) {
				attempts++;
				if (attempts === 1) throw new Error("Merge failed");
				applied.push(group);
			},
		});
		const update = group("multipart", 1, 2);
		writer.client.send(update);
		expect(() => hub.flush()).toThrow("Merge failed");
		expect(applied).toEqual([]);
		expect(attempts).toBe(1);

		hub.flush();
		expect(applied).toEqual([update]);
		expect(attempts).toBe(2);
		expect(writer.receipts).toEqual([ack("multipart", 1)]);
	});

	it("scopes acceptance, replay, and group IDs by document and epoch", () => {
		const hub = new MemoryHub();
		const otherDoc = { docId: "other", epoch: 0 };
		const nextEpoch = { ...doc, epoch: 1 };
		const writer = peer(hub, "writer");
		const other = peer(hub, "other", otherDoc);
		const migrated = peer(hub, "migrated", nextEpoch);
		const disputed = peer(hub, "disputed");
		const id = "shared-id";
		writer.client.send(group(id, 1, 2));
		other.client.send(group(id, 3, 4, otherDoc));
		migrated.client.send(group(id, 5, 6, nextEpoch));
		disputed.client.send(group(id, 7, 8));
		expect(() => writer.client.send(group("wrong", 0, 0, nextEpoch))).toThrow(
			"Update group is outside the peer's document and epoch",
		);
		hub.flush();

		expect(writer.receipts).toEqual([ack(id, 1)]);
		expect(other.receipts).toEqual([ack(id, 1, otherDoc)]);
		expect(migrated.receipts).toEqual([ack(id, 1, nextEpoch)]);
		expect(disputed.receipts).toEqual([
			{ type: "error", code: "conflict", id },
		]);
		expect(disputed.client.pendingCount).toBe(0);
		expect(disputed.state).toEqual(writer.state);
		expect(other.state).toEqual({ outline: 3, content: 4 });
		expect(migrated.state).toEqual({ outline: 5, content: 6 });
		const late = peer(hub, "late");
		hub.flush();
		expect(late.received).toEqual([id]);
		expect(late.state).toEqual({ outline: 1, content: 2 });
	});

	it("isolates accepted update bytes from senders and merge callbacks", () => {
		const hub = new MemoryHub();
		const writer = hub.connect({
			...doc,
			peerId: "writer",
			merge(group) {
				group.updates[0].update.fill(99);
			},
		});
		const reader = peer(hub, "reader");
		const update = group("copied", 2, 4);
		writer.send(update);
		update.updates[0].update.fill(88);
		hub.flush();
		const late = peer(hub, "late");
		hub.flush();
		expect(reader.state).toEqual({ outline: 2, content: 4 });
		expect(late.state).toEqual(reader.state);
	});
});
