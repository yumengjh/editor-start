import {
	type CustomItem,
	DEFAULT_HEADER,
	FolioEditor,
	type Theme,
} from "@folio/editor/react";
import "@folio/editor/style.css";
import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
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
function applyPageTheme(mode: Theme) {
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
	window.localStorage.setItem("theme", mode);
}

/**
 * The demo app: the Folio editor used as a regular package, the same way any
 * other React project would embed it.
 */
export function EditorPage() {
	const locale = useLocale();
	const { t } = useTranslation();
	const [theme, setTheme] = useState<Theme>(readTheme);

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
			defaultValue={sampleMarkdown(locale)}
			storageKey="folio"
			header={header}
			theme={theme}
			onThemeChange={(next) => {
				setTheme(next);
				applyPageTheme(next);
			}}
			onChange={(_, editor) => {
				document.title = `${editor.getTitle()} · Folio`;
			}}
			onReady={(editor) => {
				document.title = `${editor.getTitle()} · Folio`;
			}}
			fallback={<output className="app-loading">{t("app.loading")}</output>}
		/>
	);
}
