import { describe, expect, it } from "vitest";
import "../blocks/schemas";
import { parseMarkdown, serializeHtml, serializeMarkdown } from "../markdown";
import { renderToHtml } from "../render-server";
import { EditorStore } from "../store/store";
import {
	formatBytes,
	nameFromUrl,
	safeFileHref,
	safeImageSrc,
	urlFromInput,
} from "./media";
import { createBlock } from "./schema";
import type { BlockProps } from "./types";

const png = "data:image/png;base64,iVBORw0KGgo=";
const bytes = "data:application/octet-stream;base64,aGk=";

function roundTrip(type: string, props: BlockProps) {
	const markdown = serializeMarkdown([createBlock(type, props)]);
	const blocks = parseMarkdown(markdown);
	expect(blocks, markdown).toHaveLength(1);
	expect(blocks[0].type, markdown).toBe(type);
	return { markdown: markdown.trimEnd(), props: blocks[0].props };
}

describe("addresses", () => {
	it("shows embedded images but no other data URL", () => {
		expect(safeImageSrc(png)).toBe(png);
		expect(safeImageSrc(" data:image/svg+xml,%3Csvg/%3E")).toBe(
			"data:image/svg+xml,%3Csvg/%3E",
		);
		for (const src of [
			"data:text/html,<b>",
			"data:text/html;image/png,x",
			"javascript:0",
		])
			expect(safeImageSrc(src), src).toBe("#");
	});

	it("allows embedded attachments only as opaque bytes", () => {
		expect(safeFileHref(bytes)).toBe(bytes);
		expect(safeFileHref("data:text/html,<b>")).toBe("#");
		expect(safeFileHref(png)).toBe("#");
	});

	it("reads what image hosts offer to copy", () => {
		const url = "https://img.example.com/a.png";
		for (const input of [
			` ${url} `,
			`![a](${url})`,
			`[![a](${url})`.slice(1),
			`<img src="${url}" alt="a">`,
			"img.example.com/a.png",
		])
			expect(urlFromInput(input), input).toBe(url);
		expect(urlFromInput("/local/a.png")).toBe("/local/a.png");
		expect(nameFromUrl("https://x.com/f/%E6%8A%A5%E5%91%8A.pdf?v=1")).toBe(
			"报告.pdf",
		);
		expect(nameFromUrl("https://x.com/")).toBe("");
	});

	it("formats sizes", () => {
		expect([0, 1023, 1536, 20_480, 5_242_880].map(formatBytes)).toEqual([
			"0 B",
			"1023 B",
			"1.5 KB",
			"20 KB",
			"5 MB",
		]);
		expect(formatBytes(undefined)).toBe("");
	});
});

describe("image Markdown", () => {
	it("keeps every prop", () => {
		const cases: BlockProps[] = [
			{ src: "a.png", alt: "x" },
			{ src: png, alt: "" },
			{ src: "", alt: "waiting" },
			{ src: "https://x.com/my pic (1).png", alt: "a ] b [ \\" },
			{ src: "a.png", alt: "x", caption: 'say "hi" \\ there' },
			{ src: "a.png", alt: "x", caption: "" },
			{ src: "", alt: "x", caption: "c" },
			{ src: "a.png", alt: 'a "b" <c> & &amp;', width: 50 },
			{ src: png, alt: "", width: 100, align: "left" },
			{ src: "a.png?x=1&y=2", alt: "", align: "right", caption: "说明" },
		];
		for (const props of cases)
			expect(roundTrip("image", props).props).toEqual(props);
	});

	it("uses plain syntax unless there is a size or alignment", () => {
		expect(roundTrip("image", { src: "a.png", alt: "x" }).markdown).toBe(
			"![x](a.png)",
		);
		expect(
			roundTrip("image", { src: "a.png", alt: "x", width: 40 }).markdown,
		).toBe('<img src="a.png" alt="x" width="40%">');
		expect(
			roundTrip("image", { src: "a.png", alt: "x", align: "right" }).markdown,
		).toBe('<p align="right"><img src="a.png" alt="x"></p>');
	});

	it("leaves HTML it cannot represent as text", () => {
		for (const line of [
			'<img src="a.png" class="hero">',
			'<img src="a.png" width="300">',
			'<img alt="no source">',
			'<p align="left"><img src="a.png">',
			'<a href="a.pdf">link</a>',
			'<a href="a.pdf" download="a.pdf" onclick="x()">a</a>',
		])
			expect(parseMarkdown(line)[0].type, line).toBe("paragraph");
	});

	it("does not turn typed text into a block", () => {
		const block = createBlock("paragraph", {}, [
			{ text: '<img src="a.png" width="50%">' },
		]);
		expect(parseMarkdown(serializeMarkdown([block]))[0].type).toBe("paragraph");
	});
});

describe("HTML output", () => {
	it("shows embedded images, their width, alignment and caption", () => {
		const block = createBlock("image", {
			src: png,
			alt: "alt",
			caption: "<cap>",
			width: 50,
			align: "right",
		});
		const html = serializeHtml([block]);
		expect(html).toBe(
			`<figure style="width: 50%; margin-left: auto; margin-right: 0"><img src="${png}" alt="alt" style="width: 100%"><figcaption>&lt;cap&gt;</figcaption></figure>`,
		);
		expect(renderToHtml({ blocks: [block] }).html).toBe(html);
	});

	it("ignores sizes and alignments that are not ours", () => {
		const html = serializeHtml([
			createBlock("image", {
				src: "a.png",
				alt: "",
				width: "50%;color:red",
				align: '"><b>',
			}),
		]);
		expect(html).toBe('<figure><img src="a.png" alt=""></figure>');
	});

	it("renders attachments as downloads, through the renderer too", () => {
		const block = createBlock("attachment", {
			src: bytes,
			name: 'a"b.txt',
			size: 2048,
		});
		expect(serializeHtml([block])).toBe(
			`<p class="attachment"><a href="${bytes}" download="a&quot;b.txt" data-ext="txt">a&quot;b.txt</a> <span>2 KB</span></p>`,
		);
		expect(renderToHtml({ blocks: [block] }).html).toContain(`href="${bytes}"`);
	});
});

describe("attachment Markdown", () => {
	it("keeps every prop", () => {
		for (const props of [
			{ src: "https://x.com/a.pdf", name: "报告 <1>.pdf", size: 1234 },
			{ src: "/a.zip", name: "a.zip" },
			{ src: "", name: "waiting.zip", size: 3 },
			{ src: bytes, name: "" },
		])
			expect(roundTrip("attachment", props).props).toEqual(props);
	});
});

describe("patchProps", () => {
	const setup = () => {
		const text = createBlock("paragraph", {}, [{ text: "a" }]);
		const image = createBlock("image", { src: "", alt: "x" });
		const store = new EditorStore([text]);
		store.insertAfter(text.id, [image]);
		return { store, text, image };
	};

	it("fills in a prop without an undo step, across history", () => {
		const { store, text, image } = setup();
		store.updateProps(image.id, { alt: "y" });
		store.patchProps(image.id, { src: "a.png" });
		const props = () => store.get(image.id)?.props;
		expect(props()).toEqual({ src: "a.png", alt: "y" });
		expect(store.getMarkdown()).toBe("a\n\n![y](a.png)\n");
		store.undo();
		expect(props()).toEqual({ src: "a.png", alt: "x" });
		store.undo();
		expect(store.state.blocks.map((b) => b.id)).toEqual([text.id]);
		store.redo();
		store.redo();
		expect(props()).toEqual({ src: "a.png", alt: "y" });
	});

	it("asks for each state, and leaves those alone that are another one", () => {
		const { store, image } = setup();
		store.patchProps(image.id, { src: "a.png" });
		store.updateProps(image.id, { src: "b.png" });
		const { revision } = store.state;
		const moved = (from: string, to: string) =>
			store.patchProps(image.id, ({ props }) =>
				props.src === from ? { src: to } : null,
			);
		moved("a.png", "https://a");
		expect(store.state.revision).toBe(revision);
		moved("b.png", "https://b");
		expect(store.get(image.id)?.props.src).toBe("https://b");
		store.undo();
		expect(store.get(image.id)?.props.src).toBe("https://a");
	});

	it("reaches a block that is only in the redo history", () => {
		const { store, image } = setup();
		store.undo();
		const { revision } = store.state;
		store.patchProps(image.id, { src: "a.png" });
		expect(store.state.revision).toBe(revision);
		store.redo();
		expect(store.get(image.id)?.props.src).toBe("a.png");
	});
});
