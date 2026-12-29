/** Collects what the Word file needs from the page, then has it written. */
import { type Picture, toDocx } from "./docx";
import type { DocEditor } from "./editor";
import { HAN, oneLine, WORD } from "./office";
import { openPages } from "./pages";
import { titleOf } from "./project";
import { pageOf } from "./setup";
import type { DocumentState } from "./state";
import { textOf } from "./types";

/** Word draws PNG, JPEG and GIF everywhere; others are drawn here first. */
async function readPicture(src: string): Promise<Picture | undefined> {
	try {
		const blob = await (await fetch(src)).blob();
		const url = URL.createObjectURL(blob);
		try {
			const image = new Image();
			image.src = url;
			await image.decode();
			const width = image.naturalWidth || 600;
			const height = image.naturalHeight || 400;
			const type = blob.type.match(/^image\/(png|jpeg|gif)$/)?.[1];
			if (type)
				return {
					bytes: new Uint8Array(await blob.arrayBuffer()),
					type: type as Picture["type"],
					width,
					height,
				};
			const canvas = document.createElement("canvas");
			canvas.width = width;
			canvas.height = height;
			canvas.getContext("2d")?.drawImage(image, 0, 0, width, height);
			const drawn = await new Promise<Blob | null>((done) =>
				canvas.toBlob(done, "image/png"),
			);
			return drawn
				? {
						bytes: new Uint8Array(await drawn.arrayBuffer()),
						type: "png",
						width,
						height,
					}
				: undefined;
		} finally {
			URL.revokeObjectURL(url);
		}
	} catch {
		// Not to be had from here, such as from a site that does not allow it.
		return undefined;
	}
}

export async function makeWord(editor: DocEditor, state: DocumentState) {
	const { t } = editor;
	const settings = state.settings();
	const page = pageOf(settings.page);
	const blocks = editor.getBlocks();
	const sources = new Set(
		blocks.flatMap(({ type, props }) =>
			type === "image" && props.src ? [String(props.src)] : [],
		),
	);
	const laid = blocks.some(({ type }) => type === "toc")
		? openPages(editor, state, page, true)
		: undefined;
	try {
		const [where, pictures] = await Promise.all([
			laid?.ready.catch(() => undefined),
			Promise.all(
				[...sources].map(async (src) => [src, await readPicture(src)] as const),
			),
		]);
		const { bytes, skipped } = toDocx({
			blocks,
			indentAll: editor.getSettings?.().paragraphIndent === "all",
			settings,
			resolved: state.resolved,
			page,
			title: titleOf(editor, state),
			lost: t("doc.lost"),
			footer:
				page.footer === "none"
					? ""
					: page.footer === "plain"
						? "{{n}}"
						: t(page.footer === "word" ? "doc.pageNumber" : "doc.pageTotal", {
								n: "{{n}}",
								all: "{{all}}",
							}),
			pictures: new Map(
				pictures.flatMap(([src, found]) => (found ? [[src, found]] : [])),
			),
			pageOf: (block) => where?.get(block),
			chinese: t("doc.chinese") === "1",
			oneLine: oneLine(blocks.some((block) => HAN.test(textOf(block)))),
		});
		const name = titleOf(editor, state)
			.replace(/[\\/:*?"<>|\n]/g, " ")
			.trim()
			.slice(0, 80);
		return {
			file: new File([bytes], `${name || t("doc.document")}.docx`, {
				type: WORD,
			}),
			skipped,
		};
	} finally {
		laid?.close();
	}
}
