import { afterEach, expect, it, vi } from "vitest";
import { hash128 } from "./canonical";
import { sha256 } from "./sha256";

afterEach(() => vi.unstubAllGlobals());

const hex = (bytes: Uint8Array) =>
	[...bytes].map((byte) => byte.toString(16).padStart(2, "0")).join("");

it("gives the digests of the standard", () => {
	const of = (text: string) => hex(sha256(new TextEncoder().encode(text)));
	expect(of("")).toBe(
		"e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855",
	);
	expect(of("abc")).toBe(
		"ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
	);
});

it("is the browser's own at every length around a block", async () => {
	for (const length of [...Array(200).keys(), 4095, 4096, 100_003]) {
		const bytes = Uint8Array.from(
			{ length },
			(_, i) => (i * 167 + length) & 255,
		);
		const own = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
		expect(hex(sha256(bytes))).toBe(hex(own));
	}
});

it("hashes the same on a page without crypto.subtle", async () => {
	const text = "鱼 and 🐟";
	const secure = await hash128(text);
	vi.stubGlobal("crypto", {});
	expect(await hash128(text)).toBe(secure);
});
