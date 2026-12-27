/** Files in a ZIP, not compressed: a .docx may be like that, and needs no library. */

const TABLE = Array.from({ length: 256 }, (_, n) => {
	let c = n;
	for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
	return c >>> 0;
});

export function crc32(bytes: Uint8Array): number {
	let c = 0xffffffff;
	for (const byte of bytes) c = TABLE[(c ^ byte) & 255] ^ (c >>> 8);
	return (c ^ 0xffffffff) >>> 0;
}

export function zip(files: Record<string, string | Uint8Array>) {
	const encoder = new TextEncoder();
	const parts: Uint8Array[] = [];
	const index: Uint8Array[] = [];
	let at = 0;
	for (const [path, content] of Object.entries(files)) {
		const name = encoder.encode(path);
		const data =
			typeof content === "string" ? encoder.encode(content) : content;
		// Both headers say the same: version, UTF-8 names, stored, 1980-01-01.
		const about = new DataView(new ArrayBuffer(26));
		[20, 0x800, 0, 0, 0x21].forEach((value, i) => {
			about.setUint16(i * 2, value, true);
		});
		about.setUint32(10, crc32(data), true);
		about.setUint32(14, data.length, true);
		about.setUint32(18, data.length, true);
		about.setUint16(22, name.length, true);
		const same = new Uint8Array(about.buffer);
		parts.push(Uint8Array.of(0x50, 0x4b, 3, 4), same, name, data);
		const where = new DataView(new ArrayBuffer(14));
		where.setUint32(10, at, true);
		index.push(
			Uint8Array.of(0x50, 0x4b, 1, 2, 20, 0),
			same,
			new Uint8Array(where.buffer),
			name,
		);
		at += 30 + name.length + data.length;
	}
	const size = index.reduce((sum, { length }) => sum + length, 0);
	const count = Object.keys(files).length;
	const end = new DataView(new ArrayBuffer(18));
	end.setUint16(4, count, true);
	end.setUint16(6, count, true);
	end.setUint32(8, size, true);
	end.setUint32(12, at, true);
	const all = [
		...parts,
		...index,
		Uint8Array.of(0x50, 0x4b, 5, 6),
		new Uint8Array(end.buffer),
	];
	const out = new Uint8Array(all.reduce((sum, { length }) => sum + length, 0));
	let to = 0;
	for (const part of all) {
		out.set(part, to);
		to += part.length;
	}
	return out;
}
