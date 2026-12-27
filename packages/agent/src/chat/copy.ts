import { make } from "../editor";

export async function copyText(text: string): Promise<boolean> {
	try {
		await navigator.clipboard.writeText(text);
		return true;
	} catch {
		// Not on a page without https.
	}
	const back = document.activeElement;
	const field = make("textarea", "ya-hidden");
	field.value = text;
	document.body.append(field);
	field.select();
	const done = document.execCommand("copy");
	field.remove();
	if (back instanceof HTMLElement) back.focus({ preventScroll: true });
	return done;
}

/** With its look for a program that takes that, such as one for sheets. */
export async function copyBoth(text: string, html: string): Promise<boolean> {
	const as = (type: string, what: string) => new Blob([what], { type });
	try {
		await navigator.clipboard.write([
			new ClipboardItem({
				"text/plain": as("text/plain", text),
				"text/html": as("text/html", html),
			}),
		]);
		return true;
	} catch {
		return copyText(text);
	}
}
