/**
 * Have the browser copy, and give it this instead of what is selected. Works
 * on plain http, and takes formats of our own; only while a press is handled.
 */
function copyByEvent(data: Record<string, string>, doc: Document): boolean {
	const view = doc.defaultView;
	if (!view) return false;
	let given = false;
	// WebKit only copies without a selection when it is told that it can.
	const allow = (e: Event) => {
		e.preventDefault();
		e.stopImmediatePropagation();
	};
	const onCopy = (e: ClipboardEvent) => {
		allow(e);
		if (!e.clipboardData) return;
		for (const [type, value] of Object.entries(data))
			e.clipboardData.setData(type, value);
		given = true;
	};
	// Of the window: before an editor puts in what is selected there.
	view.addEventListener("beforecopy", allow, true);
	view.addEventListener("copy", onCopy, true);
	try {
		return doc.execCommand("copy") && given;
	} finally {
		view.removeEventListener("beforecopy", allow, true);
		view.removeEventListener("copy", onCopy, true);
	}
}

/** Put plain text on the clipboard; false when the browser does not allow it. */
export async function copyText(
	text: string,
	doc: Document = document,
): Promise<boolean> {
	const { clipboard } = doc.defaultView?.navigator ?? {};
	// Pages on plain http have no clipboard API.
	if (!clipboard) return copyByEvent({ "text/plain": text }, doc);
	try {
		await clipboard.writeText(text);
		return true;
	} catch {
		return copyByEvent({ "text/plain": text }, doc);
	}
}

/** The same in several formats, by their MIME types. */
export async function copyData(
	data: Record<string, string>,
	doc: Document = document,
): Promise<boolean> {
	if (copyByEvent(data, doc)) return true;
	const view = doc.defaultView;
	try {
		if (!view) return false;
		const parts = ["text/plain", "text/html"]
			.filter((type) => data[type])
			.map((type) => [type, new Blob([data[type]], { type })]);
		await view.navigator.clipboard.write([
			new ClipboardItem(Object.fromEntries(parts)),
		]);
		return true;
	} catch {
		return copyText(data["text/plain"] ?? "", doc);
	}
}
