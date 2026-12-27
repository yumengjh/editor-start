import {
	type CustomItem,
	DEFAULT_HEADER,
	defineBlock,
	type FolioAPI,
	FolioEditor,
	type Skin,
	type Theme,
	type VirtualOptions,
	type VirtualSwitch,
} from "@folio/editor/react";
import "@folio/editor/style.css";
import { floatGlass } from "@yumg/float-glass";
import "@yumg/float-glass/style.css";
import { type MouseEvent, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { parseBenchParams } from "../../packages/folio/bench/params";
import "../../packages/agent/src/style.css";
import "../../packages/agent/src/chat.css";
import "../../packages/agent/src/markdown.css";
import "../../packages/agent/src/usage.css";
import "../../packages/board/src/style.css";
import "../../packages/emoji/style.css";
import "../../packages/todo/src/style.css";
import {
	type BoardBlockProps,
	boardBlock,
} from "../../packages/board/src/block";
import type { BenchParams } from "../../packages/folio/bench/types";
import { todoPlugin } from "../../packages/todo/src/index";
import { localizePath } from "../i18n/routing";
import { changeSkin, otherSkin, SKIN_ICON, useSkin } from "../lib/skin";
import { getResolvedTheme } from "../lib/theme";
import { demoAgent } from "./demoAgent";
import { demoStickers } from "./demoStickers";
import { useLocale } from "./LocaleProvider";
import { sampleMarkdown } from "./sample";

// "/" → board: a separate package, added the way any host adds a block.
defineBlock<BoardBlockProps>(boardBlock({ label: "blocks.board" }));

// Dates, stars and steps for to-dos: a plugin, for this editor only.
const TODO = todoPlugin();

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
	const [plugins] = useState(() =>
		bench ? [TODO] : [TODO, demoAgent(locale)],
	);
	const [{ virtualize, virtualSource, virtualPreview, readOnly }] =
		useState(readEditorParams);

	const header = useMemo(() => {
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
	}, [locale, t, look, skin]);

	return (
		// biome-ignore lint/a11y/noStaticElementInteractions: only keeps the focus where it is
		<div className="app-page" onMouseDown={keepCaret}>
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
				header={header}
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
		</div>
	);
}
