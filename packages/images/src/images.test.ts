import { afterEach, describe, expect, it, vi } from "vitest";
import { nameOf, readDataUrl, toDataUrl, withoutPlace } from "./bytes";
import { github } from "./github";
import { Hosting, type Records } from "./hosting";
import { isDue, kindOf } from "./manager";
import { s3, sign } from "./s3";
import type { HostingError, ImageProvider, Settings } from "./types";
import {
	type Documents,
	marksIn,
	UnlistedDocuments,
	UnreadDocument,
	usageOf,
} from "./usage";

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

describe("GitHub, looking and cleaning up", () => {
	const settings = {
		repo: "Me/pictures",
		token: "t",
		branch: "main",
		folder: "a/b",
		address: "",
	};
	const manage = github().manage as NonNullable<ImageProvider["manage"]>;
	const nameOfNumber = (n: number) =>
		`${String(n % 100).padStart(2, "0")}/${String(n).padStart(32, "0")}.webp`;

	/** A repository that does what git does, as far as it is asked here. */
	function repository(names: string[]) {
		const files = new Map(names.map((name) => [`a/b/${name}`, `sha-${name}`]));
		files.set("README.md", "readme");
		files.set("a/b/mine.png", "mine");
		const trees = new Map<string, Map<string, string>>([["t0", files]]);
		const commits = new Map([["c0", "t0"]]);
		const state = { head: "c0", commits: 0, late: 0, requests: 0 };
		const under = (tree: string, folder: string, isDeep: boolean) => {
			const found = new Map<string, object>();
			for (const [path, sha] of trees.get(tree) ?? []) {
				if (!path.startsWith(folder)) continue;
				const [first, ...rest] = path.slice(folder.length).split("/");
				if (isDeep)
					found.set(path, {
						path: path.slice(folder.length),
						type: "blob",
						sha,
						size: 1000,
					});
				else
					found.set(first, {
						path: first,
						type: rest.length ? "tree" : "blob",
						sha: rest.length ? `${tree}|${folder}${first}/` : sha,
					});
			}
			return [...found.values()];
		};
		vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
			state.requests++;
			const path = url.split("/git/")[1];
			const body = init.body ? JSON.parse(init.body as string) : null;
			const say = (value: unknown, status = 200) =>
				new Response(JSON.stringify(value), { status });
			if (path === "ref/heads/main")
				return say({ object: { sha: state.head } });
			if (init.method === "GET" && path.startsWith("commits/"))
				return say({ tree: { sha: commits.get(path.slice(8)) } });
			if (init.method === "GET") {
				const [id, deep] = path.slice(6).split("?");
				const [first, folder = ""] = id.split("|");
				// By the name of the branch as well.
				const tree = first === "main" ? (commits.get(state.head) ?? "") : first;
				return say({ tree: under(tree, folder, Boolean(deep)) });
			}
			if (path === "trees") {
				const next = new Map(trees.get(body.base_tree));
				for (const { path, sha } of body.tree)
					if (sha !== null) next.set(path, sha);
					else if (!next.delete(path)) return say({ message: "none" }, 422);
				const sha = `t${trees.size}`;
				trees.set(sha, next);
				return say({ sha }, 201);
			}
			if (path === "commits") {
				const sha = `c${commits.size}`;
				commits.set(sha, body.tree);
				expect(body.parents).toEqual([state.head]);
				return say({ sha }, 201);
			}
			expect([init.method, path, body.force]).toEqual([
				"PATCH",
				"refs/heads/main",
				false,
			]);
			if (state.late-- > 0)
				return say({ message: "Update is not a fast forward" }, 422);
			state.head = body.sha;
			state.commits++;
			return say({});
		});
		const now = () => [
			...(trees.get(commits.get(state.head) ?? "") ?? new Map()).keys(),
		];
		return { state, now };
	}

	it("lists only what it can have made", async () => {
		repository([nameOfNumber(1)]);
		expect(await manage.list(settings, signal)).toEqual([
			{
				name: nameOfNumber(1),
				size: 1000,
				id: `sha-${nameOfNumber(1)}`,
				address: `https://raw.githubusercontent.com/Me/pictures/main/a/b/${nameOfNumber(1)}`,
			},
		]);
		expect(await manage.list({ ...settings, folder: "c" }, signal)).toEqual([]);
		expect(manage.place(settings)).toBe("me/pictures@main/a/b");
	});

	it("removes many in one commit, leaves the rest, and brings them back", async () => {
		const names = Array.from({ length: 1200 }, (_, n) => nameOfNumber(n));
		const { state, now } = repository(names);
		const all = await manage.list(settings, signal);
		const gone = all.slice(1);
		// Somebody else is a moment faster.
		state.late = 1;
		await manage.remove(gone, settings, signal);
		expect(state.commits).toBe(1);
		expect(now().sort()).toEqual(
			["README.md", `a/b/${names[0]}`, "a/b/mine.png"].sort(),
		);
		// Gone already: nothing to do.
		await manage.remove(gone, settings, signal);
		expect(state.commits).toBe(1);
		await manage.restore?.(gone, settings, signal);
		expect(state.commits).toBe(2);
		expect(await manage.list(settings, signal)).toHaveLength(1200);
	});

	it("finds one again without sending anything", async () => {
		const asked = answers([200], [404]);
		const { find } = github();
		expect(await find?.("3f/9a.webp", settings, signal)).toBe(
			"https://raw.githubusercontent.com/Me/pictures/main/a/b/3f/9a.webp",
		);
		expect(await find?.("3f/9b.webp", settings, signal)).toBeNull();
		expect(asked[0].init.method).toBe("HEAD");
		expect(asked[0].url).toMatch(/\/contents\/a\/b\/3f\/9a\.webp\?ref=main$/);
	});

	it("does not remove another picture that has taken the name", async () => {
		const { state } = repository([nameOfNumber(1)]);
		await manage.remove(
			[{ name: nameOfNumber(1), id: "other" }],
			settings,
			signal,
		);
		expect(state.commits).toBe(0);
	});
});

describe("a picture that is sent and removed at the same moment", () => {
	function storageOf(records: Record<string, Record<string, unknown>>) {
		const all = new Map(
			Object.entries(records).map(([name, of]) => [
				name,
				new Map(Object.entries(of)),
			]),
		);
		return {
			all,
			storage: {
				collection<T>(name: string): Records<T> {
					const kept = all.get(name) ?? new Map<string, unknown>();
					all.set(name, kept);
					return {
						all: async () =>
							[...kept].map(([key, value]) => ({ key, value: value as T })),
						put: async (...entries) => {
							for (const { key, value } of entries) kept.set(key, value);
						},
						remove: async (...keys) => {
							for (const key of keys) kept.delete(key);
						},
						subscribe: () => () => {},
					};
				},
			},
		};
	}

	it("stays, and one that cannot be seen yet is noted all the same", async () => {
		let seen = true;
		vi.stubGlobal(
			"Image",
			class {
				onload = () => {};
				onerror = () => {};
				set src(_: string) {
					queueMicrotask(() => (seen ? this.onload() : this.onerror()));
				}
			},
		);
		const there = new Set<string>();
		const removed: string[] = [];
		const provider: ImageProvider = {
			id: "mine",
			name: "Mine",
			fields: [],
			put: async ({ name }) => {
				there.add(name);
				return `https://x.example/${name}`;
			},
			manage: {
				place: () => "here",
				list: async () =>
					[...there].map((name) => ({ name, size: 1, id: name, address: "" })),
				remove: async (pictures) =>
					void removed.push(...pictures.map(({ name }) => name)),
			},
		};
		const { all, storage } = storageOf({ "images/settings": { use: "mine" } });
		const hosting = new Hosting(storage, [provider]);
		const dot = toDataUrl("image/png", bytes("dot"));
		await hosting.send(dot, signal);
		const [name] = there;
		const sent = all.get("images/sent") as Map<string, unknown>;
		sent.set(`here/${name}`, 1);
		const listed = await hosting.list(signal);
		expect(listed[0].sentAt).toBe(1);
		// Pasted once more, on another day.
		sent.set(`here/${name}`, 2);
		await hosting.remove(listed, async () => listed);
		expect(removed).toEqual([]);
		const now = await hosting.list(signal);
		// Which are used could not be found out: as if nothing had been asked for.
		const cleaned = all.get("images/cleaned") as Map<string, unknown>;
		await expect(
			hosting.remove(now, () => Promise.reject(new Error("offline"))),
		).rejects.toThrow("offline");
		expect(cleaned.size).toBe(0);
		await hosting.remove(now, async () => now);
		expect(removed).toEqual([name]);
		expect(sent.size).toBe(0);

		seen = false;
		const stopping = new AbortController();
		const other = hosting.send(
			toDataUrl("image/png", bytes("other")),
			stopping.signal,
		);
		await vi.waitFor(() => expect(sent.size).toBe(1));
		stopping.abort();
		await expect(other).rejects.toThrow();
	});
});

describe("which pictures are used", () => {
	const mark = (sign: string) => sign.repeat(32);
	const address = (sign: string) =>
		`https://x.example/${sign}${sign}/${mark(sign)}.webp`;
	const picture = (sign: string, daysAgo?: number) => ({
		name: `${sign}${sign}/${mark(sign)}.webp`,
		size: 1,
		id: sign,
		address: address(sign),
		sentAt:
			daysAgo === undefined ? undefined : Date.now() - daysAgo * 24 * 3600_000,
	});
	const versions = (...blocks: unknown[]) => {
		const all = new Map(blocks.map((block, i) => [`h${i}`, block]));
		let closed = 0;
		return {
			store: {
				transaction: async (
					_stores: readonly string[],
					_mode: string,
					run: (tx: unknown) => Promise<unknown>,
				) =>
					run({
						keys: async () => [...all.keys()],
						get: async (_store: string, key: string) => all.get(key),
					}),
			},
			close: () => void closed++,
			closed: () => closed,
		};
	};

	it("is found by the name, whoever serves it and wherever it stands", () => {
		const text = `[a](${address("a")}?v=1) and https://cdn.example/x@main%2F${mark("b").toUpperCase()}.png`;
		expect(
			[
				...marksIn([
					{ props: { deep: [text] }, [address("c")]: 1 },
					`data:image/png;base64,${mark("d")}.png`,
					null,
					7,
				]),
			].sort(),
		).toEqual([mark("a"), mark("b"), mark("c")]);
	});

	it("looks into documents, versions, records and what undo has", async () => {
		const kept = versions({ props: { src: address("b") } });
		const documents: Documents = {
			list: async () => [
				{ id: "1", title: "One" },
				{ id: "2", title: "Two" },
			],
			read: async () => [{ props: { src: address("a") } }],
			versions: async () => kept,
		};
		const usage = await usageOf(documents, [address("c")], [mark("d")]);
		expect(usage.documents.get(mark("a"))).toEqual(["One", "Two"]);
		expect([...usage.others].sort()).toEqual(["b", "c", "d"].map(mark));
		expect(kept.closed()).toBe(2);
		for (const sign of ["a", "b", "c", "d"])
			expect(kindOf(picture(sign, 99), usage)).toBe("used");
		// Only what was sent from here, and not a moment ago.
		expect(kindOf(picture("e", 99), usage)).toBe("unused");
		expect(isDue(picture("e", 8), usage)).toBe(true);
		expect(isDue(picture("e", 6), usage)).toBe(false);
		expect(kindOf(picture("e"), usage)).toBe("unsure");
		expect(isDue(picture("e"), usage)).toBe(false);
	});

	it("says nothing where a document cannot be read", async () => {
		const list = async () => [{ id: "1", title: "One" }];
		for (const read of [
			async () => null,
			async () => {
				throw new Error("broken");
			},
		])
			await expect(usageOf({ list, read }, [], [])).rejects.toBeInstanceOf(
				UnreadDocument,
			);
		await expect(
			usageOf(
				{
					list,
					read: async () => [],
					versions: async () => {
						throw new Error("broken");
					},
				},
				[],
				[],
			),
		).rejects.toMatchObject({ title: "One" });
		// Not even which there are, and the app says why.
		const unlisted = usageOf(
			{
				list: () => Promise.reject(new Error("offline")),
				read: async () => [],
			},
			[],
			[],
		);
		await expect(unlisted).rejects.toBeInstanceOf(UnlistedDocuments);
		await expect(unlisted).rejects.toThrow("offline");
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
