/**
 * A minimal sync client for tests: keeps a base (last synced state) and a
 * local document, computes pushes from their difference and applies server
 * changes. The real client in the editor follows the same rules.
 */
import { hashBlock } from "@yumg/yueditor/versions";
import type { ServerCore } from "./core.js";
import type { Block, PushChange, RemoteChange } from "./types.js";

interface BaseEntry {
	block: Block;
	hash: string;
	key: string;
}

export type Resolve = "mine" | "theirs";

let pushCounter = 0;

export class SimClient<C> {
	base = new Map<string, BaseEntry>();
	cursor = "";
	local: Block[] = [];
	conflicts = 0;

	constructor(
		readonly core: ServerCore<C>,
		readonly docId: string,
		readonly ctx: C,
		readonly name = "client",
	) {}

	private keyOf(id: string): string | undefined {
		return this.base.get(id)?.key;
	}

	/** Place a block received from the server by its key among keyed local blocks. */
	private place(block: Block, key: string) {
		this.local = this.local.filter((b) => b.id !== block.id);
		let at = 0;
		for (let i = 0; i < this.local.length; i++) {
			const k = this.keyOf(this.local[i].id);
			if (k !== undefined && k < key) at = i + 1;
		}
		this.local.splice(at, 0, block);
	}

	private async pending(): Promise<Map<string, "changed" | "new">> {
		const out = new Map<string, "changed" | "new">();
		for (const block of this.local) {
			const entry = this.base.get(block.id);
			if (!entry) out.set(block.id, "new");
			else if ((await hashBlock(block)) !== entry.hash)
				out.set(block.id, "changed");
		}
		return out;
	}

	/** Apply server changes; blocks with unpushed local edits keep the local content. */
	private async apply(
		changes: readonly RemoteChange[],
		overwrite: ReadonlySet<string> = new Set(),
	) {
		const pending = await this.pending();
		const locallyDeleted = new Set(
			[...this.base.keys()].filter(
				(id) => !this.local.some((b) => b.id === id),
			),
		);
		for (const change of changes) {
			const mine = pending.has(change.id) || locallyDeleted.has(change.id);
			if ("deleted" in change) {
				this.base.delete(change.id);
				if (!mine || overwrite.has(change.id))
					this.local = this.local.filter((b) => b.id !== change.id);
				continue;
			}
			this.base.set(change.id, {
				block: change.block,
				hash: change.hash,
				key: change.key,
			});
			if (!mine || overwrite.has(change.id))
				this.place(change.block, change.key);
		}
	}

	private sortByKey() {
		const keyed = this.local.every((b) => this.base.has(b.id));
		if (!keyed) return;
		this.local.sort((a, b) => {
			const ka = this.keyOf(a.id) as string;
			const kb = this.keyOf(b.id) as string;
			return ka < kb ? -1 : ka > kb ? 1 : 0;
		});
	}

	async pull(): Promise<void> {
		let page: string | undefined;
		let reset = false;
		const received: RemoteChange[] = [];
		for (;;) {
			const res = await this.core.pull(
				this.ctx,
				this.docId,
				page ? { page } : { since: this.cursor },
			);
			reset ||= res.reset === true;
			received.push(...res.changes);
			if (res.next) {
				page = res.next;
				continue;
			}
			if (reset) {
				// Keep local blocks the server does not know as new; forget the old base.
				const known = new Set(received.map((c) => c.id));
				const localOnly = this.local.filter(
					(b) => !this.base.has(b.id) && !known.has(b.id),
				);
				this.base.clear();
				this.local = localOnly;
				await this.apply(received, known);
			} else {
				await this.apply(received);
			}
			this.cursor = res.cursor as string;
			if ((await this.pending()).size === 0) this.sortByKey();
			return;
		}
	}

	async diff(): Promise<PushChange[]> {
		const changes: PushChange[] = [];
		const ids = new Set(this.local.map((b) => b.id));
		const common = this.local
			.filter((b) => this.base.has(b.id))
			.map((b) => b.id);
		const baseOrder = [...this.base.entries()]
			.filter(([id]) => ids.has(id))
			.sort(([, a], [, b]) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0))
			.map(([id]) => id);
		const basePrev = new Map(
			baseOrder.map((id, i) => [id, baseOrder[i - 1] ?? null]),
		);
		const localPrev = new Map(
			common.map((id, i) => [id, common[i - 1] ?? null]),
		);
		for (let i = 0; i < this.local.length; i++) {
			const block = this.local[i];
			const after = this.local[i - 1]?.id ?? null;
			const entry = this.base.get(block.id);
			const moved =
				entry !== undefined &&
				basePrev.get(block.id) !== localPrev.get(block.id);
			if (!entry) {
				changes.push({ op: "put", id: block.id, block, baseHash: null, after });
			} else if ((await hashBlock(block)) !== entry.hash) {
				changes.push(
					moved
						? { op: "put", id: block.id, block, baseHash: entry.hash, after }
						: { op: "put", id: block.id, block, baseHash: entry.hash },
				);
			} else if (moved) {
				changes.push({ op: "move", id: block.id, after });
			}
		}
		for (const [id, entry] of this.base) {
			if (!ids.has(id))
				changes.push({ op: "delete", id, baseHash: entry.hash });
		}
		return changes;
	}

	/** Push until accepted, resolving conflicts the given way. */
	async sync(resolve: Resolve = "theirs"): Promise<void> {
		for (let round = 0; round < 20; round++) {
			const changes = await this.diff();
			if (changes.length === 0) {
				await this.pull();
				return;
			}
			const res = await this.core.push(this.ctx, this.docId, {
				v: 1,
				model: "blocks/v1",
				pushId: `${this.name}-${++pushCounter}`,
				base: this.cursor,
				changes,
			});
			if (res.status === "ok") {
				if (res.pull) {
					await this.pull();
					continue;
				}
				await this.apply(res.changes);
				const supplied = new Set(
					changes.filter((c) => c.op === "put").map((c) => c.id),
				);
				for (const block of this.local) {
					const key = res.keys[block.id];
					if (key === undefined) continue;
					const entry = this.base.get(block.id);
					if (supplied.has(block.id) || !entry) {
						this.base.set(block.id, {
							block,
							hash: await hashBlock(block),
							key,
						});
					} else {
						// Moved only: the server kept its content (sent in changes).
						this.base.set(block.id, { ...entry, key });
						if (entry.hash !== (await hashBlock(block)))
							this.place(entry.block, key);
					}
				}
				for (const change of changes)
					if (change.op === "delete") this.base.delete(change.id);
				this.cursor = res.cursor;
				this.sortByKey();
				return;
			}
			if (res.pull) {
				await this.pull();
				continue;
			}
			this.conflicts += res.conflicts.length;
			const conflicted = new Set(res.conflicts.map((c) => c.id));
			// "theirs": the server's version replaces the local one. "mine": keep
			// local content; the base moves to the server's, so the next push wins.
			await this.apply(
				res.changes,
				resolve === "theirs" ? conflicted : new Set(),
			);
			this.cursor = res.cursor;
		}
		throw new Error(`${this.name} did not converge`);
	}
}

export async function serverBlocks<C>(
	core: ServerCore<C>,
	docId: string,
): Promise<Block[]> {
	return (await core.getDocument(docId))?.blocks ?? [];
}

export function paragraph(id: string, text: string): Block {
	return { id, type: "paragraph", props: {}, content: [{ text }] };
}
