const necessary = [
	"authorization",
	"x-api-key",
	"x-goog-api-key",
	"anthropic-version",
	"anthropic-beta",
	"anthropic-dangerous-direct-browser-access",
	"content-type",
	"accept",
];

export type Failure =
	| "key"
	| "money"
	| "url"
	| "model"
	| "busy"
	| "cors"
	| "offline"
	| "stopped"
	| "timeout"
	/** A picture was made, and could not be fetched. */
	| "picture"
	/** It took as many steps as it may, and was not done. */
	| "long"
	/** One answer was longer than it may be. */
	| "cut"
	| "other";

export class FetchFailure extends Error {
	constructor(readonly kind: Failure) {
		super(kind);
		this.name = kind === "stopped" ? "AbortError" : "FetchFailure";
	}
}

/** The optional list can narrow the headers for a particular service. */
export function plainFetch(allowed?: string[]): typeof fetch {
	const wanted = allowed?.map((header) => header.toLowerCase());
	const names = new Set(
		necessary.filter((name) => !wanted || wanted.includes(name)),
	);
	return async (input, init) => {
		const request = input instanceof Request ? input : undefined;
		const signal = init?.signal === undefined ? request?.signal : init.signal;
		try {
			const source = new Headers(init?.headers ?? request?.headers);
			const headers = new Headers();
			for (const name of names) {
				const value = source.get(name);
				if (value !== null) headers.set(name, value);
			}
			return await globalThis.fetch(input, { ...init, headers });
		} catch (error) {
			// Browser and SDK errors can include the request or response text.
			throw new FetchFailure(signal?.aborted ? "stopped" : explain(error));
		}
	};
}

export function explain(
	error: unknown,
	response?: Pick<Response, "status">,
): Failure {
	if (error instanceof FetchFailure) return error.kind;
	// What wraps it says less: "Connection error."
	for (let inner = error, deep = 0; deep < 5; deep++) {
		inner = (inner as { cause?: unknown } | null | undefined)?.cause;
		if (inner instanceof FetchFailure) return inner.kind;
	}
	const { name, message, status, code } = (
		typeof error === "object" && error !== null ? error : {}
	) as { name?: unknown; message?: unknown; status?: unknown; code?: unknown };
	const detail = [code, message, typeof error === "string" ? error : ""]
		.filter((part): part is string => typeof part === "string")
		.join(" ")
		.toLowerCase();
	if (name === "AbortError" || code === "ABORT_ERR") return "stopped";
	const http = response?.status ?? status;
	if (http === 401) return "key";
	if (
		http === 402 ||
		/insufficient[_ ](?:funds|balance|quota)|billing|out of credits|exceeded_current_quota|余额不足|欠费/.test(
			detail,
		)
	)
		return "money";
	if (
		http === 403 ||
		/invalid[_ ](?:api[_ ]?)?key|authentication_error|unauthorized/.test(detail)
	)
		return "key";
	if (
		/model[_ ]not[_ ]found|unsupported[_ ]model|invalid[_ ]model|model.{0,60}(?:does not exist|not supported)|(?:tool|function)[_ ]calling.{0,40}(?:not supported|unsupported)|does not support (?:tools|tool calling|function calling)/.test(
			detail,
		)
	)
		return "model";
	if (
		http === 404 ||
		http === 405 ||
		/invalid url|failed to parse url|unsupported (?:url )?scheme|mixed content|url scheme|includes credentials/.test(
			detail,
		)
	)
		return "url";
	if (
		http === 429 ||
		http === 503 ||
		http === 529 ||
		/overloaded|rate[_ ]limit/.test(detail)
	)
		return "busy";
	if (
		/\boffline\b|not connected to the internet/.test(detail) ||
		(!http && typeof navigator !== "undefined" && navigator.onLine === false)
	)
		return "offline";
	if (
		/\bcors\b|failed to fetch|fetch failed|networkerror|load failed|network request failed/.test(
			detail,
		)
	)
		return "cors";
	return "other";
}
