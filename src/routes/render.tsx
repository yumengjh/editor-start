import { createFileRoute } from "@tanstack/react-router";
import { type CSSProperties, useEffect, useRef, useState } from "react";
import type { Block } from "../../packages/folio/src/model/types";
import type {
	RenderHandle,
	RenderSettings,
} from "../../packages/folio/src/render";
import { FolioView } from "../../packages/folio/src/render-react";
import type { VirtualSwitch } from "../../packages/folio/src/virtualConfig";
import { SkinSwitch } from "../components/SkinSwitch";
import "../../packages/folio/src/render.css";

/*
 * Demo and test page of the read-only renderer (@yumg/yueditor/render),
 * used by e2e/render.spec.ts. No editor code is loaded here.
 *
 *   ?mode=react|vanilla|vue   which entry renders (default react, server-rendered)
 *   ?ssr=1                    server-render vanilla sample and nocode documents
 *   ?doc=sample|nocode|images|bench
 *                             built-in Markdown, the same without code, one with
 *                             images, or the benchmark generator (client only)
 *   ?repeat=N                 the sample N times (a long document that is still server-rendered)
 *   ?blocks=N                 size of the generated document (doc=bench)
 *   ?scroller=self|window     what scrolls
 *   ?highlight=0              no code highlighting
 *   ?images=0                 images do not open large
 *   ?virtualize=on|off|auto
 *   ?skin=float-glass|default the site's look, which the button at the top right changes
 *
 * `window.__folioView` exposes the renderer's handle and timings.
 */

declare global {
	interface Window {
		__folioView?: {
			handle: RenderHandle | null;
			status: "loading" | "ready";
			blocks: number;
			/** Render call → first frame with content, ms. */
			firstScreenMs: number | null;
		};
	}
}

interface RenderSearch {
	mode: "react" | "vanilla" | "vue";
	doc: "sample" | "nocode" | "images" | "bench";
	ssr: boolean;
	repeat: number;
	blocks: number;
	scroller: "self" | "window";
	highlight: boolean;
	images: boolean;
	virtualize: VirtualSwitch;
	/** The site's look, for a link; read before React starts (lib/skin.ts). */
	skin?: string;
}

const pick = <T extends string>(
	value: unknown,
	allowed: readonly T[],
	fallback: T,
): T => (allowed.includes(value as T) ? (value as T) : fallback);
const number = (value: unknown, fallback: number) => {
	const parsed = Number(value);
	return Number.isFinite(parsed) && parsed > 0 ? Math.floor(parsed) : fallback;
};

export const Route = createFileRoute("/render")({
	validateSearch: (search: Record<string, unknown>): RenderSearch => ({
		mode: pick(search.mode, ["react", "vanilla", "vue"], "react"),
		doc: pick(search.doc, ["sample", "nocode", "images", "bench"], "sample"),
		ssr: search.ssr === 1 || search.ssr === "1" || search.ssr === true,
		repeat: number(search.repeat, 1),
		blocks: number(search.blocks, 1000),
		scroller: pick(search.scroller, ["self", "window"], "self"),
		// The validated search is written back to the URL and validated again:
		// accept what this returns as well as what a link says.
		highlight: !(
			search.highlight === 0 ||
			search.highlight === false ||
			search.highlight === "0" ||
			search.highlight === "false"
		),
		images: !(
			search.images === 0 ||
			search.images === false ||
			search.images === "0" ||
			search.images === "false"
		),
		virtualize:
			search.virtualize === "on" || search.virtualize === true
				? true
				: search.virtualize === "off" || search.virtualize === false
					? false
					: "auto",
		skin: typeof search.skin === "string" ? search.skin : undefined,
	}),
	loaderDeps: ({ search }) => ({
		ssr:
			search.mode === "vanilla" && search.ssr && search.doc !== "bench"
				? search
				: null,
	}),
	loader: async ({ deps: { ssr } }) => {
		if (!import.meta.env.SSR || !ssr) return;
		// Keep the HTML renderer and its highlighter out of the client import graph.
		const { renderToHtml } = await import(
			"../../packages/folio/src/render-server"
		);
		const markdown = markdownOf(ssr);
		return renderToHtml({ markdown }, { shell: true, ...settingsOf(ssr) }).html;
	},
	head: () => ({
		meta: [{ title: "Folio renderer" }],
		styles: [{ children: PAGE_CSS }],
	}),
	component: RenderPage,
});

const PAGE_CSS = `
.render-demo-header, .render-demo-footer { padding: 24px; background: #f4f4f5; }
.render-demo-footer { height: 600px; }
.render-demo-self { height: 100vh; }
.folio-view .fo-preview { max-width: 46rem; margin: 0 auto; padding: 0 24px; }
`;

function sampleMarkdown(code: boolean, repeat: number): string {
	const parts: string[] = ["# Renderer sample", ""];
	for (let i = 1; i <= repeat; i++) {
		parts.push(
			`## Section ${i}`,
			"",
			`Paragraph ${i} with a [link](https://example.com/${i}), **bold** and \`inline code\`.`,
			"",
			"- first item",
			"- second item",
			"  - nested item",
			"",
			"> A quote.",
			"",
		);
		if (code)
			parts.push(
				"```js",
				`function greet${i}(name) {`,
				'  return "hello " + name; // comment',
				"}",
				"```",
				"",
			);
		parts.push(
			"| a | b |",
			"| - | - |",
			`| ${i} | two |`,
			"",
			"### Details",
			"",
			"Closing paragraph of the section, long enough to wrap onto a second line in a narrow column of text.",
			"",
		);
	}
	return parts.join("\n");
}

/** Images far enough apart that not all are on the screen. */
function imagesMarkdown(repeat: number): string {
	const parts = ["# Images", ""];
	for (let i = 1; i <= repeat; i++) {
		parts.push(
			`![Cover ${i}](/og-default.png)`,
			"",
			...Array.from({ length: 12 }, (_, n) => `Paragraph ${i}.${n + 1}\n`),
			`<p align="right"><img src="/icon-512.png" alt="Icon ${i}" width="30%"></p>`,
			"",
		);
	}
	return parts.join("\n");
}

const markdownOf = ({ doc, repeat }: RenderSearch) =>
	doc === "images"
		? imagesMarkdown(repeat)
		: sampleMarkdown(doc !== "nocode", repeat);

function settingsOf(search: RenderSearch) {
	return {
		scroller: search.scroller,
		highlight: search.highlight,
		images: search.images,
		virtualize: search.virtualize,
		theme: "light",
	} satisfies RenderSettings;
}

/** Wait for content in the renderer and one frame; record the time since `start`. */
function recordFirstScreen(start: number) {
	const check = () => {
		const state = window.__folioView;
		if (!state) return;
		if (document.querySelector(".folio-view article > *"))
			requestAnimationFrame(() => {
				state.firstScreenMs = performance.now() - start;
				state.status = "ready";
			});
		else requestAnimationFrame(check);
	};
	requestAnimationFrame(check);
}

function RenderPage() {
	const search = Route.useSearch();
	const html = Route.useLoaderData();
	const content = (
		<div
			className={search.scroller === "self" ? "render-demo-self" : undefined}
		>
			{search.mode === "react" && search.doc !== "bench" ? (
				<ReactDemo search={search} />
			) : (
				<ClientDemo search={search} html={html} />
			)}
		</div>
	);
	if (search.scroller === "self")
		return (
			<>
				{content}
				<SkinSwitch />
			</>
		);
	return (
		<>
			<header className="render-demo-header">
				Page header above the document
			</header>
			{content}
			<footer className="render-demo-footer">Page footer</footer>
			<SkinSwitch />
		</>
	);
}

/** `<FolioView>` rendered on the server and hydrated. */
function ReactDemo({ search }: { search: RenderSearch }) {
	const ref = useRef<RenderHandle>(null);
	const [markdown] = useState(() => markdownOf(search));
	useEffect(() => {
		window.__folioView = {
			handle: ref.current,
			status: "loading",
			blocks: 0,
			firstScreenMs: null,
		};
		recordFirstScreen(performance.now());
	}, []);
	return <FolioView ref={ref} markdown={markdown} {...settingsOf(search)} />;
}

async function documentOf(
	search: RenderSearch,
): Promise<{ markdown: string } | { blocks: Block[] }> {
	if (search.doc !== "bench") return { markdown: markdownOf(search) };
	const { generateBlocks } = await import("../../packages/folio/bench/genDoc");
	return { blocks: generateBlocks({ blocks: search.blocks, seed: 1 }) };
}

/** The client-mounted demos. Vanilla can start from a server-rendered shell. */
function ClientDemo({ search, html }: { search: RenderSearch; html?: string }) {
	const host = useRef<HTMLDivElement>(null);
	// The renderer owns the host's children after the first mount.
	const [initialMarkup] = useState(() => (html ? { __html: html } : undefined));
	const [reactDoc, setReactDoc] = useState<{ blocks: Block[] } | null>(null);
	const [start, setStart] = useState(0);
	const ref = useRef<RenderHandle>(null);
	// biome-ignore lint/correctness/useExhaustiveDependencies: set up once per page load
	useEffect(() => {
		let cleanup = () => {};
		let cancelled = false;
		window.__folioView = {
			handle: null,
			status: "loading",
			blocks: 0,
			firstScreenMs: null,
		};
		void documentOf(search).then(async (doc) => {
			if (cancelled) return;
			const state = window.__folioView;
			if (!state) return;
			state.blocks = "blocks" in doc ? doc.blocks.length : -1;
			if (search.mode === "react") {
				if ("blocks" in doc) {
					setStart(performance.now());
					setReactDoc(doc);
				}
				return;
			}
			const element = host.current;
			if (!element) return;
			if (search.mode === "vue") {
				const [{ createApp, h }, { FolioView: VueView }] = await Promise.all([
					import("vue"),
					import("../../packages/folio/src/render-vue"),
				]);
				if (cancelled) return;
				const begin = performance.now();
				const app = createApp({
					render: () =>
						h(VueView, {
							...doc,
							...settingsOf(search),
							onReady: (handle: RenderHandle) => {
								state.handle = handle;
							},
						}),
				});
				app.mount(element);
				recordFirstScreen(begin);
				cleanup = () => app.unmount();
				return;
			}
			// Load the vanilla entry only when this demo uses it.
			const { renderDocument } = await import(
				"../../packages/folio/src/render"
			);
			if (cancelled) return;
			const begin = performance.now();
			const handle = renderDocument(element, { ...doc, ...settingsOf(search) });
			state.handle = handle;
			recordFirstScreen(begin);
			cleanup = () => handle.destroy();
		});
		return () => {
			cancelled = true;
			cleanup();
		};
	}, []);
	useEffect(() => {
		if (!reactDoc || !window.__folioView) return;
		window.__folioView.handle = ref.current;
		recordFirstScreen(start);
	}, [reactDoc, start]);
	const style: CSSProperties | undefined =
		search.scroller === "self" ? { height: "100%" } : undefined;
	if (search.mode === "react")
		return reactDoc ? (
			<FolioView ref={ref} blocks={reactDoc.blocks} {...settingsOf(search)} />
		) : null;
	return (
		<div
			ref={host}
			style={style}
			// biome-ignore lint/security/noDangerouslySetInnerHtml: produced by the Folio serializer
			dangerouslySetInnerHTML={initialMarkup}
		/>
	);
}
