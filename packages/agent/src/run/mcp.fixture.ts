/** A server of outside tools, as far as one that asks it over HTTP sees it. */
type Fields = Record<string, unknown>;
interface Heard {
	/** GET, POST, … */
	http: string;
	headers: Headers;
	init?: RequestInit;
	/** Of the message, such as "tools/call". */
	method?: string;
	params?: Fields;
}

export const wordsOnly = (text: string) => ({
	content: [{ type: "text", text }],
});

// No two servers know the sessions of each other.
let sessions = 0;

export function fakeServer({
	tools = [],
	info = { name: "example", version: "1" },
	call = () => wordsOnly("Done"),
	streams = false,
}: {
	tools?: Fields[];
	info?: Fields;
	call?(name: string, args: Fields): unknown;
	/** It answers with events, not with one piece of JSON. */
	streams?: boolean;
} = {}) {
	const heard: Heard[] = [];
	let session = "";
	const server = {
		heard,
		/** Answers everything with this status, while it is set. */
		refuses: undefined as number | undefined,
		/** As after it was started anew. */
		forget() {
			session = "";
		},
		of: (method: string) => heard.filter((each) => each.method === method),
		async fetch(
			_input: string | URL | Request,
			init?: RequestInit,
		): Promise<Response> {
			const http = init?.method ?? "GET";
			const headers = new Headers(init?.headers);
			const message = http === "POST" ? JSON.parse(String(init?.body)) : {};
			const { id, method, params } = message;
			heard.push({ http, headers, init, method, params });
			if (server.refuses) return Response.json({}, { status: server.refuses });
			if (http !== "POST")
				return new Response(null, { status: http === "DELETE" ? 200 : 405 });
			const say = (answer: Fields, more: Record<string, string> = {}) => {
				const text = JSON.stringify({ jsonrpc: "2.0", id, ...answer });
				return new Response(
					streams ? `event: message\ndata: ${text}\n\n` : text,
					{
						headers: {
							"content-type": streams
								? "text/event-stream"
								: "application/json",
							...more,
						},
					},
				);
			};
			if (method === "initialize") {
				session = `session-${++sessions}`;
				return say(
					{
						result: {
							protocolVersion: params.protocolVersion,
							capabilities: { tools: {} },
							serverInfo: info,
						},
					},
					{ "mcp-session-id": session },
				);
			}
			if (!session || headers.get("mcp-session-id") !== session)
				return Response.json({}, { status: 404 });
			if (id === undefined) return new Response(null, { status: 202 });
			if (method === "tools/list") return say({ result: { tools } });
			if (method === "tools/call")
				return say({ result: call(params.name, params.arguments) });
			return say({ error: { code: -32601, message: "Method not found" } });
		},
	};
	return server;
}
