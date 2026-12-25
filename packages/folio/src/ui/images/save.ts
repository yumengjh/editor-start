import type { ImageOptions } from "../../model/media";

/** The bytes at an address. Fails for a site that does not let others read them. */
export async function fetchPicture(src: string): Promise<Blob> {
	const answer = await fetch(src);
	if (!answer.ok) throw new Error(`${answer.status} for the picture`);
	return answer.blob();
}

export const extensionOf = (type: string) =>
	type
		.replace(/^image\//, "")
		.replace(/\+.*$/, "")
		.replace("jpeg", "jpg") || "png";

/** Give an image to the host to save, or to the browser. */
export async function saveImage(
	src: string,
	name: string,
	saveFile: ImageOptions["saveFile"],
) {
	const file = name.trim() || "image";
	if (saveFile) {
		const blob = await fetchPicture(src).catch(() => null);
		if (blob) {
			const type = blob.type || "image/png";
			const safe = file.replace(/[\\/:*?"<>|]+/g, " ");
			return saveFile(
				new File([blob], `${safe}.${extensionOf(type)}`, { type }),
			);
		}
	}
	// Another site's image opens in a new tab instead when the browser insists.
	const a = document.createElement("a");
	a.href = src;
	a.download = file;
	a.target = "_blank";
	a.rel = "noreferrer noopener";
	a.click();
}
