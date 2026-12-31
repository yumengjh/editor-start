/**
 * What the core and the plugins expect of a browser and QuickJS does not have.
 * Not all of it: nothing here reads bytes (`TextDecoder`), and without
 * `structuredClone` the core copies blocks by itself.
 */
const { random, encode, load } = globalThis.native;
delete globalThis.native;

/** Runs one of the `libraries` of the crate, unless it is there. */
globalThis.loadLibrary = load;

globalThis.crypto = {
	getRandomValues(array) {
		const { buffer, byteOffset, byteLength } = array;
		if (byteLength > 65536) throw new RangeError("Too much at once");
		new Uint8Array(buffer, byteOffset, byteLength).set(random(byteLength));
		return array;
	},
};

// The core makes ids of it, and QuickJS has only a seeded one.
Math.random = () => {
	const [high, low] = crypto.getRandomValues(new Uint32Array(2));
	return ((high >>> 5) * 2 ** 26 + (low >>> 6)) / 2 ** 53;
};

globalThis.TextEncoder = class {
	encoding = "utf-8";
	encode(text = "") {
		return encode(String(text).toWellFormed());
	}
};
