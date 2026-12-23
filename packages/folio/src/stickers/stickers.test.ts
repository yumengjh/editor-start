import { describe, expect, it } from "vitest";
import { Cutout, visibleArea } from "./cutout";
import { changeGif, readGif } from "./gif";

/** 2 frames of 4 × 4: red, then a blue 2 × 2 in the middle that is taken away again. */
const all = (w: number, h: number) => ({ x: 0, y: 0, width: w, height: h });
type Dot = readonly [number, number, number] | null;
const RED = [255, 0, 0] as const;
const BLUE = [0, 0, 255] as const;

/** A GIF whose frames are given dot by dot, written with codes that never grow. */
function gifOf(
	width: number,
	height: number,
	frames: { dots: Dot[]; delay: number; disposal?: number }[],
	loop: number | null = 0,
) {
	const table = [RED, BLUE, [0, 255, 0], [0, 0, 0]].flat();
	const bytes = [
		...Array.from("GIF89a", (c) => c.charCodeAt(0)),
		width,
		0,
		height,
		0,
		0x81,
		0,
		0,
		...table,
	];
	if (loop !== null)
		bytes.push(
			0x21,
			0xff,
			11,
			...Array.from("NETSCAPE2.0", (c) => c.charCodeAt(0)),
			3,
			1,
			loop,
			0,
			0,
		);
	for (const { dots, delay, disposal = 1 } of frames) {
		bytes.push(0x21, 0xf9, 4, (disposal << 2) | 1, delay, 0, 3, 0);
		bytes.push(0x2c, 0, 0, 0, 0, width, 0, height, 0, 0, 2);
		// Three-bit codes, with a "clear" (4) before every second color.
		const codes: number[] = [];
		dots.forEach((dot, i) => {
			if (i % 2 === 0) codes.push(4);
			codes.push(dot === null ? 3 : dot === RED ? 0 : 1);
		});
		codes.push(5);
		const data: number[] = [];
		let bits = 0;
		let have = 0;
		for (const code of codes) {
			bits |= code << have;
			have += 3;
			while (have >= 8) {
				data.push(bits & 255);
				bits >>= 8;
				have -= 8;
			}
		}
		if (have) data.push(bits & 255);
		bytes.push(data.length, ...data, 0);
	}
	bytes.push(0x3b);
	return new Uint8Array(bytes);
}
const fill = (n: number, dot: Dot) => Array.from({ length: n }, () => dot);
const shown = (bytes: Uint8Array) =>
	Array.from(readGif(bytes).frames(), ({ rgba, delay }) => ({
		delay,
		dots: Array.from({ length: rgba.length / 4 }, (_, i) =>
			rgba[i * 4 + 3] ? Array.from(rgba.slice(i * 4, i * 4 + 3)).join() : null,
		),
	}));

describe("GIF", () => {
	const half = [...fill(8, RED), ...fill(8, null)];
	const moving = gifOf(4, 4, [
		{ dots: half, delay: 7, disposal: 2 },
		{ dots: [...fill(8, null), ...fill(8, BLUE)], delay: 12 },
		{ dots: [...fill(4, RED), ...fill(12, null)], delay: 3 },
	]);

	it("reads frames as a viewer shows them", () => {
		const [a, b, c] = shown(moving);
		expect(a.dots).toEqual([
			...fill(8, null).map(() => "255,0,0"),
			...fill(8, null),
		]);
		// The first frame was taken away; the third is drawn over the second.
		expect(b.dots.slice(0, 8)).toEqual(fill(8, null));
		expect(c.dots[0]).toBe("255,0,0");
		expect(c.dots[15]).toBe("0,0,255");
	});

	it("written again it shows the same, with its times and rounds", async () => {
		const gif = readGif(moving);
		const out = await changeGif(gif, {
			area: all(4, 4),
			width: 4,
			height: 4,
			round: false,
		});
		expect(shown(out)).toEqual(shown(moving));
		expect(readGif(out).loop).toBe(0);
		const once = await changeGif(
			readGif(gifOf(4, 4, [{ dots: half, delay: 1 }], null)),
			{ area: all(4, 4), width: 4, height: 4, round: false },
		);
		expect(readGif(once).loop).toBeNull();
	});

	it("is cropped and shrunk", async () => {
		const out = await changeGif(readGif(moving), {
			area: { x: 0, y: 0, width: 4, height: 2 },
			width: 2,
			height: 1,
			round: false,
		});
		const gif = readGif(out);
		expect([gif.width, gif.height]).toEqual([2, 1]);
		expect(shown(out)[0].dots).toEqual(["255,0,0", "255,0,0"]);
		expect(shown(out)[1].dots).toEqual([null, null]);
	});

	it("many colors and long runs survive the packing", async () => {
		// Noise makes every code length and a full table.
		const size = 160;
		const rgba = new Uint8ClampedArray(size * size * 4);
		let seed = 1;
		for (let i = 0; i < size * size; i++) {
			seed = (seed * 48271) % 2147483647;
			rgba.set(
				[(seed % 6) * 48, ((seed >> 4) % 6) * 48, ((seed >> 9) % 6) * 48, 255],
				i * 4,
			);
		}
		const out = await changeGif(
			{
				width: size,
				height: size,
				loop: 0,
				count: 1,
				*frames() {
					yield { rgba, delay: 5 };
				},
			},
			{ area: all(size, size), width: size, height: size, round: false },
		);
		const [{ rgba: back }] = readGif(out).frames();
		expect(Buffer.from(back).equals(Buffer.from(rgba))).toBe(true);
	});

	it("can be stopped, and says what is wrong with a bad file", async () => {
		const stop = new AbortController();
		stop.abort();
		await expect(
			changeGif(
				readGif(moving),
				{ area: all(4, 4), width: 4, height: 4, round: false },
				undefined,
				stop.signal,
			),
		).rejects.toThrow("Aborted");
		expect(() => readGif(new Uint8Array([1, 2, 3]))).toThrow("not a GIF");
		expect(() => readGif(moving.slice(0, 20))).toThrow("ends early");
		// What arrived of a longer file is shown.
		expect(readGif(moving.slice(0, -12)).count).toBeGreaterThan(0);
	});
});

describe("cutting out", () => {
	/** Red 6 × 6 with a blue 2 × 2 in the middle. */
	const picture = () => {
		const rgba = new Uint8ClampedArray(6 * 6 * 4);
		for (let i = 0; i < 36; i++) {
			const x = i % 6;
			const y = Math.floor(i / 6);
			const inside = x > 1 && x < 4 && y > 1 && y < 4;
			rgba.set([...(inside ? BLUE : RED), 255], i * 4);
		}
		return { width: 6, height: 6, rgba };
	};

	it("takes away the background around a point, and undoes it", () => {
		const cut = new Cutout(picture());
		expect(cut.remove(0, 0, 20)).toEqual(all(6, 6));
		expect(cut.mask.filter(Boolean)).toHaveLength(4);
		expect(cut.remove(0, 0, 20)).toBeNull();
		cut.undo();
		expect(cut.used).toBe(false);
		expect(cut.canUndo).toBe(false);
		cut.remove(0, 0, 100);
		expect(cut.mask.some(Boolean)).toBe(false);
	});

	it("paints a part as it is in the whole", () => {
		const cut = new Cutout(picture());
		cut.remove(0, 0, 20);
		const whole = cut.paint(all(6, 6)).rgba;
		const { area, rgba } = cut.paint({ x: 2, y: 3, width: 2, height: 1 });
		expect(area).toEqual({ x: 1, y: 2, width: 4, height: 3 });
		for (let y = 0; y < area.height; y++) {
			const row = ((y + area.y) * 6 + area.x) * 4;
			expect([...rgba.subarray(y * 16, (y + 1) * 16)]).toEqual([
				...whole.subarray(row, row + 16),
			]);
		}
	});

	it("rubs away and brings back; a stroke is one step", () => {
		const cut = new Cutout(picture());
		cut.rub({ x: 0, y: 3 }, { x: 3, y: 3 }, 1, 0);
		cut.rub({ x: 3, y: 3 }, { x: 6, y: 3 }, 1, 0);
		cut.endRub();
		expect(cut.mask.filter((v) => !v).length).toBeGreaterThanOrEqual(12);
		cut.rub({ x: 3, y: 3 }, { x: 3, y: 3 }, 1, 255);
		cut.endRub();
		expect(cut.mask[3 * 6 + 3]).toBe(255);
		cut.undo();
		cut.undo();
		expect(cut.used).toBe(false);
	});

	it("fades the edge to the inside only", () => {
		const cut = new Cutout(picture());
		cut.remove(0, 0, 20);
		const { rgba: out } = cut.paint(all(6, 6));
		expect(out[1 * 4 + 3]).toBe(0);
		const edge = out[(2 * 6 + 2) * 4 + 3];
		expect(edge).toBeGreaterThan(0);
		expect(edge).toBeLessThan(255);
		expect(visibleArea({ width: 6, height: 6, rgba: out })).toEqual({
			x: 2,
			y: 2,
			width: 2,
			height: 2,
		});
		expect(
			visibleArea({ width: 1, height: 1, rgba: new Uint8ClampedArray(4) }),
		).toBeNull();
	});
});
