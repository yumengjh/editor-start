import { expect, it } from "vitest";
import {
	decodeSyncMessage,
	encodeSyncMessage,
	MAX_SYNC_FRAME_BYTES,
	type SyncMessage,
	SyncProtocolError,
	type UpdateGroup,
} from "./protocol";

const bytes = Uint8Array.of(0xff, 0, 0x80, 0xef, 0xbb, 0xbf);
const empty = new Uint8Array();
const scope = { docId: "\uFEFF文档📝", epoch: 1 };
const root = { streamId: "root", vector: bytes };
const group: UpdateGroup = {
	...scope,
	id: "group-1",
	updates: [
		{ streamId: "root", update: bytes },
		{ streamId: "内容", update: empty },
	],
};

it("round-trips every message kind with opaque bytes and optional fields", () => {
	const messages: SyncMessage[] = [
		{ type: "hello", docId: scope.docId, clientId: "client", streams: [] },
		{
			type: "hello",
			...scope,
			clientId: "client",
			afterSeq: 0,
			streams: [root, { streamId: "内容" }],
		},
		{
			type: "welcome",
			...scope,
			role: "editor",
			tier: "L",
			rootStreamId: "root",
			headSeq: 0x1_0000_0001,
			streams: [root, { streamId: "内容", vector: empty }],
		},
		{ type: "push", group },
		{ type: "update", group, seq: Number.MAX_SAFE_INTEGER },
		{ type: "ack", ...scope, id: group.id, seq: 12 },
		{ type: "presence", ...scope, clientId: "client", state: bytes },
		{ type: "presence", ...scope, clientId: "client", state: empty },
		{ type: "presence", ...scope, clientId: "client", state: null },
		{
			type: "subscribe",
			...scope,
			requestId: "sub-1",
			stream: { streamId: "内容", vector: bytes },
			afterSeq: 7,
		},
		{
			type: "subscribe",
			...scope,
			requestId: "sub-2",
			stream: { streamId: "other" },
		},
		{ type: "unsubscribe", ...scope, streamId: "内容" },
		{ type: "replayDone", ...scope, throughSeq: 12 },
		{ type: "replayDone", ...scope, requestId: "sub-1", throughSeq: 15 },
		{
			type: "resync",
			...scope,
			reason: "history-pruned",
			streamIds: ["root", "内容"],
		},
		{
			type: "snapshot",
			...scope,
			streamId: "root",
			snapshotId: "snapshot-1",
			seq: 10,
			offset: 0,
			totalBytes: bytes.length * 2,
			vector: bytes,
			data: bytes,
		},
		{
			type: "snapshot",
			...scope,
			streamId: "root",
			snapshotId: "snapshot-1",
			seq: 10,
			offset: bytes.length,
			totalBytes: bytes.length * 2,
			data: bytes,
		},
		{
			type: "snapshot",
			...scope,
			streamId: "empty",
			snapshotId: "snapshot-2",
			seq: 0,
			offset: 0,
			totalBytes: 0,
			vector: empty,
			data: empty,
		},
		{ type: "epochChange", ...scope, epoch: 2 },
		{ type: "role", ...scope, role: "commenter" },
		{ type: "backpressure", retryAfterMs: 250 },
		{ type: "error", code: "unauthenticated" },
		{
			type: "error",
			code: "overloaded",
			id: group.id,
			message: "队列已满",
			retryAfterMs: 0,
		},
	];
	for (const message of messages) {
		expect(decodeSyncMessage(encodeSyncMessage(message))).toEqual(message);
	}
});

function hex(value: string): Uint8Array {
	return Uint8Array.from(value.trim().split(/\s+/), (byte) =>
		Number.parseInt(byte, 16),
	);
}

const pushWire = hex(`
	46 4f 4c 49 01 03 00 00 00 2a
	00 00 00 01 44  00 00 00 00 00 00 00 01
	00 00 00 01 67  00 00 00 02
	00 00 00 01 53  00 00 00 02 00 ff
	00 00 00 01 58  00 00 00 00
`);
const push: SyncMessage = {
	type: "push",
	group: {
		docId: "D",
		epoch: 1,
		id: "g",
		updates: [
			{ streamId: "S", update: Uint8Array.of(0, 0xff) },
			{ streamId: "X", update: empty },
		],
	},
};

it("matches the v1 binary layout and borrows raw bytes from a frame view", () => {
	expect(encodeSyncMessage(push)).toEqual(pushWire);
	const padded = new Uint8Array(pushWire.length + 7);
	padded.set(pushWire, 4);
	const frame = padded.subarray(4, 4 + pushWire.length);
	const decoded = decodeSyncMessage(frame);
	expect(decoded).toEqual(push);
	if (decoded.type !== "push") throw new Error("Expected a push message");
	const payload = decoded.group.updates[0].update;
	expect(payload.buffer).toBe(frame.buffer);
	expect(payload.byteOffset).toBe(frame.byteOffset + 41);
});

function expectCodecError(
	run: () => unknown,
	code: SyncProtocolError["code"],
): void {
	try {
		run();
	} catch (error) {
		expect(error).toBeInstanceOf(SyncProtocolError);
		expect(error).toMatchObject({ code });
		return;
	}
	throw new Error(`Expected protocol error ${code}`);
}

it("rejects invalid magic, versions, tags, frame lengths, and body truncation", () => {
	const frame = pushWire.slice();
	frame[0] = 0;
	expectCodecError(() => decodeSyncMessage(frame), "bad-frame");
	frame[0] = pushWire[0];
	frame[4] = 2;
	expectCodecError(() => decodeSyncMessage(frame), "unsupported-version");
	frame[4] = pushWire[4];
	frame[5] = 0;
	expectCodecError(() => decodeSyncMessage(frame), "bad-frame");
	frame[5] = 16;
	expectCodecError(() => decodeSyncMessage(frame), "bad-frame");
	frame[5] = pushWire[5];
	frame[9]--;
	expectCodecError(() => decodeSyncMessage(frame), "bad-frame");
	new DataView(frame.buffer).setUint32(6, MAX_SYNC_FRAME_BYTES);
	expectCodecError(() => decodeSyncMessage(frame), "too-large");

	for (let length = 0; length < pushWire.length; length++) {
		const truncated = pushWire.slice(0, length);
		if (length >= 10) new DataView(truncated.buffer).setUint32(6, length - 10);
		expectCodecError(() => decodeSyncMessage(truncated), "bad-frame");
	}
	const trailing = new Uint8Array(pushWire.length + 1);
	trailing.set(pushWire);
	trailing[9]++;
	expectCodecError(() => decodeSyncMessage(trailing), "bad-frame");
});

it("rejects malformed text, excessive lengths, and invalid update lists", () => {
	const frame = pushWire.slice();
	const view = new DataView(frame.buffer);
	view.setUint32(10, 0);
	expectCodecError(() => decodeSyncMessage(frame), "bad-frame");
	view.setUint32(10, 1025);
	expectCodecError(() => decodeSyncMessage(frame), "too-large");
	view.setUint32(10, 1);
	frame[14] = 0x80;
	expectCodecError(() => decodeSyncMessage(frame), "bad-frame");
	frame[14] = pushWire[14];
	view.setUint32(28, 0);
	expectCodecError(() => decodeSyncMessage(frame), "bad-frame");
	view.setUint32(28, 4097);
	expectCodecError(() => decodeSyncMessage(frame), "too-large");
	view.setUint32(28, 2);
	frame[47] = frame[36];
	expectCodecError(() => decodeSyncMessage(frame), "bad-frame");
	frame[47] = pushWire[47];
	view.setUint32(37, MAX_SYNC_FRAME_BYTES + 1);
	expectCodecError(() => decodeSyncMessage(frame), "too-large");
});

it("rejects unknown enum and optional markers and unsafe or zero sequences", () => {
	const error = encodeSyncMessage({ type: "error", code: "internal" });
	error[10] = 0xff;
	expectCodecError(() => decodeSyncMessage(error), "bad-frame");
	error[10] = 9;
	error[11] = 2;
	expectCodecError(() => decodeSyncMessage(error), "bad-frame");

	const ack = encodeSyncMessage({
		type: "ack",
		...scope,
		id: group.id,
		seq: Number.MAX_SAFE_INTEGER,
	});
	const sequence = ack.length - 8;
	new DataView(ack.buffer).setUint32(sequence, 0x20_0000);
	expectCodecError(() => decodeSyncMessage(ack), "bad-frame");
	ack.fill(0, sequence);
	expectCodecError(() => decodeSyncMessage(ack), "bad-frame");
});

it("requires an epoch for resume state and validates snapshot chunk bounds", () => {
	const hello = hex(`
		46 4f 4c 49 01 01 00 00 00 18
		00 00 00 01 44  00 00 00 01 43
		00  01 00 00 00 00 00 00 00 01  00 00 00 00
	`);
	expectCodecError(() => decodeSyncMessage(hello), "bad-frame");
	const snapshot = {
		type: "snapshot",
		docId: "D",
		epoch: 1,
		streamId: "S",
		snapshotId: "s",
		seq: 0,
		offset: 0,
		totalBytes: 2,
		vector: empty,
		data: Uint8Array.of(1),
	} as const;
	const frame = encodeSyncMessage(snapshot);
	const view = new DataView(frame.buffer);
	// Low word of offset, making this a subsequent chunk carrying a vector.
	view.setUint32(45, 1);
	expectCodecError(() => decodeSyncMessage(frame), "bad-frame");
	view.setUint32(45, 0);
	// Low word of totalBytes, leaving the chunk data outside the snapshot.
	view.setUint32(53, 0);
	expectCodecError(() => decodeSyncMessage(frame), "bad-frame");
	expectCodecError(
		() => encodeSyncMessage({ ...snapshot, vector: undefined }),
		"bad-frame",
	);
	expectCodecError(
		() => encodeSyncMessage({ ...snapshot, data: empty }),
		"bad-frame",
	);
});

it("validates outgoing lists, UTF-8 text size, byte shape, and numbers", () => {
	const oversizedText = "中".repeat(342);
	const invalid: [SyncMessage, SyncProtocolError["code"]][] = [
		[{ type: "push", group: { ...group, updates: [] } }, "bad-frame"],
		[
			{
				type: "push",
				group: { ...group, updates: [group.updates[0], group.updates[0]] },
			},
			"bad-frame",
		],
		[
			{
				type: "push",
				group: {
					...group,
					updates: [{ streamId: "root", update: [1] as unknown as Uint8Array }],
				},
			},
			"bad-frame",
		],
		[{ type: "unsubscribe", ...scope, streamId: "\ud800" }, "bad-frame"],
		[{ type: "unsubscribe", ...scope, streamId: oversizedText }, "too-large"],
		[{ type: "backpressure", retryAfterMs: -1 }, "bad-frame"],
		[{ type: "backpressure", retryAfterMs: 0.5 }, "bad-frame"],
		[{ type: "backpressure", retryAfterMs: Infinity }, "bad-frame"],
	];
	for (const [message, code] of invalid) {
		expectCodecError(() => encodeSyncMessage(message), code);
	}
});

it("enforces the inclusive frame and presence byte limits", () => {
	const oversized = new Uint8Array(MAX_SYNC_FRAME_BYTES + 1);
	const update = oversized.subarray(0, MAX_SYNC_FRAME_BYTES - 41);
	const message: SyncMessage = {
		type: "push",
		group: { ...push.group, updates: [{ streamId: "S", update }] },
	};
	const frame = encodeSyncMessage(message);
	expect(frame.byteLength).toBe(MAX_SYNC_FRAME_BYTES);
	const decoded = decodeSyncMessage(frame);
	if (decoded.type !== "push") throw new Error("Expected a push message");
	expect(decoded.group.updates[0].update.byteLength).toBe(update.byteLength);
	message.group.updates = [
		{ streamId: "S", update: oversized.subarray(0, update.byteLength + 1) },
	];
	expectCodecError(() => encodeSyncMessage(message), "too-large");
	expectCodecError(() => decodeSyncMessage(oversized), "too-large");

	const presence: SyncMessage = {
		type: "presence",
		docId: "D",
		epoch: 1,
		clientId: "C",
		state: oversized.subarray(0, 64 * 1024),
	};
	const presenceFrame = encodeSyncMessage(presence);
	const decodedPresence = decodeSyncMessage(presenceFrame);
	if (decodedPresence.type !== "presence") throw new Error("Expected presence");
	expect(decodedPresence.state?.byteLength).toBe(64 * 1024);
	new DataView(presenceFrame.buffer).setUint32(29, 64 * 1024 + 1);
	expectCodecError(() => decodeSyncMessage(presenceFrame), "too-large");
	presence.state = oversized.subarray(0, 64 * 1024 + 1);
	expectCodecError(() => encodeSyncMessage(presence), "too-large");
});
