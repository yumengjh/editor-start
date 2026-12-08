import type { SyncMessage, UpdateGroup, UpdatePart } from "./protocol";

type Scope = Pick<UpdateGroup, "docId" | "epoch">;

export type MemoryHubReceipt =
	| Extract<SyncMessage, { type: "ack" }>
	| (Extract<SyncMessage, { type: "error" }> & {
			code: "conflict";
			id: string;
	  });

export interface MemoryHubDelivery extends Scope {
	kind: "send" | "update" | "ack" | "conflict";
	peerId: string;
	groupId: string;
}

export interface MemoryHubOptions {
	/** Schedules each packet copy by delay from enqueue time. An empty list drops it. */
	schedule?(delivery: MemoryHubDelivery): readonly number[];
}

export interface MemoryHubPeerOptions extends Scope {
	peerId: string;
	/** Apply one group synchronously and atomically. A thrown error leaves it eligible for replay. */
	merge(group: UpdateGroup): void;
	onReceipt?(receipt: MemoryHubReceipt): void;
}

export interface MemoryHubClient {
	readonly pendingCount: number;
	/** Queue an update for acceptance. All peers, including the sender, merge accepted updates. */
	send(group: UpdateGroup): void;
	disconnect(): void;
	reconnect(): void;
}

interface AcceptedGroup {
	group: UpdateGroup;
	seq: number;
}

interface Log {
	accepted: Map<string, AcceptedGroup>;
	peers: Set<Peer>;
}

interface Peer extends MemoryHubPeerOptions {
	log: Log;
	outbox: Map<string, UpdateGroup>;
	applied: Set<string>;
	connected: boolean;
	partitioned: boolean;
	generation: number;
}

interface DeliveryBatch {
	run: (() => void)[];
	next: number;
}

const immediate = [0];

function isOnline(peer: Peer): boolean {
	return peer.connected && !peer.partitioned;
}

function copyGroup(group: UpdateGroup): UpdateGroup {
	const updates = group.updates.map(({ streamId, update }): UpdatePart => {
		return { streamId, update: new Uint8Array(update) };
	});
	return { ...group, updates };
}

function sameUpdates(left: UpdateGroup, right: UpdateGroup): boolean {
	return (
		left.updates.length === right.updates.length &&
		left.updates.every(({ streamId, update }, index) => {
			const other = right.updates[index];
			return (
				streamId === other.streamId &&
				update.length === other.update.length &&
				update.every((byte, offset) => byte === other.update[offset])
			);
		})
	);
}

/** Deterministic in-memory transport with a separate acceptance log per document and epoch. */
export class MemoryHub {
	readonly #schedule: MemoryHubOptions["schedule"];
	readonly #documents = new Map<string, Map<number, Log>>();
	readonly #peers = new Map<string, Peer>();
	readonly #deliveries = new Map<number, DeliveryBatch>();
	#now = 0;
	#running = false;

	constructor(options: MemoryHubOptions = {}) {
		this.#schedule = options.schedule;
	}

	get now(): number {
		return this.#now;
	}

	/** Connect a peer to a document and epoch and schedule its initial replay. */
	connect(options: MemoryHubPeerOptions): MemoryHubClient {
		if (this.#peers.has(options.peerId)) {
			throw new Error(`Peer already registered: ${options.peerId}`);
		}
		const log = this.#logFor(options);
		const peer: Peer = {
			...options,
			log,
			outbox: new Map(),
			applied: new Set(),
			connected: true,
			partitioned: false,
			generation: 0,
		};
		this.#peers.set(peer.peerId, peer);
		log.peers.add(peer);
		this.#catchUp(peer);
		return {
			get pendingCount() {
				return peer.outbox.size;
			},
			send: (group) => this.#send(peer, group),
			disconnect: () => this.#setLink(peer, "connected", false),
			reconnect: () => this.#setLink(peer, "connected", true),
		};
	}

	partition(peerId: string): void {
		this.#setLink(this.#findPeer(peerId), "partitioned", true);
	}

	heal(peerId: string): void {
		this.#setLink(this.#findPeer(peerId), "partitioned", false);
	}

	/** Deliver packets due by the end of the given period, in enqueue order at equal times. */
	advanceBy(elapsed: number): void {
		const until = this.#dueAt(elapsed);
		this.#runDeliveries(until);
		this.#now = until;
	}

	/** Deliver every currently scheduled packet, including any packets produced during delivery. */
	flush(): void {
		this.#runDeliveries(Infinity);
	}

	#logFor({ docId, epoch }: Scope): Log {
		let epochs = this.#documents.get(docId);
		if (!epochs) {
			epochs = new Map();
			this.#documents.set(docId, epochs);
		}
		let log = epochs.get(epoch);
		if (!log) {
			log = { accepted: new Map(), peers: new Set() };
			epochs.set(epoch, log);
		}
		return log;
	}

	#findPeer(peerId: string): Peer {
		const peer = this.#peers.get(peerId);
		if (!peer) throw new Error(`Unknown peer: ${peerId}`);
		return peer;
	}

	#setLink(
		peer: Peer,
		flag: "connected" | "partitioned",
		value: boolean,
	): void {
		const wasOnline = isOnline(peer);
		peer[flag] = value;
		const online = isOnline(peer);
		if (online === wasOnline) return;
		if (online) {
			this.#catchUp(peer);
		} else {
			peer.generation++;
		}
	}

	#catchUp(peer: Peer): void {
		for (const group of peer.outbox.values()) this.#transmit(peer, group);
		for (const { group } of peer.log.accepted.values()) {
			this.#deliver(peer, group);
		}
	}

	#send(peer: Peer, group: UpdateGroup): void {
		if (group.docId !== peer.docId || group.epoch !== peer.epoch) {
			throw new Error("Update group is outside the peer's document and epoch");
		}
		const pending = peer.outbox.get(group.id);
		if (pending) {
			if (!sameUpdates(pending, group)) {
				throw new Error(`Conflicting pending update group: ${group.id}`);
			}
			return;
		}
		const submitted = copyGroup(group);
		peer.outbox.set(submitted.id, submitted);
		this.#transmit(peer, submitted);
	}

	#transmit(peer: Peer, group: UpdateGroup): void {
		this.#enqueue(peer, "send", group.id, () => this.#accept(peer, group));
	}

	#accept(peer: Peer, submitted: UpdateGroup): void {
		const { id, docId, epoch } = submitted;
		const { log } = peer;
		let accepted = log.accepted.get(id);
		if (!accepted) {
			accepted = { group: submitted, seq: log.accepted.size + 1 };
			log.accepted.set(id, accepted);
			for (const recipient of log.peers) this.#deliver(recipient, submitted);
		} else if (
			accepted.group !== submitted &&
			!sameUpdates(accepted.group, submitted)
		) {
			this.#receipt(peer, submitted, { type: "error", code: "conflict", id });
			return;
		}
		this.#receipt(peer, submitted, {
			type: "ack",
			docId,
			epoch,
			id,
			seq: accepted.seq,
		});
	}

	#deliver(peer: Peer, group: UpdateGroup): void {
		if (peer.applied.has(group.id)) return;
		this.#enqueue(peer, "update", group.id, () => {
			if (peer.applied.has(group.id)) return;
			peer.merge(copyGroup(group));
			peer.applied.add(group.id);
		});
	}

	#receipt(
		peer: Peer,
		submitted: UpdateGroup,
		receipt: MemoryHubReceipt,
	): void {
		const kind = receipt.type === "ack" ? "ack" : "conflict";
		this.#enqueue(peer, kind, receipt.id, () => {
			if (peer.outbox.get(receipt.id) !== submitted) return;
			peer.outbox.delete(receipt.id);
			peer.onReceipt?.(receipt);
		});
	}

	#enqueue(
		peer: Peer,
		kind: MemoryHubDelivery["kind"],
		groupId: string,
		deliver: () => void,
	): void {
		if (!isOnline(peer)) return;
		const generation = peer.generation;
		const run = () => {
			if (peer.generation === generation) deliver();
		};
		const delays =
			this.#schedule?.({
				kind,
				peerId: peer.peerId,
				docId: peer.docId,
				epoch: peer.epoch,
				groupId,
			}) ?? immediate;
		for (const delay of delays) {
			const due = this.#dueAt(delay);
			let batch = this.#deliveries.get(due);
			if (!batch) {
				batch = { run: [], next: 0 };
				this.#deliveries.set(due, batch);
			}
			batch.run.push(run);
		}
	}

	#dueAt(delay: number): number {
		const due = this.#now + delay;
		if (delay < 0 || !Number.isFinite(due)) {
			throw new RangeError("Delivery delay must produce a finite future time");
		}
		return due;
	}

	#runDeliveries(until: number): void {
		if (this.#running) throw new Error("MemoryHub delivery is already running");
		this.#running = true;
		try {
			while (this.#deliveries.size > 0) {
				let due = Infinity;
				for (const time of this.#deliveries.keys()) due = Math.min(due, time);
				if (due > until) break;
				const batch = this.#deliveries.get(due);
				if (!batch) break;
				this.#now = due;
				while (batch.next < batch.run.length) {
					const run = batch.run[batch.next++];
					run();
				}
				this.#deliveries.delete(due);
			}
		} finally {
			this.#running = false;
		}
	}
}
