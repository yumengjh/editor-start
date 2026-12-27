/**
 * Files out of a ZIP. Browsers have this only since 2022, later than the oldest
 * that the editor runs in, so it is here: RFC 1951, one bit after the other.
 */

const LENGTHS = [
	3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31, 35, 43, 51, 59, 67,
	83, 99, 115, 131, 163, 195, 227, 258,
];
const LENGTH_BITS = [
	0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5,
	5, 5, 0,
];
const DISTANCES = [
	1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97, 129, 193, 257, 385, 513, 769,
	1025, 1537, 2049, 3073, 4097, 6145, 8193, 12289, 16385, 24577,
];
const DISTANCE_BITS = [
	0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6, 7, 7, 8, 8, 9, 9, 10, 10, 11,
	11, 12, 12, 13, 13,
];
const ORDER = [
	16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15,
];

interface Codes {
	/** How many codes there are of each length, and what they mean, in order. */
	counts: Uint16Array;
	symbols: Uint16Array;
}
function codesOf(lengths: ArrayLike<number>): Codes {
	const counts = new Uint16Array(16);
	const symbols = new Uint16Array(lengths.length);
	for (let i = 0; i < lengths.length; i++) counts[lengths[i]]++;
	counts[0] = 0;
	const at = new Uint16Array(16);
	for (let i = 1; i < 15; i++) at[i + 1] = at[i] + counts[i];
	for (let i = 0; i < lengths.length; i++)
		if (lengths[i]) symbols[at[lengths[i]]++] = i;
	return { counts, symbols };
}
let fixed: [Codes, Codes] | undefined;

/** `size` is what the ZIP says it becomes: never more than that. */
export function inflate(
	from: Uint8Array,
	size: number,
): Uint8Array<ArrayBuffer> {
	const out = new Uint8Array(size);
	let at = 0;
	let to = 0;
	let held = 0;
	let holds = 0;
	const broken = () => new Error("This ZIP is damaged");
	const bits = (count: number) => {
		while (holds < count) {
			if (at >= from.length) throw broken();
			held |= from[at++] << holds;
			holds += 8;
		}
		const value = held & ((1 << count) - 1);
		held >>>= count;
		holds -= count;
		return value;
	};
	const symbol = ({ counts, symbols }: Codes) => {
		let code = 0;
		let first = 0;
		let index = 0;
		for (let length = 1; length < 16; length++) {
			if (!holds) {
				if (at >= from.length) throw broken();
				held = from[at++];
				holds = 8;
			}
			code |= held & 1;
			held >>>= 1;
			holds--;
			const count = counts[length];
			if (code - count < first) return symbols[index + code - first];
			index += count;
			first = (first + count) << 1;
			code <<= 1;
		}
		throw broken();
	};
	for (let last = 0; !last; ) {
		last = bits(1);
		const kind = bits(2);
		if (kind === 0) {
			held = 0;
			holds = 0;
			const length = from[at] | (from[at + 1] << 8);
			at += 4;
			if (at + length > from.length || to + length > size) throw broken();
			out.set(from.subarray(at, at + length), to);
			at += length;
			to += length;
			continue;
		}
		if (kind === 3) throw broken();
		let codes: [Codes, Codes];
		if (kind === 1) {
			fixed ??= [
				codesOf(
					Array.from({ length: 288 }, (_, i) =>
						i < 144 ? 8 : i < 256 ? 9 : i < 280 ? 7 : 8,
					),
				),
				codesOf(new Array(30).fill(5)),
			];
			codes = fixed;
		} else {
			const literals = bits(5) + 257;
			const distances = bits(5) + 1;
			const count = bits(4) + 4;
			const lengths = new Uint8Array(19);
			for (let i = 0; i < count; i++) lengths[ORDER[i]] = bits(3);
			const how = codesOf(lengths);
			const all = new Uint8Array(literals + distances);
			for (let i = 0; i < all.length; ) {
				const what = symbol(how);
				if (what < 16) {
					all[i++] = what;
					continue;
				}
				if (what === 16 && !i) throw broken();
				const value = what === 16 ? all[i - 1] : 0;
				let times =
					what === 16 ? 3 + bits(2) : what === 17 ? 3 + bits(3) : 11 + bits(7);
				if (i + times > all.length) throw broken();
				while (times--) all[i++] = value;
			}
			codes = [
				codesOf(all.subarray(0, literals)),
				codesOf(all.subarray(literals)),
			];
		}
		for (;;) {
			const what = symbol(codes[0]);
			if (what === 256) break;
			if (what < 256) {
				if (to >= size) throw broken();
				out[to++] = what;
				continue;
			}
			if (what > 285) throw broken();
			const length = LENGTHS[what - 257] + bits(LENGTH_BITS[what - 257]);
			const far = symbol(codes[1]);
			if (far > 29) throw broken();
			const distance = DISTANCES[far] + bits(DISTANCE_BITS[far]);
			if (distance > to || to + length > size) throw broken();
			for (let i = 0; i < length; i++, to++) out[to] = out[to - distance];
		}
	}
	if (to !== size) throw broken();
	return out;
}

/** More than any document has: a small file may say that it becomes endless. */
const MOST = 200 * 1024 * 1024;

/** The files in it by path, each unpacked when it is asked for. */
export function unzip(bytes: Uint8Array) {
	const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
	let end = bytes.length - 22;
	const last = Math.max(0, end - 0xffff);
	while (end >= last && view.getUint32(end, true) !== 0x06054b50) end--;
	if (end < last) throw new Error("This is no ZIP");
	const files = new Map<string, () => Uint8Array<ArrayBuffer>>();
	let left = MOST;
	let at = view.getUint32(end + 16, true);
	for (let n = view.getUint16(end + 10, true); n > 0; n--) {
		if (view.getUint32(at, true) !== 0x02014b50) break;
		const method = view.getUint16(at + 10, true);
		const packed = view.getUint32(at + 20, true);
		const size = view.getUint32(at + 24, true);
		const name = view.getUint16(at + 28, true);
		const start = view.getUint32(at + 42, true);
		const path = new TextDecoder().decode(
			bytes.subarray(at + 46, at + 46 + name),
		);
		files.set(path, () => {
			left -= size;
			if (left < 0 || (method !== 0 && method !== 8))
				throw new Error("This ZIP cannot be read");
			const from =
				start +
				30 +
				view.getUint16(start + 26, true) +
				view.getUint16(start + 28, true);
			const data = bytes.subarray(from, from + packed);
			return method ? inflate(data, size) : new Uint8Array(data);
		});
		at +=
			46 + name + view.getUint16(at + 30, true) + view.getUint16(at + 32, true);
	}
	return files;
}
