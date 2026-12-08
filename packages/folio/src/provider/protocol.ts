/** The envelope version for the binary sync protocol. */
export const SYNC_PROTOCOL_VERSION = 1;
/** Maximum size of one complete frame, including its header. */
export const MAX_SYNC_FRAME_BYTES = 16 * 1024 * 1024;

const ROLES = ["reader", "commenter", "editor"] as const;
const TIERS = ["S", "L"] as const;
const RESYNC_REASONS = [
	"history-pruned",
	"missing-snapshot",
	"epoch-changed",
] as const;
const ERROR_CODES = [
	"unsupported-version",
	"bad-frame",
	"unauthenticated",
	"forbidden",
	"not-found",
	"stale-epoch",
	"invalid-update",
	"conflict",
	"overloaded",
	"internal",
	"too-large",
] as const;

export type SyncRole = (typeof ROLES)[number];
export type SyncTier = (typeof TIERS)[number];
export type ResyncReason = (typeof RESYNC_REASONS)[number];
export type SyncErrorCode = (typeof ERROR_CODES)[number];

interface DocScope {
	docId: string;
	epoch: number;
}

export interface UpdatePart {
	streamId: string;
	update: Uint8Array;
}

/** One durable operation spanning one or more CRDT streams. */
export interface UpdateGroup extends DocScope {
	id: string;
	updates: readonly UpdatePart[];
}

export interface StreamState {
	streamId: string;
	/** Engine-native version vector. Omit when the stream has no known state. */
	vector?: Uint8Array;
}

export type SyncMessage =
	| {
			type: "hello";
			docId: string;
			clientId: string;
			epoch?: number;
			afterSeq?: number;
			streams: readonly StreamState[];
	  }
	| (DocScope & {
			type: "welcome";
			role: SyncRole;
			tier: SyncTier;
			rootStreamId: string;
			headSeq: number;
			streams: readonly StreamState[];
	  })
	| { type: "push"; group: UpdateGroup }
	| { type: "update"; group: UpdateGroup; seq: number }
	| (DocScope & { type: "ack"; id: string; seq: number })
	| (DocScope & {
			type: "presence";
			clientId: string;
			state: Uint8Array | null;
	  })
	| (DocScope & {
			type: "subscribe";
			requestId: string;
			stream: StreamState;
			afterSeq?: number;
	  })
	| (DocScope & { type: "unsubscribe"; streamId: string })
	| (DocScope & {
			type: "replayDone";
			/** Omit for the initial handshake. */
			requestId?: string;
			throughSeq: number;
	  })
	| (DocScope & {
			type: "resync";
			reason: ResyncReason;
			streamIds: readonly string[];
	  })
	| (DocScope & {
			type: "snapshot";
			streamId: string;
			snapshotId: string;
			seq: number;
			offset: number;
			totalBytes: number;
			/** Required on the first chunk and omitted on subsequent chunks. */
			vector?: Uint8Array;
			data: Uint8Array;
	  })
	| (DocScope & { type: "epochChange" })
	| (DocScope & { type: "role"; role: SyncRole })
	| { type: "backpressure"; retryAfterMs: number }
	| {
			type: "error";
			code: SyncErrorCode;
			id?: string;
			message?: string;
			retryAfterMs?: number;
	  };

// The array index plus one is the wire tag. The order is part of v1.
const MESSAGE_TYPES = [
	"hello",
	"welcome",
	"push",
	"update",
	"ack",
	"presence",
	"subscribe",
	"unsubscribe",
	"replayDone",
	"resync",
	"snapshot",
	"epochChange",
	"role",
	"backpressure",
	"error",
] as const satisfies readonly SyncMessage["type"][];

export class SyncProtocolError extends Error {
	constructor(
		readonly code: Extract<
			SyncErrorCode,
			"bad-frame" | "unsupported-version" | "too-large"
		>,
		message: string,
	) {
		super(message);
		this.name = "SyncProtocolError";
	}
}

const MAGIC = 0x464f4c49; // ASCII FOLI
const HEADER_BYTES = 10;
const UINT32_RANGE = 0x1_0000_0000;
const MAX_TEXT_BYTES = 1024;
const MAX_LIST_ENTRIES = 4096;
const MAX_PRESENCE_BYTES = 64 * 1024;
const encoder = new TextEncoder();
const decoder = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });

function badFrame(message: string): never {
	throw new SyncProtocolError("bad-frame", message);
}

function tooLarge(message: string): never {
	throw new SyncProtocolError("too-large", message);
}

function textByteLength(value: string): number {
	if (typeof value !== "string" || value.length === 0) {
		return badFrame("Expected nonempty text");
	}
	if (value.length > MAX_TEXT_BYTES) return tooLarge("Text exceeds its limit");
	let length = 0;
	for (let index = 0; index < value.length; index++) {
		const unit = value.charCodeAt(index);
		if (unit < 0x80) length++;
		else if (unit < 0x800) length += 2;
		else if (unit < 0xd800 || unit > 0xdfff) length += 3;
		else {
			const next = value.charCodeAt(++index);
			if (!(unit <= 0xdbff && next >= 0xdc00 && next <= 0xdfff)) {
				return badFrame("Text contains an unpaired surrogate");
			}
			length += 4;
		}
	}
	if (length > MAX_TEXT_BYTES) return tooLarge("Text exceeds its limit");
	return length;
}

function checkCount(count: number, nonempty: boolean): void {
	if (count > MAX_LIST_ENTRIES) tooLarge("List exceeds its limit");
	if (nonempty && count === 0) badFrame("Expected a nonempty list");
}

function checkDistinct(seen: Set<string>, streamId: string): void {
	if (seen.has(streamId)) badFrame("Duplicate stream ID");
	seen.add(streamId);
}

type StreamEntry = string | { streamId: string };

class FrameWriter {
	offset = HEADER_BYTES;
	private readonly view: DataView | undefined;

	constructor(private readonly frame?: Uint8Array) {
		if (frame) this.view = new DataView(frame.buffer, frame.byteOffset);
	}

	private take(size: number): number {
		const start = this.offset;
		this.offset += size;
		if (this.offset > MAX_SYNC_FRAME_BYTES) tooLarge("Frame exceeds its limit");
		if (this.frame && this.offset > this.frame.byteLength) {
			badFrame("Message changed during encoding");
		}
		return start;
	}

	private byte(value: number): void {
		const start = this.take(1);
		this.view?.setUint8(start, value);
	}

	private uint32(value: number): void {
		const start = this.take(4);
		this.view?.setUint32(start, value);
	}

	uint(value: number): void {
		if (!Number.isSafeInteger(value) || value < 0) {
			badFrame("Expected a nonnegative safe integer");
		}
		this.uint32(Math.floor(value / UINT32_RANGE));
		this.uint32(value % UINT32_RANGE);
	}

	sequence(value: number): void {
		if (value === 0) badFrame("Expected a positive sequence");
		this.uint(value);
	}

	text(value: string): void {
		const length = textByteLength(value);
		this.uint32(length);
		const start = this.take(length);
		if (this.frame) {
			encoder.encodeInto(value, this.frame.subarray(start, start + length));
		}
	}

	blob(value: Uint8Array, limit = MAX_SYNC_FRAME_BYTES): void {
		if (!(value instanceof Uint8Array)) badFrame("Expected bytes");
		const length = value.byteLength;
		if (length > limit) tooLarge("Byte payload exceeds its limit");
		this.uint32(length);
		const start = this.take(length);
		this.frame?.set(value, start);
	}

	enumValue<T extends string>(value: T, values: readonly T[]): void {
		const index = values.indexOf(value);
		if (index === -1) badFrame("Unknown enum value");
		this.byte(index);
	}

	optional<T>(
		value: T | undefined,
		write: (this: FrameWriter, value: T) => void,
	): void {
		this.byte(value === undefined ? 0 : 1);
		if (value !== undefined) write.call(this, value);
	}

	presence(value: Uint8Array | null): void {
		this.byte(value === null ? 0 : 1);
		if (value !== null) this.blob(value, MAX_PRESENCE_BYTES);
	}

	streams<T extends StreamEntry>(
		entries: readonly T[],
		write: (writer: FrameWriter, entry: T) => void,
		nonempty = false,
	): void {
		if (!Array.isArray(entries)) badFrame("Expected a stream list");
		checkCount(entries.length, nonempty);
		this.uint32(entries.length);
		const seen =
			!this.frame && entries.length > 1 ? new Set<string>() : undefined;
		for (const entry of entries) {
			write(this, entry);
			if (seen) {
				checkDistinct(seen, typeof entry === "string" ? entry : entry.streamId);
			}
		}
	}
}

class FrameReader {
	offset = HEADER_BYTES;
	private readonly view: DataView;

	constructor(private readonly frame: Uint8Array) {
		this.view = new DataView(frame.buffer, frame.byteOffset, frame.byteLength);
	}

	private take(size: number): number {
		const start = this.offset;
		this.offset += size;
		if (this.offset > this.frame.byteLength) badFrame("Truncated message body");
		return start;
	}

	private byte(): number {
		return this.view.getUint8(this.take(1));
	}

	private uint32(): number {
		return this.view.getUint32(this.take(4));
	}

	uint(): number {
		const value = this.uint32() * UINT32_RANGE + this.uint32();
		if (!Number.isSafeInteger(value)) badFrame("Integer exceeds safe range");
		return value;
	}

	sequence(): number {
		const value = this.uint();
		if (value === 0) badFrame("Expected a positive sequence");
		return value;
	}

	text(): string {
		const bytes = this.blob(MAX_TEXT_BYTES);
		if (bytes.byteLength === 0) badFrame("Expected nonempty text");
		try {
			return decoder.decode(bytes);
		} catch {
			return badFrame("Invalid UTF-8");
		}
	}

	blob(limit = MAX_SYNC_FRAME_BYTES): Uint8Array {
		const length = this.uint32();
		if (length > limit) tooLarge("Byte payload exceeds its limit");
		const start = this.take(length);
		return this.frame.subarray(start, start + length);
	}

	enumValue<T extends string>(values: readonly T[]): T {
		const value = values[this.byte()];
		if (value === undefined) badFrame("Unknown enum value");
		return value;
	}

	private flag(): boolean {
		const flag = this.byte();
		if (flag > 1) badFrame("Unknown optional field marker");
		return flag === 1;
	}

	optional<T>(read: (this: FrameReader) => T): T | undefined {
		return this.flag() ? read.call(this) : undefined;
	}

	presence(): Uint8Array | null {
		return this.flag() ? this.blob(MAX_PRESENCE_BYTES) : null;
	}

	streams<T extends StreamEntry>(
		read: (reader: FrameReader) => T,
		nonempty = false,
	): T[] {
		const count = this.uint32();
		checkCount(count, nonempty);
		const seen = count > 1 ? new Set<string>() : undefined;
		const entries: T[] = [];
		for (let index = 0; index < count; index++) {
			const entry = read(this);
			if (seen) {
				checkDistinct(seen, typeof entry === "string" ? entry : entry.streamId);
			}
			entries.push(entry);
		}
		return entries;
	}
}

function writeScope(writer: FrameWriter, scope: DocScope): void {
	writer.text(scope.docId);
	writer.uint(scope.epoch);
}

function readScope(reader: FrameReader): DocScope {
	return { docId: reader.text(), epoch: reader.uint() };
}

function writeStream(writer: FrameWriter, stream: StreamState): void {
	writer.text(stream?.streamId);
	writer.optional(stream.vector, writer.blob);
}

function readStream(reader: FrameReader): StreamState {
	const stream: StreamState = { streamId: reader.text() };
	const vector = reader.optional(reader.blob);
	if (vector !== undefined) stream.vector = vector;
	return stream;
}

function writePart(writer: FrameWriter, part: UpdatePart): void {
	writer.text(part?.streamId);
	writer.blob(part.update);
}

function readPart(reader: FrameReader): UpdatePart {
	return { streamId: reader.text(), update: reader.blob() };
}

function writeGroup(writer: FrameWriter, group: UpdateGroup): void {
	if (!group) badFrame("Expected an update group");
	writeScope(writer, group);
	writer.text(group.id);
	writer.streams(group.updates, writePart, true);
}

function readGroup(reader: FrameReader): UpdateGroup {
	return {
		...readScope(reader),
		id: reader.text(),
		updates: reader.streams(readPart, true),
	};
}

function checkHello(message: Extract<SyncMessage, { type: "hello" }>): void {
	if (
		message.epoch === undefined &&
		(message.afterSeq !== undefined ||
			message.streams.some((stream) => stream.vector !== undefined))
	) {
		badFrame("Hello resume state requires an epoch");
	}
}

function checkSnapshot(
	message: Extract<SyncMessage, { type: "snapshot" }>,
): void {
	const { offset, totalBytes, vector, data } = message;
	if ((offset === 0) !== (vector !== undefined)) {
		badFrame("Only the first snapshot chunk carries the version vector");
	}
	if (
		offset > totalBytes ||
		data.byteLength > totalBytes - offset ||
		(totalBytes > 0 && data.byteLength === 0)
	) {
		badFrame("Invalid snapshot chunk bounds");
	}
}

function writeMessage(writer: FrameWriter, message: SyncMessage): void {
	switch (message.type) {
		case "hello":
			writer.text(message.docId);
			writer.text(message.clientId);
			writer.optional(message.epoch, writer.uint);
			writer.optional(message.afterSeq, writer.uint);
			writer.streams(message.streams, writeStream);
			checkHello(message);
			break;
		case "welcome":
			writeScope(writer, message);
			writer.enumValue(message.role, ROLES);
			writer.enumValue(message.tier, TIERS);
			writer.text(message.rootStreamId);
			writer.uint(message.headSeq);
			writer.streams(message.streams, writeStream);
			break;
		case "push":
			writeGroup(writer, message.group);
			break;
		case "update":
			writeGroup(writer, message.group);
			writer.sequence(message.seq);
			break;
		case "ack":
			writeScope(writer, message);
			writer.text(message.id);
			writer.sequence(message.seq);
			break;
		case "presence":
			writeScope(writer, message);
			writer.text(message.clientId);
			writer.presence(message.state);
			break;
		case "subscribe":
			writeScope(writer, message);
			writer.text(message.requestId);
			writeStream(writer, message.stream);
			writer.optional(message.afterSeq, writer.uint);
			break;
		case "unsubscribe":
			writeScope(writer, message);
			writer.text(message.streamId);
			break;
		case "replayDone":
			writeScope(writer, message);
			writer.optional(message.requestId, writer.text);
			writer.uint(message.throughSeq);
			break;
		case "resync":
			writeScope(writer, message);
			writer.enumValue(message.reason, RESYNC_REASONS);
			writer.streams(message.streamIds, (output, id) => output.text(id), true);
			break;
		case "snapshot":
			writeScope(writer, message);
			writer.text(message.streamId);
			writer.text(message.snapshotId);
			writer.uint(message.seq);
			writer.uint(message.offset);
			writer.uint(message.totalBytes);
			writer.optional(message.vector, writer.blob);
			writer.blob(message.data);
			checkSnapshot(message);
			break;
		case "epochChange":
			writeScope(writer, message);
			break;
		case "role":
			writeScope(writer, message);
			writer.enumValue(message.role, ROLES);
			break;
		case "backpressure":
			writer.uint(message.retryAfterMs);
			break;
		case "error":
			writer.enumValue(message.code, ERROR_CODES);
			writer.optional(message.id, writer.text);
			writer.optional(message.message, writer.text);
			writer.optional(message.retryAfterMs, writer.uint);
			break;
	}
}

function readMessage(
	reader: FrameReader,
	type: SyncMessage["type"],
): SyncMessage {
	switch (type) {
		case "hello": {
			const docId = reader.text();
			const clientId = reader.text();
			const epoch = reader.optional(reader.uint);
			const afterSeq = reader.optional(reader.uint);
			const message: Extract<SyncMessage, { type: "hello" }> = {
				type,
				docId,
				clientId,
				streams: reader.streams(readStream),
			};
			if (epoch !== undefined) message.epoch = epoch;
			if (afterSeq !== undefined) message.afterSeq = afterSeq;
			checkHello(message);
			return message;
		}
		case "welcome":
			return {
				type,
				...readScope(reader),
				role: reader.enumValue(ROLES),
				tier: reader.enumValue(TIERS),
				rootStreamId: reader.text(),
				headSeq: reader.uint(),
				streams: reader.streams(readStream),
			};
		case "push":
			return { type, group: readGroup(reader) };
		case "update":
			return { type, group: readGroup(reader), seq: reader.sequence() };
		case "ack":
			return {
				type,
				...readScope(reader),
				id: reader.text(),
				seq: reader.sequence(),
			};
		case "presence":
			return {
				type,
				...readScope(reader),
				clientId: reader.text(),
				state: reader.presence(),
			};
		case "subscribe": {
			const message: Extract<SyncMessage, { type: "subscribe" }> = {
				type,
				...readScope(reader),
				requestId: reader.text(),
				stream: readStream(reader),
			};
			const afterSeq = reader.optional(reader.uint);
			if (afterSeq !== undefined) message.afterSeq = afterSeq;
			return message;
		}
		case "unsubscribe":
			return { type, ...readScope(reader), streamId: reader.text() };
		case "replayDone": {
			const scope = readScope(reader);
			const requestId = reader.optional(reader.text);
			const throughSeq = reader.uint();
			return requestId === undefined
				? { type, ...scope, throughSeq }
				: { type, ...scope, requestId, throughSeq };
		}
		case "resync":
			return {
				type,
				...readScope(reader),
				reason: reader.enumValue(RESYNC_REASONS),
				streamIds: reader.streams((input) => input.text(), true),
			};
		case "snapshot": {
			const scope = readScope(reader);
			const streamId = reader.text();
			const snapshotId = reader.text();
			const seq = reader.uint();
			const offset = reader.uint();
			const totalBytes = reader.uint();
			const vector = reader.optional(reader.blob);
			const message: Extract<SyncMessage, { type: "snapshot" }> = {
				type,
				...scope,
				streamId,
				snapshotId,
				seq,
				offset,
				totalBytes,
				data: reader.blob(),
			};
			if (vector !== undefined) message.vector = vector;
			checkSnapshot(message);
			return message;
		}
		case "epochChange":
			return { type, ...readScope(reader) };
		case "role":
			return { type, ...readScope(reader), role: reader.enumValue(ROLES) };
		case "backpressure":
			return { type, retryAfterMs: reader.uint() };
		case "error": {
			const message: Extract<SyncMessage, { type: "error" }> = {
				type,
				code: reader.enumValue(ERROR_CODES),
			};
			const id = reader.optional(reader.text);
			const detail = reader.optional(reader.text);
			const retryAfterMs = reader.optional(reader.uint);
			if (id !== undefined) message.id = id;
			if (detail !== undefined) message.message = detail;
			if (retryAfterMs !== undefined) message.retryAfterMs = retryAfterMs;
			return message;
		}
	}
}

/**
 * Encodes one frame with ASCII magic `FOLI`, a u8 version, a u8 message tag,
 * and a u32 body size followed by exactly that many bytes. All multibyte
 * integers use big-endian order. Positional fields use u64 integers, u8 enums,
 * and u32 lengths before lists, UTF-8 text, and raw byte payloads. A u8 marker
 * records whether an optional value is present (1) or absent (0).
 */
export function encodeSyncMessage(message: SyncMessage): Uint8Array {
	const tag = MESSAGE_TYPES.indexOf(message?.type) + 1;
	if (tag === 0) badFrame("Unknown message type");

	// Size and validate first so opaque data is copied directly into one buffer.
	const sizer = new FrameWriter();
	writeMessage(sizer, message);
	const frame = new Uint8Array(sizer.offset);
	const header = new DataView(frame.buffer);
	header.setUint32(0, MAGIC);
	header.setUint8(4, SYNC_PROTOCOL_VERSION);
	header.setUint8(5, tag);
	header.setUint32(6, frame.byteLength - HEADER_BYTES);
	const writer = new FrameWriter(frame);
	writeMessage(writer, message);
	if (writer.offset !== frame.byteLength) {
		badFrame("Message changed during encoding");
	}
	return frame;
}

/**
 * Decodes one complete frame. Opaque byte fields borrow the input buffer as
 * subarray views. Keep the frame immutable for as long as those fields are used.
 */
export function decodeSyncMessage(frame: Uint8Array): SyncMessage {
	if (!(frame instanceof Uint8Array)) badFrame("Expected a binary frame");
	if (frame.byteLength > MAX_SYNC_FRAME_BYTES)
		tooLarge("Frame exceeds its limit");
	if (frame.byteLength < HEADER_BYTES) badFrame("Truncated frame header");
	const header = new DataView(frame.buffer, frame.byteOffset, HEADER_BYTES);
	if (header.getUint32(0) !== MAGIC) badFrame("Invalid frame magic");
	if (header.getUint8(4) !== SYNC_PROTOCOL_VERSION) {
		throw new SyncProtocolError("unsupported-version", "Unknown frame version");
	}
	const type = MESSAGE_TYPES[header.getUint8(5) - 1];
	if (type === undefined) badFrame("Unknown message tag");
	const bodyLength = header.getUint32(6);
	if (bodyLength > MAX_SYNC_FRAME_BYTES - HEADER_BYTES)
		tooLarge("Body exceeds its limit");
	if (bodyLength !== frame.byteLength - HEADER_BYTES) {
		badFrame("Frame length does not match header");
	}
	const reader = new FrameReader(frame);
	const message = readMessage(reader, type);
	if (reader.offset !== frame.byteLength) badFrame("Trailing bytes in body");
	return message;
}
