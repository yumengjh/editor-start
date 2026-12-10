import type { ErrorCode } from "./types.js";

const STATUS: Record<ErrorCode, number> = {
	"bad-request": 400,
	unauthenticated: 401,
	forbidden: 403,
	"not-found": 404,
	conflict: 409,
	"too-large": 413,
	unsupported: 415,
	internal: 500,
};

/** An error the core reports to clients as `{ error: { code, message } }`. */
export class ServerCoreError extends Error {
	readonly code: ErrorCode;
	readonly status: number;
	constructor(code: ErrorCode, message: string) {
		super(message);
		this.name = "ServerCoreError";
		this.code = code;
		this.status = STATUS[code];
	}
}

export function badRequest(message: string): never {
	throw new ServerCoreError("bad-request", message);
}
