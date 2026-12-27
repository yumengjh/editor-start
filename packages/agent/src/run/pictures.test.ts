import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { makePicture, smaller } from "./pictures";
import type { Connection } from "./types";

const connection: Connection = {
	id: "p",
	service: "openai",
	name: "Painter",
	format: "responses",
	url: "https://models.example.test/v1",
	key: "paint-key",
	model: "gpt-image-1",
	use: "pictures",
};
const PNG = "iVBORw0KGgo=";
const fetch = vi.fn<typeof globalThis.fetch>();

beforeEach(() => {
	fetch.mockReset();
	vi.stubGlobal("fetch", fetch);
});
afterEach(() => {
	vi.restoreAllMocks();
	vi.unstubAllGlobals();
});

const make = (
	more: Partial<Connection> = {},
	what: Partial<Parameters<typeof makePicture>[1]> = {},
	signal = new AbortController().signal,
) =>
	makePicture(
		{ ...connection, ...more },
		{ prompt: "A boat", shape: "wide", ...what },
		signal,
	);
const asked = () => {
	const [url, init] = fetch.mock.calls[0];
	return {
		url: String(url),
		headers: new Headers(init?.headers),
		body: init?.body,
	};
};
const bodyOf = () => JSON.parse(String(asked().body));

describe("makePicture", () => {
	it.each([
		["openai", { size: "1536x1024" }],
		["custom", { size: "1536x1024" }],
		["siliconflow", { image_size: "1536x1024" }],
		["xai", { aspect_ratio: "3:2", response_format: "b64_json" }],
		[
			"ark",
			{ size: "2496x1664", response_format: "b64_json", watermark: false },
		],
	])("asks %s in its own words", async (service, own) => {
		fetch.mockResolvedValue(Response.json({ data: [{ b64_json: PNG }] }));
		expect(await make({ service })).toEqual({ mime: "image/png", base64: PNG });
		expect(asked().url).toBe(
			"https://models.example.test/v1/images/generations",
		);
		expect(asked().headers.get("authorization")).toBe("Bearer paint-key");
		// A field that a service does not know can make it refuse all of it.
		expect(bodyOf()).toEqual({
			model: "gpt-image-1",
			prompt: "A boat",
			...own,
		});
	});

	it("asks for each shape in its size", async () => {
		const sizes: string[] = [];
		for (const shape of ["square", "wide", "tall"] as const) {
			fetch.mockReset();
			fetch.mockResolvedValue(Response.json({ data: [{ b64_json: PNG }] }));
			await make({}, { shape });
			sizes.push(bodyOf().size);
		}
		expect(sizes).toEqual(["1024x1024", "1536x1024", "1024x1536"]);
	});

	it("sends the picture that is to be changed as a file", async () => {
		fetch.mockResolvedValue(Response.json({ data: [{ b64_json: PNG }] }));
		await make({}, { from: { mime: "image/jpeg", base64: "AAEC/w==" } });
		const { url, headers, body } = asked();
		expect(url).toBe("https://models.example.test/v1/images/edits");
		// The browser says where the parts begin.
		expect(headers.has("content-type")).toBe(false);
		if (!(body instanceof FormData)) throw new Error("No form");
		expect(body.get("prompt")).toBe("A boat");
		expect(body.get("size")).toBe("1536x1024");
		const file = body.get("image") as File;
		expect([file.name, file.type]).toEqual(["picture.jpeg", "image/jpeg"]);
		expect([...new Uint8Array(await file.arrayBuffer())]).toEqual([
			0, 1, 2, 255,
		]);
	});

	it.each([
		["siliconflow", "generations", { image: "data:image/png;base64,AAEC" }],
		[
			"ark",
			"generations",
			{
				image: "data:image/png;base64,AAEC",
				size: "2496x1664",
				response_format: "b64_json",
				watermark: false,
			},
		],
		[
			"xai",
			"edits",
			{
				image: { url: "data:image/png;base64,AAEC", type: "image_url" },
				aspect_ratio: "3:2",
				response_format: "b64_json",
			},
		],
	])("sends %s the picture to change in its own way", async (service, path, own) => {
		fetch.mockResolvedValue(Response.json({ data: [{ b64_json: PNG }] }));
		await make({ service }, { from: { mime: "image/png", base64: "AAEC" } });
		expect(asked().url).toBe(`https://models.example.test/v1/images/${path}`);
		expect(bodyOf()).toEqual({
			model: "gpt-image-1",
			prompt: "A boat",
			...own,
		});
	});

	it("asks Gemini, and takes the first picture among its words", async () => {
		fetch.mockResolvedValue(
			Response.json({
				candidates: [
					{
						content: {
							parts: [
								{ text: "Here it is" },
								{ inlineData: { mimeType: "image/webp", data: "AAAA" } },
							],
						},
					},
				],
			}),
		);
		expect(
			await make(
				{
					service: "gemini",
					format: "gemini",
					url: "https://models.example.test",
					model: "models/gemini-3-image",
				},
				{ from: { mime: "image/png", base64: PNG } },
			),
		).toEqual({ mime: "image/webp", base64: "AAAA" });
		expect(asked().url).toBe(
			"https://models.example.test/v1beta/models/gemini-3-image:generateContent",
		);
		expect(asked().headers.get("x-goog-api-key")).toBe("paint-key");
		expect(bodyOf()).toMatchObject({
			contents: [
				{
					parts: [
						{ inlineData: { mimeType: "image/png", data: PNG } },
						{ text: "A boat" },
					],
				},
			],
			generationConfig: { imageConfig: { aspectRatio: "3:2" } },
		});
	});

	it("asks OpenRouter in a chat", async () => {
		fetch.mockResolvedValue(
			Response.json({
				choices: [
					{
						message: {
							images: [{ image_url: { url: `data:image/jpeg;base64,${PNG}` } }],
						},
					},
				],
			}),
		);
		expect(
			await make(
				{ service: "openrouter", format: "openai" },
				{ shape: "tall", from: { mime: "image/png", base64: "AAAA" } },
			),
		).toEqual({ mime: "image/jpeg", base64: PNG });
		expect(asked().url).toBe("https://models.example.test/v1/chat/completions");
		expect(bodyOf()).toMatchObject({
			modalities: ["image", "text"],
			image_config: { aspect_ratio: "2:3" },
			messages: [
				{
					content: [
						{ type: "text", text: "A boat" },
						{ image_url: { url: "data:image/png;base64,AAAA" } },
					],
				},
			],
		});
	});

	it.each([
		[{ data: [{ b64_json: "/9j/AAAA" }] }, "image/jpeg"],
		[{ data: [{ b64_json: "UklGRAAA" }] }, "image/webp"],
		[{ data: [{ b64_json: PNG }] }, "image/png"],
		[{ data: [{ b64_json: "AAAA" }], output_format: "webp" }, "image/webp"],
		[{ data: [{ url: "data:image/gif;base64,AAAA" }] }, "image/gif"],
	])("sees of which kind it is: %j", async (answer, mime) => {
		fetch.mockResolvedValue(Response.json(answer));
		expect(await make()).toMatchObject({ mime });
		expect(fetch).toHaveBeenCalledTimes(1);
	});

	it.each([
		["image/webp", "image/webp"],
		["application/octet-stream", "image/png"],
	])("fetches one that is only linked to, as %s, without the key", async (type, mime) => {
		fetch
			.mockResolvedValueOnce(
				Response.json({ images: [{ url: "https://files.example.test/1" }] }),
			)
			.mockResolvedValueOnce(
				new Response(new Uint8Array([0, 1, 2, 255]), {
					headers: { "content-type": type },
				}),
			);
		expect(await make({ service: "siliconflow" })).toEqual({
			mime,
			base64: "AAEC/w==",
		});
		const [url, init] = fetch.mock.calls[1];
		expect(url).toBe("https://files.example.test/1");
		expect(init?.headers).toBeUndefined();
		expect(init).toMatchObject({
			credentials: "omit",
			referrerPolicy: "no-referrer",
		});
	});

	it.each([
		[401, {}, "key"],
		[404, { error: { code: "model_not_found" } }, "model"],
		[429, { error: { message: "Rate limit reached" } }, "busy"],
		// Not everybody puts it into `error`.
		[403, { code: 30001, message: "账户余额不足" }, "money"],
		[500, "no JSON", "other"],
	])("says what is wrong: %i %j", async (status, answer, failure) => {
		fetch.mockResolvedValue(
			new Response(
				typeof answer === "string" ? answer : JSON.stringify(answer),
				{ status },
			),
		);
		await expect(make()).rejects.toMatchObject({ failure, by: "Painter" });
	});

	it("says so when there is no picture in the answer", async () => {
		for (const [format, service] of [
			["responses", "openai"],
			["gemini", "gemini"],
			["openai", "openrouter"],
		] as const)
			for (const answer of ["{}", '{"data":[]}', "[]", "null", "no JSON"]) {
				fetch.mockResolvedValue(new Response(answer));
				await expect(make({ format, service })).rejects.toMatchObject({
					failure: "model",
				});
			}
	});

	it("says so when the service or the picture cannot be reached", async () => {
		const gone = new TypeError("Failed to fetch");
		fetch.mockRejectedValueOnce(gone);
		await expect(make()).rejects.toMatchObject({ failure: "cors" });
		fetch
			.mockResolvedValueOnce(
				Response.json({ data: [{ url: "https://files.example.test/1" }] }),
			)
			.mockRejectedValueOnce(gone);
		await expect(make()).rejects.toMatchObject({ failure: "picture" });
	});

	it("links to one that can be seen and not read", async () => {
		const url = "https://files.example.test/1.png";
		let good = true;
		vi.stubGlobal(
			"Image",
			class {
				onload?: () => void;
				onerror?: () => void;
				set src(_: string) {
					queueMicrotask(() => (good ? this.onload : this.onerror)?.());
				}
			},
		);
		const answer = () =>
			fetch
				.mockResolvedValueOnce(Response.json({ data: [{ url }] }))
				.mockRejectedValueOnce(new TypeError("Failed to fetch"));
		answer();
		expect(await make({ service: "custom" })).toEqual({ url });
		good = false;
		answer();
		await expect(make({ service: "custom" })).rejects.toMatchObject({
			failure: "picture",
		});
	});
});

describe("a picture that takes too long", () => {
	/** Answers never, only that it was given up. */
	const never = (signal?: AbortSignal | null) =>
		new Promise<never>((_, reject) => {
			const over = () => reject(signal?.reason);
			if (signal?.aborted) over();
			else signal?.addEventListener("abort", over);
		});
	const linked = () =>
		Response.json({ data: [{ url: "https://files.example.test/1" }] });
	/** Where it can hang: before an answer, within it, and at the picture. */
	const hangs = [
		[
			"the answer",
			1,
			() => fetch.mockImplementation((_, init) => never(init?.signal)),
		],
		[
			"the rest of the answer",
			1,
			() =>
				fetch.mockImplementation(async (_, init) => {
					const response = Response.json({});
					response.json = () => never(init?.signal);
					return response;
				}),
		],
		[
			"the picture",
			2,
			() =>
				fetch
					.mockImplementationOnce(async () => linked())
					.mockImplementation((_, init) => never(init?.signal)),
		],
	] as const;

	it.each(hangs)("is given up while waiting for %s", async (_, calls, hang) => {
		const wait = new AbortController();
		const timeout = vi
			.spyOn(AbortSignal, "timeout")
			.mockReturnValue(wait.signal);
		hang();
		const made = make({ timeout: 30 });
		const failed = expect(made).rejects.toMatchObject({
			failure: "timeout",
			by: "Painter",
		});
		await vi.waitFor(() => expect(fetch).toHaveBeenCalledTimes(calls));
		wait.abort(new DOMException("Too late", "TimeoutError"));
		await failed;
		expect(timeout).toHaveBeenCalledWith(30_000);
	});

	it.each(
		hangs,
	)("can be stopped while waiting for %s", async (_, calls, hang) => {
		hang();
		const stop = new AbortController();
		const failed = expect(make({}, {}, stop.signal)).rejects.toMatchObject({
			name: "AbortError",
		});
		await vi.waitFor(() => expect(fetch).toHaveBeenCalledTimes(calls));
		stop.abort();
		await failed;
	});
});

it("leaves a small picture, and one that cannot be made smaller, as it is", async () => {
	const small = { mime: "image/png", base64: PNG };
	expect(await smaller(small)).toBe(small);
	const large = { mime: "image/png", base64: "A".repeat(1_000_000) };
	vi.stubGlobal("createImageBitmap", undefined);
	expect(await smaller(large)).toBe(large);
	vi.stubGlobal("createImageBitmap", async () => {
		throw new Error("Not a picture");
	});
	expect(await smaller(large)).toBe(large);
});
