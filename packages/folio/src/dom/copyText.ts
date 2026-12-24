/** Put plain text on the clipboard; false when the browser does not allow it. */
export async function copyText(
	text: string,
	doc: Document = document,
): Promise<boolean> {
	const { clipboard } = doc.defaultView?.navigator ?? {};
	if (clipboard) {
		try {
			await clipboard.writeText(text);
			return true;
		} catch {
			return false;
		}
	}
	// Pages on plain http have no clipboard API.
	const onCopy = (e: ClipboardEvent) => {
		e.clipboardData?.setData("text/plain", text);
		e.preventDefault();
		e.stopImmediatePropagation();
	};
	doc.addEventListener("copy", onCopy, true);
	const done = doc.execCommand("copy");
	doc.removeEventListener("copy", onCopy, true);
	return done;
}
