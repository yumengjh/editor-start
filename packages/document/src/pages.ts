/**
 * The document on paper: what is seen here is what is printed, the same
 * elements. Its code is fetched when it is asked for.
 */
import { type DocEditor, iconButton, make } from "./editor";
import { icons } from "./icons";
import { type Box, BREAK, paginate } from "./layout";
import { readForPages } from "./project";
import type { Page } from "./setup";
import type { DocumentState } from "./state";
import { inlineStyle } from "./styles";

const PX = 96 / 25.4;

const sheet = ({ width, height, top, side }: Page) => `
:host { all: initial; }
* { box-sizing: border-box; }
.view {
	position: fixed; inset: 0; overflow: auto; overscroll-behavior: contain;
	background: var(--back); color: var(--ink);
	font: 15px/1.4 -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
	-webkit-text-size-adjust: 100%; text-size-adjust: 100%;
}
.pages {
	display: grid; justify-content: center; gap: 18px;
	padding: calc(76px + env(safe-area-inset-top)) 12px calc(32px + env(safe-area-inset-bottom));
}
.slot { width: calc(var(--w) * var(--scale)); height: calc(var(--h) * var(--scale)); cursor: pointer; }
.view, .rack { --w: ${width * PX}px; --h: ${height * PX}px; }
.rack { position: absolute; top: 0; left: -99999px; visibility: hidden; }
.page {
	position: relative; width: var(--w); height: var(--h); overflow: hidden;
	background: #fff; color: #1d1d1f; box-shadow: 0 1px 10px rgb(0 0 0 / 0.14);
	transform: scale(var(--scale, 1)); transform-origin: 0 0; color-scheme: light;
}
.rack .page { transform: none; }
.body { position: absolute; top: ${top * PX}px; left: ${side * PX}px; width: ${(width - 2 * side) * PX}px; display: flow-root; }
.header, .footer {
	position: absolute; left: ${side * PX}px; right: ${side * PX}px; text-align: center;
	font-size: 12px; line-height: 1.4; color: #444;
}
.header { top: ${(top * PX) / 2}px; overflow: hidden; padding-bottom: 5px; border-bottom: 1px solid #bbb; text-overflow: ellipsis; white-space: nowrap; }
.footer { bottom: ${(top * PX) / 2 - 6}px; }
.bar {
	position: fixed; z-index: 1; top: calc(12px + env(safe-area-inset-top)); left: 12px; right: 12px;
	display: flex; align-items: center; justify-content: space-between; pointer-events: none;
}
.bar > * {
	display: flex; align-items: center; min-height: 44px; border-radius: 99px;
	background: var(--glass); box-shadow: var(--shade); pointer-events: auto;
	-webkit-backdrop-filter: blur(18px); backdrop-filter: blur(18px);
}
.bar output { padding: 0 18px; font-variant-numeric: tabular-nums; }
button {
	display: flex; align-items: center; justify-content: center; min-width: 44px; height: 44px; margin: 0; padding: 0;
	border: 0; border-radius: 99px; background: none; color: inherit; font: inherit; cursor: pointer;
	-webkit-tap-highlight-color: transparent;
}
button:active { opacity: 0.5; }
button:focus-visible { outline: 2px solid var(--accent); outline-offset: -2px; }
.yd-icon { display: flex; }
@media print {
	.view { position: static; overflow: visible; background: none; }
	.bar, .rack { display: none; }
	.pages { display: block; padding: 0; }
	.slot { width: auto; height: calc(var(--h) - 1px); overflow: hidden; break-after: page; break-inside: avoid; }
	.slot:last-child { break-after: auto; }
	.page { transform: none; box-shadow: none; }
}
`;

/** What the exported file says about its text, and how it is on paper. */
const TEXT = `
.body { line-height: 1.75; font-size: 16px; overflow-wrap: break-word; }
.body p { margin: 0 0 6px; }
.body h1, .body h2, .body h3, .body h4, .body h5, .body h6 { margin: 14px 0 6px; line-height: 1.3; letter-spacing: 0; }
.body h1 { font-size: 31px; } .body h2 { font-size: 24px; } .body h3 { font-size: 20px; }
.body p:empty::before { content: "\\200b"; }
.body figure { margin: 10px 0 6px; }
.body img { max-height: var(--tall); border-radius: 0; object-fit: contain; }
.body table { width: 100%; margin: 4px 0 12px; line-height: 1.4; }
.body th, .body td { border-color: #333; overflow-wrap: anywhere; }
.body pre { white-space: pre-wrap; overflow-wrap: anywhere; overflow: visible; }
.body ul, .body ol { margin: 0 0 6px; }
.body hr { margin: 14px 0; border-top-color: #333; }
.body a { color: inherit; text-decoration: none; }
.body nav.toc > div { display: flex; align-items: baseline; gap: 6px; }
.body nav.toc > div::after { min-width: 1.5em; content: attr(data-number); text-align: right; }
.body nav.toc i { flex: 1; min-width: 2em; height: 0.9em; border-bottom: 1.5px dotted currentColor; }
.framed { border: 1px solid #333; }
.framed { padding-top: 5px; }
.framed > :not(h1) { margin-left: 8px; margin-right: 8px; }
.framed > table { width: calc(100% - 16px); }
.framed > h1 { margin: 6px 0; padding: 8px; border: solid #333; border-width: 1px 0; text-align: center; }
.framed > h1:first-child { margin-top: -5px !important; border-top: 0; }
`;

/**
 * Shown at once, filled page by page. `hidden`: only laid out, to know which
 * page everything is on. `ready` has that, by block, once it is all there.
 */
export function openPages(
	editor: DocEditor,
	state: DocumentState,
	page: Page,
	hidden = false,
) {
	const { t } = editor;
	const host = make("div", "yd-pages");
	const root = host.attachShadow({ mode: "open" });
	const view = make("div", "view");
	const count = make("output", "", t("doc.laying"));
	const rack = make("div", "rack");
	const list = make("div", "pages");
	const bar = make("div", "bar");
	const style = make("style", "");
	view.setAttribute("role", "dialog");
	view.setAttribute("aria-modal", "true");
	view.setAttribute("aria-label", t("doc.preview"));
	view.tabIndex = -1;

	// In the colors of the editor it was opened from.
	const look = editor.root ? getComputedStyle(editor.root) : undefined;
	for (const [name, from, or] of [
		["--back", "--fo-bg-1", "#ececf0"],
		["--ink", "--fo-text", "#1d1d1f"],
		["--accent", "--fo-primary", "#007aff"],
		["--glass", "--ui-glass", "rgb(255 255 255 / 0.86)"],
		["--shade", "--ui-shadow", "0 4px 18px rgb(0 0 0 / 0.12)"],
		["--fo-cjk", "--fo-cjk", "sans-serif"],
	])
		host.style.setProperty(name, look?.getPropertyValue(from).trim() || or);
	host.style.cssText += ";position:fixed;inset:0;z-index:2147483000";

	/** While it is open, it is all that is printed, also with the browser's own menu. */
	const paper = make("style", "");
	paper.textContent = `@media print{@page{size:${page.width}mm ${page.height}mm;margin:0}html,body{height:auto!important;min-height:0!important;margin:0!important;padding:0!important;overflow:visible!important;background:none!important}body>*:not(.yd-pages){display:none!important}.yd-pages{position:static!important}}`;

	const stop = new AbortController();
	const before = document.activeElement;
	const close = () => {
		stop.abort();
		host.remove();
		paper.remove();
		removeEventListener("keydown", onKey, true);
		if (
			!hidden &&
			before instanceof HTMLElement &&
			matchMedia("(hover: hover)").matches
		)
			before.focus({ preventScroll: true });
	};
	const onKey = (event: KeyboardEvent) => {
		if (event.key === "Escape") close();
		else if (!root.activeElement || event.key !== "Tab") return;
		event.stopPropagation();
	};
	const print = iconButton(icons.print, t("doc.print"), () => window.print());
	// Some apps show the page without a way to print.
	print.hidden = typeof window.print !== "function";
	print.disabled = true;
	bar.append(iconButton(icons.back, t("doc.back"), close), count, print);
	view.append(bar, list, rack);
	root.append(style, view);
	document.body.append(host);
	if (hidden) {
		host.inert = true;
		host.style.visibility = "hidden";
		host.style.pointerEvents = "none";
	} else {
		document.head.append(paper);
		addEventListener("keydown", onKey, true);
		view.focus({ preventScroll: true });
	}

	const fit = () => {
		const scale = Math.min(1, (view.clientWidth - 24) / (page.width * PX));
		view.style.setProperty("--scale", String(scale));
	};
	fit();
	const sizes = new ResizeObserver(fit);
	sizes.observe(view);

	const pages: { element: HTMLElement; number?: number }[] = [];
	const seen = () => {
		const middle = view.clientHeight / 2;
		const at = pages.findIndex(
			({ element }) => element.getBoundingClientRect().bottom > middle,
		);
		const n = (at < 0 ? pages.length : at + 1) || 1;
		count.textContent = t("doc.pageOf", { n, all: pages.length });
	};
	view.addEventListener("scroll", seen, { passive: true });

	list.onclick = (event) => {
		const target = event.target as HTMLElement;
		const body = target.closest(".page")?.querySelector(".body");
		let at: Element | null = target.closest("[data-block]");
		// What has no name itself is below something that has.
		if (!at && body)
			at =
				[...body.querySelectorAll("[data-block]")]
					.filter((el) => el.getBoundingClientRect().top <= event.clientY)
					.at(-1) ?? null;
		const id = at?.getAttribute("data-block");
		close();
		if (id) editor.scrollToBlock(id);
	};

	const lay = async (): Promise<Map<string, number | undefined>> => {
		const { css, nodes, title } = await readForPages(editor, state);
		if (stop.signal.aborted) return new Map();
		// A list is text like the paragraphs around it.
		const { styles } = state.settings();
		const lines = inlineStyle("body", {
			body: {
				size: styles?.body?.size,
				lineHeight: styles?.body?.lineHeight,
			},
		});
		style.textContent = `${sheet(page)}${css}${TEXT}.body :is(ul,ol){${lines}}`;
		const height = (page.height - 2 * page.top) * PX;
		view.style.setProperty("--tall", `${height - 60}px`);
		// Everything is there once before it is cut: its pictures and fonts are too.
		const first = make("div", "page");
		first.append(make("div", "body", ...nodes));
		rack.append(first);
		await Promise.race([
			Promise.all([
				...[...first.querySelectorAll("img")].map((img) =>
					img.decode().catch(() => {}),
				),
				document.fonts.ready,
			]),
			new Promise((done) => setTimeout(done, 8000)),
		]);
		if (stop.signal.aborted) return new Map();
		first.remove();

		const numbered = nodes.some((node) => node.getAttribute(BREAK) === "1");
		let number = numbered ? undefined : 0;
		let framed = page.frame && !numbered;
		let current: HTMLElement | undefined;
		await paginate(nodes, {
			signal: stop.signal,
			rest: () => new Promise((done) => setTimeout(done)),
			open(start): Box {
				if (start) {
					number = 0;
					framed = page.frame;
				}
				if (number !== undefined) number++;
				current = make("section", "page");
				current.dataset.page = String(number ?? "");
				const body = make("div", framed ? "body framed" : "body");
				current.append(body);
				rack.append(current);
				return { body, height: height - (framed ? 2 : 0) };
			},
			done() {
				if (!current) return;
				const own = current.dataset.page;
				if (page.header && own && title)
					current.prepend(make("div", "header", title));
				const slot = make("div", "slot", current);
				list.append(slot);
				pages.push({ element: slot, number: own ? Number(own) : undefined });
				if (pages.length === 1) seen();
			},
		});
		return stop.signal.aborted ? new Map() : finish();
	};

	/** What is only known at the end: how many there are, and what is where. */
	const finish = () => {
		const total = pages.reduce(
			(max, { number = 0 }) => Math.max(max, number),
			0,
		);
		const where = new Map<string, number | undefined>();
		for (const { element, number } of pages) {
			for (const el of element.querySelectorAll("[data-block]")) {
				const id = el.getAttribute("data-block") ?? "";
				if (!where.has(id)) where.set(id, number);
			}
			if (number === undefined || page.footer === "none") continue;
			const text =
				page.footer === "plain"
					? String(number)
					: t(page.footer === "word" ? "doc.pageNumber" : "doc.pageTotal", {
							n: number,
							all: total,
						});
			element.querySelector(".page")?.append(make("div", "footer", text));
		}
		for (const row of list.querySelectorAll<HTMLElement>("nav.toc > div")) {
			const number = where.get(row.dataset.to ?? "");
			row.dataset.number = number === undefined ? "" : String(number);
		}
		rack.remove();
		print.disabled = false;
		seen();
		host.dataset.ready = String(pages.length);
		return where;
	};

	const ready = lay();
	ready.catch((error) => {
		console.error("[document]", error);
		count.textContent = t("doc.failed");
	});
	stop.signal.addEventListener("abort", () => sizes.disconnect());
	return { close, ready };
}
