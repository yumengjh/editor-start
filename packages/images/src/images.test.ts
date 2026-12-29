import { afterEach, describe, expect, it, vi } from "vitest";
import { nameOf, readDataUrl, toDataUrl, withoutPlace } from "./bytes";
import { github } from "./github";
import { s3, sign } from "./s3";
import type { HostingError, ImageProvider, Settings } from "./types";

const bytes = (...parts: (number | string)[]) =>
	Uint8Array.from(
		parts.flatMap((part) =>
			typeof part === "string" ? [...part].map((c) => c.charCodeAt(0)) : [part],
		),
	);
const { signal } = new AbortController();
const picture = { name: "ab/cd.png", type: "image/png", bytes: bytes("dot") };

afterEach(() => vi.unstubAllGlobals());

/** Answers one question after the other, and returns what was asked. */
function answers(...all: [status: number, body?: unknown][]) {
	const asked: { url: string; init: RequestInit }[] = [];
	vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
		asked.push({ url, init });
		const [status, body = {}] = all.shift() ?? [500];
		return new Response(
			typeof body === "string" ? body : JSON.stringify(body),
			{ status },
		);
	});
	return asked;
}
const problem = (run: () => unknown) =>
	Promise.resolve()
		.then(run)
		.then(
			() => null,
			(error: HostingError) => [error.problem, error.detail],
		);
const put = (provider: ImageProvider, settings: Settings) =>
	provider.put(picture, settings, signal);

describe("the bytes of a picture", () => {
	it("are read from the document and written back", () => {
		const src = toDataUrl("image/png", bytes(0, 1, 254, 255));
		expect(src).toBe("data:image/png;base64,AAH+/w==");
		expect([...readDataUrl(src).bytes]).toEqual([0, 1, 254, 255]);
		const svg = readDataUrl("data:image/svg+xml,%3Csvg/%3E");
		expect([svg.type, new TextDecoder().decode(svg.bytes)]).toEqual([
			"image/svg+xml",
			"<svg/>",
		]);
	});

	it("make its name, the same for the same picture", async () => {
		const name = await nameOf("image/jpeg", bytes("a"));
		expect(name).toBe("ca/978112ca1bbdcafac231b39a23dc4da7.jpg");
		expect(await nameOf("image/svg+xml", bytes("b"))).toMatch(/\.svg$/);
	});

	/** An Exif part with which way up it is, and a place. */
	const exif = (up: number) => [
		...[0xff, 0xe1, 0, 38, "Exif", 0, 0],
		...["II", 42, 0, 8, 0, 0, 0],
		...[1, 0, 0x12, 1, 3, 0, 1, 0, 0, 0, up, 0, 0, 0],
		...["31N121E?"],
	];
	const comment = [0xff, 0xfe, 0, 6, "home"];
	const table = [0xff, 0xdb, 0, 3, 7];
	const scan = [0xff, 0xda, 0, 2, 1, 2, 0xff, 0xd9];

	it("lose where it was taken, but not which way up it is", () => {
		const jpeg = (...parts: (number | string)[]) =>
			bytes(0xff, 0xd8, ...parts, ...table, ...scan);
		expect(withoutPlace(jpeg(...exif(1), ...comment))).toEqual(jpeg());
		const turned = withoutPlace(jpeg(...exif(6), ...comment));
		const text = String.fromCharCode(...turned);
		expect(text).toContain("Exif");
		expect(text).not.toContain("31N");
		// Read once more it says the same.
		expect(withoutPlace(turned)).toEqual(turned);
		expect(turned.length).toBe(jpeg().length + 36);
	});

	it("lose what is written in a PNG or a WebP, and stay whole", () => {
		const head = [0x89, "PNG", 13, 10, 26, 10];
		const text = [0, 0, 0, 2, "tEXt", "me", 1, 2, 3, 4];
		const end = [0, 0, 0, 0, "IEND", 5, 6, 7, 8];
		expect(withoutPlace(bytes(...head, ...text, ...end))).toEqual(
			bytes(...head, ...end),
		);
		const webp = (size: number, flags: number, ...more: (number | string)[]) =>
			bytes(
				"RIFF",
				size,
				0,
				0,
				0,
				"WEBP",
				"VP8X",
				2,
				0,
				0,
				0,
				flags,
				0,
				...more,
			);
		expect(withoutPlace(webp(24, 0x1c, "EXIF", 1, 0, 0, 0, "x", 0))).toEqual(
			webp(14, 0x10),
		);
	});

	it("stay as they are where it cannot read them", () => {
		for (const odd of [bytes(), bytes("GIF89a"), bytes(0xff, 0xd8, 0xff)])
			expect(withoutPlace(odd)).toEqual(odd);
	});
});

describe("GitHub", () => {
	const typed = {
		repo: "me/pictures",
		token: " t ",
		branch: "",
		folder: "/a//../b/",
		address: "",
	};
	const settings = github().tidy?.(typed) as Settings;

	it("takes a whole address, and says which field is wrong", async () => {
		expect(settings).toEqual({
			repo: "me/pictures",
			token: "t",
			branch: "main",
			folder: "a/b",
			address: "",
		});
		for (const repo of [
			"https://github.com/me/pictures.git",
			"git@github.com:me/pictures",
			"https://github.com/me/pictures/tree/main",
		])
			expect(github().tidy?.({ ...typed, repo }).repo).toBe("me/pictures");
		expect(
			await problem(() => github().tidy?.({ ...typed, repo: "pictures" })),
		).toEqual(["field", "repo"]);
		expect(
			await problem(() =>
				github().tidy?.({ ...typed, address: "https://x.example/" }),
			),
		).toEqual(["field", "address"]);
	});

	it("adds a file and returns its address", async () => {
		const asked = answers([201]);
		expect(await put(github(), settings)).toBe(
			"https://raw.githubusercontent.com/me/pictures/main/a/b/ab/cd.png",
		);
		expect(asked[0].url).toBe(
			"https://api.github.com/repos/me/pictures/contents/a/b/ab/cd.png",
		);
		expect(JSON.parse(asked[0].init.body as string)).toEqual({
			message: "Add ab/cd.png",
			branch: "main",
			content: "ZG90",
		});
	});

	it("has it already, waits its turn, and gives up in the end", async () => {
		answers([409], [422, { message: '"sha" wasn\'t supplied.' }]);
		const address = "https://{owner}.example/{name}/{path}?{other}";
		expect(await put(github(), { ...settings, address })).toBe(
			"https://me.example/pictures/a/b/ab/cd.png?{other}",
		);
		answers([409], [409], [409, { message: "is at" }]);
		expect(await problem(() => put(github(), settings))).toEqual([
			"other",
			"is at",
		]);
	});

	it("says what is wrong", async () => {
		const wrong = async (...answer: [number, unknown?]) => {
			answers(answer);
			return (await problem(() => github().check?.(settings, signal)))?.[0];
		};
		expect(
			await wrong(200, { private: false, permissions: { push: true } }),
		).toBe(undefined);
		expect(await wrong(200, { private: true })).toBe("private");
		expect(await wrong(200, { permissions: { push: false } })).toBe("access");
		expect(await wrong(401)).toBe("key");
		expect(await wrong(404)).toBe("missing");
		expect(await wrong(403, { message: "API rate limit exceeded" })).toBe(
			"busy",
		);
		vi.stubGlobal("fetch", async () => {
			throw new TypeError("Failed to fetch");
		});
		expect(await problem(() => put(github(), settings))).toEqual([
			"network",
			"",
		]);
	});
});

describe("S3", () => {
	/** From AWS's own description of Signature Version 4. */
	const aws = {
		accessKey: "AKIAIOSFODNN7EXAMPLE",
		secretKey: "wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY",
		region: "us-east-1",
		date: new Date("2013-05-24T00:00:00Z"),
	};
	it("signs as AWS does", async () => {
		const empty =
			"e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855";
		const get = await sign({
			...aws,
			method: "GET",
			url: "https://examplebucket.s3.amazonaws.com/test.txt",
			headers: { range: "bytes=0-9" },
			payload: empty,
		});
		expect(get.authorization).toMatch(
			/SignedHeaders=host;range;x-amz-content-sha256;x-amz-date,Signature=f0e8bdb87c964420e857bd35b5d6ed310bd44f0170aba48dd91039c6036bdb41$/,
		);
		const list = await sign({
			...aws,
			method: "GET",
			url: "https://examplebucket.s3.amazonaws.com/?max-keys=2&prefix=J",
			headers: {},
			payload: empty,
		});
		expect(list.authorization).toMatch(
			/Signature=34b48302e7b5fa45bde8084f4b7868a86f0a534bc59db6670ed5711ef69dc6f7$/,
		);
	});

	const settings = s3().tidy?.({
		bucket: " https://b.example.com/ ",
		region: "",
		accessKey: "a",
		secretKey: "s",
		folder: "img",
		address: "https://pics.example/",
	}) as Settings;
	it("sends a picture and returns its public address", async () => {
		const asked = answers([200], [200]);
		expect(await put(s3(), settings)).toBe(
			"https://pics.example/img/ab/cd.png",
		);
		expect(await put(s3(), { ...settings, address: "" })).toBe(
			"https://b.example.com/img/ab/cd.png",
		);
		expect(asked[0].url).toBe("https://b.example.com/img/ab/cd.png");
		expect(asked[0].init.headers).toMatchObject({
			"content-type": "image/png",
			authorization: expect.stringContaining("/auto/s3/"),
		});
	});

	it("says what is wrong, in the words of the service", async () => {
		const wrong = (status: number, code: string) => {
			answers([
				status,
				`<Error><Code>${code}</Code><Message>No</Message></Error>`,
			]);
			return problem(() => put(s3(), settings));
		};
		expect(await wrong(403, "SignatureDoesNotMatch")).toEqual([
			"key",
			"SignatureDoesNotMatch: No",
		]);
		expect(await wrong(403, "AccessDenied")).toEqual([
			"access",
			"AccessDenied: No",
		]);
		expect(await wrong(404, "NoSuchBucket")).toEqual([
			"missing",
			"NoSuchBucket: No",
		]);
		expect(await wrong(400, "AuthorizationHeaderMalformed")).toEqual([
			"field",
			"region",
		]);
		vi.stubGlobal("fetch", async () => {
			throw new TypeError("Failed to fetch");
		});
		expect(await problem(() => put(s3(), settings))).toEqual(["cors", ""]);
		expect(
			await problem(() => s3().tidy?.({ ...settings, bucket: "my-bucket" })),
		).toEqual(["field", "bucket"]);
	});
});
