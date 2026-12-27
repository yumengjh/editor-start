const port = process.env.E2E_PORT ?? "4173";

/** A first visit, but with the editor's own header on the home page. */
export const WITH_HEADER = {
	cookies: [],
	origins: [
		{
			origin: `http://127.0.0.1:${port}`,
			localStorage: [{ name: "folio-header", value: "1" }],
		},
	],
};
