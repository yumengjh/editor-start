/** For tests: the routes for large files (blobs/v1), in memory. */
export function fakeBlobs() {
	const files = new Map<string, Uint8Array>();
	const json = (body: unknown, status = 200) =>
		new Response(JSON.stringify(body), { status });
	const fake = {
		files,
		/** Files are kept at another address, as with S3. */
		elsewhere: false,
		/** In the server's list, but gone from there. */
		lost: [] as string[],
		async handle(request: Request): Promise<Response | null> {
			const { pathname, origin } = new URL(request.url);
			if (origin === "https://files.example") {
				if (request.headers.has("authorization"))
					return new Response("Only one way to say who asks", { status: 400 });
			} else if (!pathname.includes("/blobs/")) return null;
			const name = pathname.split("/").pop() ?? "";
			const url = (each: string) =>
				fake.elsewhere ? `https://files.example/${each}` : `blobs/${each}`;
			if (request.method === "PUT") {
				files.set(name, new Uint8Array(await request.arrayBuffer()));
				return new Response(null, { status: 204 });
			}
			if (request.method === "GET") {
				const file = fake.lost.includes(name) ? undefined : files.get(name);
				return file
					? new Response(new Uint8Array(file))
					: json({ error: { code: "not-found", message: "No file" } }, 404);
			}
			const { names } = (await request.json()) as { names: string[] };
			const link = (each: string) => ({ name: each, url: url(each) });
			// Only this one looks.
			if (name === "stored") for (const each of fake.lost) files.delete(each);
			const missing = names.filter((each) => !files.has(each));
			if (name === "check") return json({ missing: missing.map(link) });
			if (name === "stored") return json({ missing });
			const links = names.filter((each) => files.has(each)).map(link);
			return json({ links, missing });
		},
	};
	return fake;
}
