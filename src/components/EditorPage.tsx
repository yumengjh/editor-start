import {
	type CustomItem,
	DEFAULT_HEADER,
	DEFAULT_TOOLBAR,
	defineBlock,
	type FolioAPI,
	FolioEditor,
	type ReviewRecord,
	type Skin,
	type Theme,
	type VirtualOptions,
	type VirtualSwitch,
} from "@folio/editor/react";
import "@folio/editor/style.css";
import { floatGlass } from "@yumg/float-glass";
import "@yumg/float-glass/style.css";
import earlyScript from "virtual:early";
import { type MouseEvent, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { parseBenchParams } from "../../packages/folio/bench/params";
import "../../packages/agent/src/style.css";
import "../../packages/agent/src/chat.css";
import "../../packages/agent/src/markdown.css";
import "../../packages/agent/src/usage.css";
import "../../packages/board/src/style.css";
import "../../packages/emoji/style.css";
import "../../packages/images/src/style.css";
import "../../packages/math/src/style.css";
import "../../packages/mermaid/src/style.css";
import "../../packages/outline/src/style.css";
import "../../packages/paper/src/style.css";
import "../../packages/place/src/style.css";
import "../../packages/timetable/src/style.css";
import "../../packages/todo/src/style.css";
import {
	type BoardBlockProps,
	boardBlock,
} from "../../packages/board/src/block";
import { pageInk } from "../../packages/board/src/page";
import { clipboardPlugin } from "../../packages/clipboard/src/index";
import type { BenchParams } from "../../packages/folio/bench/types";
import { documentsOf } from "../../packages/folio/src/storage/fromEditor";
import { createHttpSync } from "../../packages/folio/src/sync";
import { github } from "../../packages/images/src/github";
import { imageHosting } from "../../packages/images/src/index";
import { s3 } from "../../packages/images/src/s3";
import { loadingPlugin } from "../../packages/loading/src/index";
import { mathPlugin } from "../../packages/math/src/index";
import { mermaidPlugin } from "../../packages/mermaid/src/index";
import { outlinePlugin } from "../../packages/outline/src/index";
import { paperPlugin } from "../../packages/paper/src/index";
import { placePlugin } from "../../packages/place/src/index";
import { timetablePlugin } from "../../packages/timetable/src/index";
import { todoPlugin } from "../../packages/todo/src/index";
import { localizePath } from "../i18n/routing";
import { changeSkin, otherSkin, SKIN_ICON, useSkin } from "../lib/skin";
import { getResolvedTheme } from "../lib/theme";
import {
	demoAgent,
	keepOwn,
	keepShown,
	readOwn,
	readShown,
	type Shown,
} from "./demoAgent";
import { demoStickers } from "./demoStickers";
import { type Home, HomeContext, homeMenu } from "./home/HomeMenu";
import { createPretender } from "./home/pretender";
import { useLocale } from "./LocaleProvider";
import { sampleMarkdown } from "./sample";

// "/" → board: a separate package, added the way any host adds a block.
defineBlock<BoardBlockProps>(boardBlock({ label: "blocks.board" }));

// Dates, stars and steps for to-dos: a plugin, for this editor only.
const TIMETABLE = timetablePlugin();
// "/" → 图片存放: off until someone fills in a place of their own.
const IMAGES = imageHosting({
	providers: [github(), s3()],
	// To find pictures that nothing uses any more: this site has one document.
	documents: documentsOf,
});
const TODO = todoPlugin();
const CLIPBOARD = clipboardPlugin();
// "$x^2$" and "/" → 公式: drawn by KaTeX.
const MATH = mathPlugin();
const MERMAID = mermaidPlugin();
// 显示设置 → 页面背景: dots, a grid or lines behind the text.
const PAPER = paperPlugin();
const PLACE = placePlugin();
/** Not with a header: that page is the editor as it is by itself, with its own outline. */
const OUTLINE = outlinePlugin();
const PAGE_INK = pageInk();
// A caret that writes, until the editor is there; begun by the script below.
const LOADING = loadingPlugin();

/**
 * To try one document on several devices: `VITE_SYNC_URL` of a build is where a
 * server core is. The site that is online has none, and keeps it in the browser.
 */
const SYNC_URL: string | undefined = import.meta.env.VITE_SYNC_URL;
const SYNC = SYNC_URL
	? createHttpSync({ url: SYNC_URL, docId: "home", pullInterval: 3000 })
	: undefined;

const GLOBE = `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18"/></svg>`;

function readTheme(): Theme {
	if (typeof window === "undefined") return "auto";
	const stored = window.localStorage.getItem("theme");
	return stored === "light" || stored === "dark" || stored === "auto"
		? stored
		: "auto";
}

/** Keep the page (<html>) theme in step with the editor's, as the template does. */
function applyPageTheme(mode: Theme, persist: boolean) {
	const resolved = getResolvedTheme(
		mode,
		window.matchMedia("(prefers-color-scheme: dark)").matches,
	);
	const root = document.documentElement;
	root.classList.remove("light", "dark");
	root.classList.add(resolved);
	if (mode === "auto") root.removeAttribute("data-theme");
	else root.setAttribute("data-theme", mode);
	root.style.colorScheme = resolved;
	if (persist) window.localStorage.setItem("theme", mode);
}

/**
 * Benchmark mode, `?bench=<blocks>&seed=<n>` (see packages/folio/bench): the
 * page loads a generated document instead of the sample and never writes to
 * localStorage, so the visitor's saved document stays untouched.
 */
function readBenchParams(): BenchParams | null {
	if (typeof window === "undefined") return null;
	return parseBenchParams(window.location.search);
}

/** The benchmark runtime is a separate chunk: normal visits never download it. */
async function startBench(editor: FolioAPI, params: BenchParams) {
	performance.mark("folio-bench:ready");
	const { startBench } = await import("../../packages/folio/bench/page");
	startBench(editor, params);
}

/** A `?name=1` / `?name=0` switch in the URL: true, false, or unset. */
function switchParam(
	params: URLSearchParams,
	name: string,
): boolean | undefined {
	const value = params.get(name);
	return value === "1" ? true : value === "0" ? false : undefined;
}

function numberParam(
	params: URLSearchParams,
	name: string,
): number | undefined {
	const value = params.get(name)?.trim();
	if (!value) return undefined;
	const number = Number(value);
	return Number.isFinite(number) && number >= 0 ? number : undefined;
}

/**
 * Demo virtualization settings for browser tests. `virtualizeAfter`,
 * `sourceAfter`, and `previewAfter` set block thresholds. `preload=idle|hover|0`
 * and `preloadAfter` (blocks) apply to all three. `overscanBefore` and
 * `overscanAfter` (screens) apply to WYSIWYG and preview. The corresponding
 * `virtualize=1|0`, `virtualSource=1|0`, or `virtualPreview=1|0` takes precedence.
 */
function readEditorParams() {
	const params = new URLSearchParams(
		typeof window === "undefined" ? "" : window.location.search,
	);
	const timing = params.get("preload");
	const preload =
		timing === "idle" || timing === "hover"
			? timing
			: timing === "0"
				? false
				: undefined;
	const preloadAfter = numberParam(params, "preloadAfter");
	const before = numberParam(params, "overscanBefore");
	const after = numberParam(params, "overscanAfter");
	const overscan =
		before !== undefined || after !== undefined ? { before, after } : undefined;
	const virtualParam = (
		name: string,
		afterName: string,
		overscan?: VirtualOptions["overscan"],
	): VirtualSwitch | undefined => {
		const forced = switchParam(params, name);
		if (forced !== undefined) return forced;
		const after = numberParam(params, afterName);
		if (
			after === undefined &&
			preload === undefined &&
			preloadAfter === undefined &&
			overscan === undefined
		)
			return undefined;
		return { after, preload, preloadAfter, overscan };
	};
	return {
		virtualize: virtualParam("virtualize", "virtualizeAfter", overscan),
		virtualSource: virtualParam("virtualSource", "sourceAfter"),
		virtualPreview: virtualParam("virtualPreview", "previewAfter", overscan),
		readOnly: switchParam(params, "readOnly"),
	};
}

/**
 * Android's emoji on every device but Android's own: there it is what the
 * phone draws already. The display settings offer the device's emoji too.
 */
function readEmojiFont(): string | undefined {
	return typeof navigator !== "undefined" &&
		/Android/i.test(navigator.userAgent)
		? undefined
		: "Folio Emoji";
}

/**
 * `?header=1`, or `folio-header` in this browser: the editor's own bar above
 * the text instead of the page's two corners. Most browser tests are about what
 * is in that bar, and the benchmark measures the editor as it comes.
 */
function readHeader(): boolean {
	if (typeof window === "undefined") return false;
	const params = new URLSearchParams(window.location.search);
	try {
		return (
			switchParam(params, "header") ??
			(params.has("bench") || localStorage.getItem("folio-header") === "1")
		);
	} catch {
		return params.has("bench");
	}
}

/** How long something is said for. */
const TOAST_MS = 2600;

const LIQUID_GLASS = `${import.meta.env.BASE_URL}skins/liquid-glass/liquid-glass`;
const FLOAT_GLASS: Skin = floatGlass;

/** A press on the page's own header buttons leaves the caret, and a phone's keyboard, where they are. */
function keepCaret(e: MouseEvent<HTMLElement>) {
	if ((e.target as Element).closest(".fo-topbar .fo-custom-btn"))
		e.preventDefault();
}

/**
 * The demo app: the Folio editor used as a regular package, the same way any
 * other React project would embed it.
 */
export function EditorPage() {
	const locale = useLocale();
	const { t } = useTranslation();
	const look = useSkin();
	const skin = look === "float-glass" ? FLOAT_GLASS : undefined;
	const [theme, setTheme] = useState<Theme>(readTheme);
	const [bench] = useState(readBenchParams);
	const [emojiFont] = useState(readEmojiFont);
	const [stickers] = useState(() => demoStickers(t));
	// Marks and a conversation: a plugin as well. A benchmark is about the editor.
	const [agent] = useState(() => (bench ? null : demoAgent(locale)));
	const [full] = useState(readHeader);
	const [plugins] = useState(() => [
		TODO,
		// "/" → timetable: a plugin with a block of its own. It finds the assistant itself.
		TIMETABLE,
		IMAGES,
		CLIPBOARD,
		MATH,
		MERMAID,
		PAPER,
		PLACE,
		// The pen in the toolbar: draw over the text.
		PAGE_INK,
		LOADING,
		...(full ? [] : [OUTLINE]),
		...(agent ? [agent] : []),
		...(full ? [] : [homeMenu(agent)]),
	]);
	const [said, setSaid] = useState({ words: "", open: false });
	const hiding = useRef(0);
	const toast = (words: string) => {
		setSaid({ words, open: true });
		clearTimeout(hiding.current);
		hiding.current = window.setTimeout(
			() => setSaid({ words, open: false }),
			TOAST_MS,
		);
	};
	const [pretender] = useState(() =>
		createPretender({
			locale,
			by: t("app.home.by"),
			say: (what, values) => toast(t(`app.home.${what}`, values)),
		}),
	);
	const [cards, setCards] = useState(() => readShown("cards", "all"));
	const [own, setOwn] = useState(readOwn);
	const records = useRef<ReviewRecord[]>([]);
	const review = useMemo(
		() => ({
			cards,
			own,
			// Until the page is closed.
			records: {
				list: async () => records.current,
				add: async (more: ReviewRecord[]) => {
					records.current = [...records.current, ...more];
				},
				remove: async (ids: string[]) => {
					records.current = records.current.filter(
						({ id }) => !ids.includes(id),
					);
				},
			},
		}),
		[cards, own],
	);
	const [{ virtualize, virtualSource, virtualPreview, readOnly }] =
		useState(readEditorParams);

	const header = useMemo(() => {
		if (!full) return false;
		const language: CustomItem = {
			key: "language",
			title: t("app.switchLocale"),
			label: t("app.switchLocale"),
			icon: GLOBE,
			onClick: () =>
				window.location.assign(
					localizePath(window.location.pathname, locale === "zh" ? "en" : "zh"),
				),
		};
		const palette: CustomItem = {
			key: "skin",
			title: t(`app.skin.${look ?? "label"}`),
			icon: SKIN_ICON,
			onClick: () => look && changeSkin(otherSkin(look)),
		};
		// A look may arrange the header its own way; the page's buttons follow.
		const own = skin?.defaults?.header;
		return [...(Array.isArray(own) ? own : DEFAULT_HEADER), palette, language];
	}, [full, locale, t, look, skin]);
	// One row: undoing is in the tools where there is no bar for it.
	const toolbar = useMemo(() => {
		const own = skin?.defaults?.toolbar;
		const items = Array.isArray(own) ? own : DEFAULT_TOOLBAR;
		return full || items.includes("undo")
			? undefined
			: ["undo" as const, "redo" as const, "|" as const, ...items];
	}, [full, skin]);
	const home: Home = {
		agent,
		pretender,
		cards,
		setCards(next: Shown) {
			setCards(next);
			keepShown("cards", next);
		},
		own,
		setOwn(next: boolean) {
			setOwn(next);
			keepOwn(next);
		},
		emojiFont: bench ? undefined : emojiFont,
		toast,
	};

	return (
		// biome-ignore lint/a11y/noStaticElementInteractions: only keeps the focus where it is
		<div className="app-page" onMouseDown={keepCaret}>
			<HomeContext.Provider value={home}>
				{/* The default look's phone toolbar comes from outside the editor too:
			    see public/skins. */}
				{look === "default" ? (
					<>
						<link rel="stylesheet" href={`${LIQUID_GLASS}.css`} />
						<script type="module" async src={`${LIQUID_GLASS}.js`} />
					</>
				) : null}
				<FolioEditor
					className="app-editor"
					locale={locale}
					translate={(key) =>
						key === "blocks.board" ? t("app.board") : undefined
					}
					defaultValue={bench ? "" : sampleMarkdown(locale)}
					virtualize={virtualize}
					virtualSource={virtualSource}
					virtualPreview={virtualPreview}
					readOnly={readOnly}
					emojiFont={bench ? undefined : emojiFont}
					stickers={stickers}
					plugins={plugins}
					storageKey={bench ? undefined : "folio"}
					sync={bench ? undefined : SYNC}
					header={header}
					toolbar={toolbar}
					review={review}
					toolbarPlacement="top"
					skin={skin}
					theme={theme}
					onThemeChange={(next) => {
						setTheme(next);
						applyPageTheme(next, !bench);
					}}
					onChange={(_, editor) => {
						document.title = `${editor.getTitle()} · Folio`;
					}}
					onReady={(editor) => {
						document.title = `${editor.getTitle()} · Folio`;
						if (bench) void startBench(editor, bench);
					}}
					fallback={<output className="app-loading">{t("app.loading")}</output>}
				/>
				<script
					suppressHydrationWarning
					// biome-ignore lint/security/noDangerouslySetInnerHtml: our own, see vite.config.ts
					dangerouslySetInnerHTML={{ __html: earlyScript }}
				/>
			</HomeContext.Provider>
			<div className="ui-toast-place" aria-live="polite">
				<div className="ui-toast" data-open={said.open}>
					{said.words}
				</div>
			</div>
		</div>
	);
}
