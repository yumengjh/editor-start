import {
	type CustomItem,
	DEFAULT_HEADER,
	type FolioAPI,
	FolioEditor,
	type Theme,
} from "@folio/editor/react";
import "@folio/editor/style.css";
import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { parseBenchParams } from "../../packages/folio/bench/params";
import type { BenchParams } from "../../packages/folio/bench/types";
import { localizePath } from "../i18n/routing";
import { getResolvedTheme } from "../lib/theme";
import { useLocale } from "./LocaleProvider";
import { sampleMarkdown } from "./sample";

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
function switchParam(name: string): boolean | undefined {
	if (typeof window === "undefined") return undefined;
	const value = new URLSearchParams(window.location.search).get(name);
	return value === "1" ? true : value === "0" ? false : undefined;
}

/**
 * The demo app: the Folio editor used as a regular package, the same way any
 * other React project would embed it.
 */
export function EditorPage() {
	const locale = useLocale();
	const { t } = useTranslation();
	const [theme, setTheme] = useState<Theme>(readTheme);
	const [bench] = useState(readBenchParams);
	const [virtualize] = useState(() => switchParam("virtualize"));
	// `?virtualSource=1` forces the CodeMirror source editor (e2e), `0` the textarea;
	// `?virtualPreview=1|0` does the same for the sectioned preview.
	const [virtualSource] = useState(() => switchParam("virtualSource"));
	const [virtualPreview] = useState(() => switchParam("virtualPreview"));
	const [readOnly] = useState(() => switchParam("readOnly"));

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
		return [...DEFAULT_HEADER, language];
	}, [locale, t]);

	return (
		<FolioEditor
			className="app-editor"
			locale={locale}
			defaultValue={bench ? "" : sampleMarkdown(locale)}
			virtualize={virtualize}
			virtualSource={virtualSource}
			virtualPreview={virtualPreview}
			readOnly={readOnly}
			storageKey={bench ? undefined : "folio"}
			header={header}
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
	);
}
