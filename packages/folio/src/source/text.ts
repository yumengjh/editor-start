import type { SourceEdit } from "./index";

interface Piece {
	buffer: { text: string };
	from: number;
	to: number;
}

interface TextRange {
	from: number;
	to: number;
	nextFrom: number;
	nextTo: number;
}

// Bound the number of pieces created by a typing burst in one place.
const INSERT_CHUNK = 256;

/** A piece table that only joins the slices a reader asks for. */
export class SourceText {
	readonly length: number;
	private readonly starts: number[];

	private constructor(private readonly pieces: readonly Piece[]) {
		let offset = 0;
		this.starts = pieces.map((piece) => {
			const start = offset;
			offset += piece.to - piece.from;
			return start;
		});
		this.length = offset;
	}

	static from(text: string): SourceText {
		return new SourceText(
			text ? [{ buffer: { text }, from: 0, to: text.length }] : [],
		);
	}

	private pieceAt(offset: number): number {
		if (offset === this.length) return this.pieces.length;
		let low = 0;
		let high = this.starts.length;
		while (high - low > 1) {
			const mid = (low + high) >>> 1;
			if (this.starts[mid] <= offset) low = mid;
			else high = mid;
		}
		return low;
	}

	charCodeAt(offset: number): number {
		if (offset < 0 || offset >= this.length) return Number.NaN;
		const index = this.pieceAt(offset);
		const { buffer, from } = this.pieces[index];
		return buffer.text.charCodeAt(from + offset - this.starts[index]);
	}

	slice(from: number, to = this.length): string {
		if (from >= to) return "";
		const first = this.pieceAt(from);
		const last = this.pieceAt(to - 1);
		const piece = this.pieces[first];
		const offset = piece.from + from - this.starts[first];
		if (first === last)
			return piece.buffer.text.slice(offset, offset + to - from);
		const chunks = [piece.buffer.text.slice(offset, piece.to)];
		for (let index = first + 1; index <= last; index++) {
			const { buffer, from: start, to: end } = this.pieces[index];
			chunks.push(
				buffer.text.slice(
					start,
					Math.min(end, start + to - this.starts[index]),
				),
			);
		}
		return chunks.join("");
	}

	splice({ from, to, insert }: SourceEdit): SourceText {
		if (
			!Number.isInteger(from) ||
			!Number.isInteger(to) ||
			from < 0 ||
			from > to ||
			to > this.length
		)
			throw new RangeError("Invalid source edit");
		if (this.slice(from, to) === insert) return this;
		const first = this.pieceAt(from);
		const last = this.pieceAt(to);
		const pieces = this.pieces.slice(0, first);
		if (from > this.starts[first]) {
			const piece = this.pieces[first];
			pieces.push({ ...piece, to: piece.from + from - this.starts[first] });
		}
		if (insert) {
			const previous = pieces.at(-1);
			if (
				from === to &&
				previous?.from === 0 &&
				previous.to === previous.buffer.text.length &&
				previous.to + insert.length <= INSERT_CHUNK
			) {
				const text = previous.buffer.text + insert;
				pieces[pieces.length - 1] = {
					buffer: { text },
					from: 0,
					to: text.length,
				};
			} else {
				pieces.push({ buffer: { text: insert }, from: 0, to: insert.length });
			}
		}
		if (last < this.pieces.length) {
			const piece = this.pieces[last];
			pieces.push(
				to === this.starts[last]
					? piece
					: { ...piece, from: piece.from + to - this.starts[last] },
			);
			for (let index = last + 1; index < this.pieces.length; index++)
				pieces.push(this.pieces[index]);
		}
		return new SourceText(pieces);
	}

	/** Shared buffer ranges keep their order through any sequence of splices. */
	changedRanges(next: SourceText): TextRange[] {
		if (this === next) return [];
		const positions = new Map<
			Piece["buffer"],
			{ indices: number[]; cursor: number }
		>();
		for (let index = 0; index < next.pieces.length; index++) {
			const { buffer } = next.pieces[index];
			const position = positions.get(buffer);
			if (position) position.indices.push(index);
			else positions.set(buffer, { indices: [index], cursor: 0 });
		}
		const changes: TextRange[] = [];
		let from = 0;
		let nextFrom = 0;
		const gap = (to: number, nextTo: number) => {
			if (from < to || nextFrom < nextTo)
				changes.push({ from, to, nextFrom, nextTo });
		};
		for (let index = 0; index < this.pieces.length; index++) {
			const piece = this.pieces[index];
			const position = positions.get(piece.buffer);
			if (!position) continue;
			while (position.cursor < position.indices.length) {
				const target = position.indices[position.cursor];
				const other = next.pieces[target];
				if (other.from >= piece.to) break;
				const start = Math.max(piece.from, other.from);
				const end = Math.min(piece.to, other.to);
				if (start < end) {
					const at = this.starts[index] + start - piece.from;
					const nextAt = next.starts[target] + start - other.from;
					gap(at, nextAt);
					from = at + end - start;
					nextFrom = nextAt + end - start;
				}
				if (other.to > piece.to) break;
				position.cursor++;
			}
		}
		gap(this.length, next.length);
		return changes;
	}

	editsTo(next: SourceText): SourceEdit[] {
		const edits: SourceEdit[] = [];
		for (const { from, to, nextFrom, nextTo } of this.changedRanges(next)) {
			const insert = next.slice(nextFrom, nextTo);
			if (to - from !== insert.length || this.slice(from, to) !== insert)
				edits.push({ from: nextFrom, to: nextFrom + to - from, insert });
		}
		return edits;
	}
}
