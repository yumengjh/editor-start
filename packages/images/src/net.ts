import { HostingError } from "./types";

/** `fetch` does not tell how much of what is sent has left. */
function sendCounted(
	url: string,
	{ method = "GET", headers, body, signal }: RequestInit,
	onSent: (part: number) => void,
): Promise<Response> {
	return new Promise((done, fail) => {
		const request = new XMLHttpRequest();
		const stop = () => request.abort();
		const end = () => signal?.removeEventListener("abort", stop);
		request.open(method, url);
		new Headers(headers).forEach((value, key) => {
			request.setRequestHeader(key, value);
		});
		request.upload.onprogress = ({ loaded, total }) => {
			if (total) onSent(loaded / total);
		};
		request.onload = () => {
			end();
			const { status, responseText } = request;
			const isEmpty = [204, 205, 304].includes(status);
			done(new Response(isEmpty ? null : responseText, { status }));
		};
		request.onerror = () => {
			end();
			fail(new TypeError("Failed to send"));
		};
		request.onabort = () => {
			end();
			fail(new DOMException("Stopped", "AbortError"));
		};
		signal?.addEventListener("abort", stop);
		request.send(body as XMLHttpRequestBodyInit);
		if (signal?.aborted) stop();
	});
}

/** `blocked`: what it is when the page does not get through. */
export async function send(
	url: string,
	init: RequestInit,
	blocked: "network" | "cors" = "network",
	onSent?: (part: number) => void,
): Promise<Response> {
	try {
		return await (onSent && typeof XMLHttpRequest !== "undefined"
			? sendCounted(url, init, onSent)
			: fetch(url, init));
	} catch (error) {
		if (init.signal?.aborted) throw error;
		throw new HostingError(navigator.onLine === false ? "network" : blocked);
	}
}
