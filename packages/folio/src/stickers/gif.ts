/**
 * Cropping and shrinking a GIF without losing its animation: every frame is
 * decoded, drawn as a viewer would, and written back with the same times and
 * the same number of rounds. No canvas: that shows a GIF's first frame only.
 */

export interface GifFrame {
	/** The whole picture as shown during this frame; reused by the next one. */
	rgba: Uint8ClampedArray;
	/** In hundredths of a second, as in the file. */
	delay: number;
}
export interface Gif {
	width: number;
	height: number;
	/** 0 is forever; null when the file does not say (once). */
	loop: number | null;
	/** How many frames there are. */
	count: number;
	frames(): Generator<GifFrame>;
}

/** More than this is no sticker, and would fill a phone's memory. */
const MAX_PIXELS = 4096 * 4096;

class Reader {
	at = 0;
	constructor(readonly bytes: Uint8Array) {}
	byte() {
		if (this.at >= this.bytes.length) throw new Error("the GIF ends early");
		return this.bytes[this.at++];
	}
	short() {
		return this.byte() | (this.byte() << 8);
	}
	take(size: number) {
		if (this.at + size > this.bytes.length)
			throw new Error("the GIF ends early");
		this.at += size;
		return this.bytes.subarray(this.at - size, this.at);
	}
	/** Data in sub-blocks, each with its length before it. */
	blocks() {
		const parts: Uint8Array[] = [];
		let total = 0;
		for (let size = this.byte(); size; size = this.byte()) {
			parts.push(this.take(size));
			total += size;
		}
		const out = new Uint8Array(total);
		let at = 0;
		for (const part of parts) {
			out.set(part, at);
			at += part.length;
		}
		return out;
	}
}

interface Image {
	x: number;
	y: number;
	width: number;
	height: number;
	table: Uint8Array;
	interlaced: boolean;
	codeSize: number;
	data: Uint8Array;
	delay: number;
	disposal: number;
	/** -1 for none. */
	clear: number;
}

/** Color numbers of one frame. Whatever is missing stays at `fill`. */
function unpack(
	codeSize: number,
	data: Uint8Array,
	size: number,
	fill: number,
) {
	const out = new Uint8Array(size).fill(Math.max(0, fill));
	if (codeSize < 1 || codeSize > 8) return out;
	const clear = 1 << codeSize;
	const prefix = new Uint16Array(4096);
	const suffix = new Uint8Array(4096);
	const stack = new Uint8Array(4097);
	for (let i = 0; i < clear; i++) suffix[i] = i;
	let width = codeSize + 1;
	let next = clear + 2;
	let old = -1;
	let first = 0;
	let bits = 0;
	let have = 0;
	let at = 0;
	for (let i = 0; i < data.length && at < size; ) {
		while (have < width && i < data.length) {
			bits |= data[i++] << have;
			have += 8;
		}
		while (have >= width && at < size) {
			const code = bits & ((1 << width) - 1);
			bits >>= width;
			have -= width;
			if (code === clear) {
				width = codeSize + 1;
				next = clear + 2;
				old = -1;
				continue;
			}
			if (code === clear + 1) return out;
			if (code > next || (old < 0 && code >= clear)) return out;
			let top = 0;
			let walk = code;
			// The code being defined right now: the last one and its first letter.
			if (code === next) {
				stack[top++] = first;
				walk = old;
			}
			while (walk >= clear) {
				stack[top++] = suffix[walk];
				walk = prefix[walk];
			}
			first = suffix[walk];
			stack[top++] = first;
			while (top && at < size) out[at++] = stack[--top];
			if (old >= 0 && next < 4096) {
				prefix[next] = old;
				suffix[next] = first;
				next++;
				if (next === 1 << width && width < 12) width++;
			}
			old = code;
		}
	}
	return out;
}

export const isGif = (bytes: Uint8Array) =>
	bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46;

export function readGif(bytes: Uint8Array): Gif {
	if (!isGif(bytes)) throw new Error("not a GIF");
	const file = new Reader(bytes);
	file.at = 6;
	const width = file.short();
	const height = file.short();
	if (!width || !height || width * height > MAX_PIXELS)
		throw new Error("the GIF is too large");
	const flags = file.byte();
	file.at += 2;
	const table = (bits: number) => file.take(3 << (bits + 1));
	const shared = flags & 0x80 ? table(flags & 7) : new Uint8Array(0);
	const images: Image[] = [];
	let loop: number | null = null;
	let control = { delay: 0, disposal: 0, clear: -1 };
	try {
		for (;;) {
			const kind = file.byte();
			if (kind === 0x3b) break;
			if (kind === 0x21) {
				const label = file.byte();
				const data = file.blocks();
				if (label === 0xf9 && data.length >= 4)
					control = {
						delay: data[1] | (data[2] << 8),
						disposal: (data[0] >> 2) & 7,
						clear: data[0] & 1 ? data[3] : -1,
					};
				else if (
					label === 0xff &&
					data.length >= 14 &&
					String.fromCharCode(...data.subarray(0, 11)) === "NETSCAPE2.0" &&
					data[11] === 1
				)
					loop = data[12] | (data[13] << 8);
				continue;
			}
			if (kind !== 0x2c) throw new Error("the GIF is damaged");
			const x = file.short();
			const y = file.short();
			const w = file.short();
			const h = file.short();
			const bits = file.byte();
			const own = bits & 0x80 ? table(bits & 7) : shared;
			const codeSize = file.byte();
			if (w * h > MAX_PIXELS) throw new Error("the GIF is too large");
			images.push({
				x,
				y,
				width: w,
				height: h,
				table: own,
				interlaced: Boolean(bits & 0x40),
				codeSize,
				data: file.blocks(),
				...control,
			});
			control = { delay: 0, disposal: 0, clear: -1 };
		}
	} catch (error) {
		// A file cut short still shows the frames that arrived.
		if (!images.length) throw error;
	}
	if (!images.length) throw new Error("the GIF has no picture");

	function* frames(): Generator<GifFrame> {
		const rgba = new Uint8ClampedArray(width * height * 4);
		let before: Uint8ClampedArray | null = null;
		let last: Image | null = null;
		for (const image of images) {
			if (last?.disposal === 2)
				for (let y = 0; y < last.height && y + last.y < height; y++) {
					const row = ((y + last.y) * width + last.x) * 4;
					const cut = Math.min(last.width, width - last.x);
					if (cut > 0) rgba.fill(0, row, row + cut * 4);
				}
			else if (last?.disposal === 3 && before) rgba.set(before);
			before = image.disposal === 3 ? rgba.slice() : null;
			draw(rgba, image);
			yield { rgba, delay: image.delay };
			last = image;
		}
	}
	function draw(rgba: Uint8ClampedArray, image: Image) {
		const { table, clear } = image;
		const colors = unpack(
			image.codeSize,
			image.data,
			image.width * image.height,
			clear,
		);
		let row = 0;
		// Every 8th row, then those between, in four passes.
		const passes = image.interlaced
			? [
					[0, 8],
					[4, 8],
					[2, 4],
					[1, 2],
				]
			: [[0, 1]];
		for (const [start, step] of passes)
			for (let y = start; y < image.height; y += step, row++) {
				if (y + image.y >= height) continue;
				for (let x = 0; x < image.width && x + image.x < width; x++) {
					const color = colors[row * image.width + x];
					if (color === clear) continue;
					const to = ((y + image.y) * width + x + image.x) * 4;
					rgba[to] = table[color * 3] ?? 0;
					rgba[to + 1] = table[color * 3 + 1] ?? 0;
					rgba[to + 2] = table[color * 3 + 2] ?? 0;
					rgba[to + 3] = 255;
				}
			}
	}
	return { width, height, loop, count: images.length, frames };
}

/* ------------------------------------------------------------------ */
/* Writing                                                             */
/* ------------------------------------------------------------------ */

export interface Area {
	x: number;
	y: number;
	width: number;
	height: number;
}

/** A part of the picture at another size: each new dot is the mean of the old ones. */
export function resample(
	rgba: Uint8ClampedArray,
	stride: number,
	area: Area,
	width: number,
	height: number,
	round: boolean,
): Uint8ClampedArray {
	const out = new Uint8ClampedArray(width * height * 4);
	const sx = area.width / width;
	const sy = area.height / height;
	for (let y = 0; y < height; y++) {
		const y0 = Math.floor(area.y + y * sy);
		const y1 = Math.max(y0 + 1, Math.floor(area.y + (y + 1) * sy));
		for (let x = 0; x < width; x++) {
			if (round) {
				const dx = (x + 0.5) / width - 0.5;
				const dy = (y + 0.5) / height - 0.5;
				if (dx * dx + dy * dy > 0.25) continue;
			}
			const x0 = Math.floor(area.x + x * sx);
			const x1 = Math.max(x0 + 1, Math.floor(area.x + (x + 1) * sx));
			let r = 0;
			let g = 0;
			let b = 0;
			let solid = 0;
			let all = 0;
			for (let v = y0; v < y1; v++)
				for (let u = x0; u < x1; u++) {
					const at = (v * stride + u) * 4;
					all++;
					if (!rgba[at + 3]) continue;
					r += rgba[at];
					g += rgba[at + 1];
					b += rgba[at + 2];
					solid++;
				}
			if (solid * 2 < all || !solid) continue;
			const to = (y * width + x) * 4;
			out[to] = r / solid;
			out[to + 1] = g / solid;
			out[to + 2] = b / solid;
			out[to + 3] = 255;
		}
	}
	return out;
}

const bin = (rgba: Uint8ClampedArray, at: number) =>
	((rgba[at] >> 3) << 10) | ((rgba[at + 1] >> 3) << 5) | (rgba[at + 2] >> 3);

/** One table of at most 255 colors for the whole animation, so it does not flicker. */
class Colors {
	private count = new Uint32Array(32768);
	private sum = [0, 1, 2].map(() => new Float64Array(32768));
	/** The number of each bin's color. */
	readonly number = new Uint8Array(32768);

	add(rgba: Uint8ClampedArray) {
		for (let at = 0; at < rgba.length; at += 4) {
			if (!rgba[at + 3]) continue;
			const b = bin(rgba, at);
			this.count[b]++;
			for (let c = 0; c < 3; c++) this.sum[c][b] += rgba[at + c];
		}
	}

	/** Median cut: the box with the most to gain is split until there are enough. */
	table(): Uint8Array {
		const { count, sum } = this;
		const part = (b: number, c: number) => (b >> (10 - 5 * c)) & 31;
		const measure = (bins: number[]) => {
			let axis = 0;
			let range = 0;
			let total = 0;
			for (let c = 0; c < 3; c++) {
				let lo = 31;
				let hi = 0;
				for (const b of bins) {
					lo = Math.min(lo, part(b, c));
					hi = Math.max(hi, part(b, c));
				}
				if (hi - lo > range) {
					range = hi - lo;
					axis = c;
				}
			}
			for (const b of bins) total += count[b];
			return { bins, axis, total, weight: range * Math.sqrt(total) };
		};
		const used: number[] = [];
		for (let b = 0; b < count.length; b++) if (count[b]) used.push(b);
		const boxes = [measure(used)];
		while (boxes.length < 255) {
			let at = 0;
			for (let i = 1; i < boxes.length; i++)
				if (boxes[i].weight > boxes[at].weight) at = i;
			const { bins, axis, total, weight } = boxes[at];
			if (!weight) break;
			bins.sort((a, b) => part(a, axis) - part(b, axis));
			let seen = 0;
			let cut = 0;
			while (cut < bins.length - 1 && seen < total / 2)
				seen += count[bins[cut++]];
			// Never between two bins of the same value, or nothing is gained.
			const value = part(bins[cut], axis);
			let start = cut;
			while (start > 0 && part(bins[start - 1], axis) === value) start--;
			if (!start) {
				start = cut;
				while (start < bins.length && part(bins[start], axis) === value)
					start++;
			}
			boxes[at] = measure(bins.slice(0, start));
			boxes.push(measure(bins.slice(start)));
		}
		const table = new Uint8Array(256 * 3);
		boxes.forEach(({ bins, total }, i) => {
			// Number 0 is "nothing here".
			for (const b of bins) this.number[b] = i + 1;
			for (let c = 0; c < 3; c++) {
				let all = 0;
				for (const b of bins) all += sum[c][b];
				table[(i + 1) * 3 + c] = total ? Math.round(all / total) : 0;
			}
		});
		return table;
	}
}

class Writer {
	private bytes = new Uint8Array(65536);
	private size = 0;
	put(...values: number[]) {
		for (const value of values) {
			if (this.size === this.bytes.length) {
				const more = new Uint8Array(this.size * 2);
				more.set(this.bytes);
				this.bytes = more;
			}
			this.bytes[this.size++] = value;
		}
	}
	short(value: number) {
		this.put(value & 255, (value >> 8) & 255);
	}
	done() {
		return this.bytes.slice(0, this.size);
	}
}

function pack(out: Writer, colors: Uint8Array) {
	out.put(8);
	let block: number[] = [];
	let bits = 0;
	let have = 0;
	let width = 9;
	const flush = () => {
		if (block.length) out.put(block.length, ...block);
		block = [];
	};
	const send = (code: number) => {
		bits |= code << have;
		have += width;
		while (have >= 8) {
			block.push(bits & 255);
			bits >>>= 8;
			have -= 8;
			if (block.length === 255) flush();
		}
	};
	/** code * 256 + color -> the code of both, plus one. */
	const known = new Uint16Array(4096 * 256);
	let next = 258;
	send(256);
	let code = colors[0];
	for (let i = 1; i < colors.length; i++) {
		const color = colors[i];
		const key = code * 256 + color;
		if (known[key]) {
			code = known[key] - 1;
			continue;
		}
		send(code);
		if (next < 4096) {
			known[key] = next + 1;
			if (next === 1 << width) width++;
			next++;
		} else {
			send(256);
			known.fill(0);
			width = 9;
			next = 258;
		}
		code = color;
	}
	send(code);
	send(257);
	if (have) block.push(bits & 255);
	flush();
	out.put(0);
}

export interface GifChange {
	area: Area;
	width: number;
	height: number;
	/** Transparent outside a circle. */
	round: boolean;
}

/**
 * The GIF, cropped and at another size. Works a frame at a time and lets the
 * page live in between; `onProgress` gets 0 to 1.
 */
export async function changeGif(
	gif: Gif,
	{ area, width, height, round }: GifChange,
	onProgress?: (share: number) => void,
	signal?: AbortSignal,
): Promise<Uint8Array> {
	let rested = Date.now();
	const rest = async (share: number) => {
		if (signal?.aborted) throw new DOMException("Aborted", "AbortError");
		if (Date.now() - rested < 24) return;
		onProgress?.(share);
		await new Promise((resolve) => setTimeout(resolve));
		rested = Date.now();
	};
	const small = (rgba: Uint8ClampedArray) =>
		resample(rgba, gif.width, area, width, height, round);

	const colors = new Colors();
	let done = 0;
	for (const { rgba } of gif.frames()) {
		colors.add(small(rgba));
		await rest(++done / gif.count / 2);
	}
	const table = colors.table();
	const out = new Writer();
	out.put(0x47, 0x49, 0x46, 0x38, 0x39, 0x61);
	out.short(width);
	out.short(height);
	out.put(0xf7, 0, 0, ...table);
	if (gif.loop !== null) {
		out.put(0x21, 0xff, 11);
		out.put(...Array.from("NETSCAPE2.0", (c) => c.charCodeAt(0)));
		out.put(3, 1);
		out.short(gif.loop);
		out.put(0);
	}
	/** A frame is written once the next one says what has to become of it. */
	let last: { shown: Uint8Array; written: Uint8Array; delay: number } | null =
		null;
	const write = (frame: NonNullable<typeof last>, disposal: number) => {
		out.put(0x21, 0xf9, 4, (disposal << 2) | 1);
		out.short(frame.delay);
		out.put(0, 0, 0x2c);
		out.short(0);
		out.short(0);
		out.short(width);
		out.short(height);
		out.put(0);
		pack(out, frame.written);
	};
	for (const { rgba, delay } of gif.frames()) {
		const picture = small(rgba);
		const shown = new Uint8Array(width * height);
		for (let i = 0; i < shown.length; i++)
			if (picture[i * 4 + 3]) shown[i] = colors.number[bin(picture, i * 4)];
		let written = shown;
		if (last) {
			const old = last.shown;
			// A dot that becomes clear: only an empty page can show that.
			const empty = shown.some((color, i) => !color && old[i]);
			write(last, empty ? 2 : 1);
			// Dots that stay are left out, which packs far smaller.
			if (!empty)
				written = shown.map((color, i) => (color === old[i] ? 0 : color));
		}
		last = { shown, written, delay };
		await rest(++done / gif.count / 2);
	}
	if (last) write(last, 1);
	out.put(0x3b);
	return out.done();
}
