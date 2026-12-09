/**
 * A dynamic import that can be retried after a network failure.
 *
 * Browsers remember a module that failed to download: importing the same URL
 * again fails at once, without a request, until the page reloads. Chrome and
 * Firefox name the module in the error, so a retry imports that URL with a
 * query added, which the browser fetches afresh. Where the error does not
 * name it, the retry calls the original import again.
 */
export function retryableImport<T>(load: () => Promise<T>): () => Promise<T> {
	let failedUrl: string | null = null;
	let attempt = 0;
	return () => {
		if (!failedUrl)
			return load().catch((error: unknown) => {
				failedUrl = moduleUrlOf(error);
				throw error;
			});
		attempt += 1;
		const separator = failedUrl.includes("?") ? "&" : "?";
		return import(
			/* @vite-ignore */ `${failedUrl}${separator}folio-retry=${attempt}`
		) as Promise<T>;
	};
}

function moduleUrlOf(error: unknown): string | null {
	const message = error instanceof Error ? error.message : String(error);
	return message.match(/(https?:\/\/\S+?\.m?js)\b/)?.[1] ?? null;
}
