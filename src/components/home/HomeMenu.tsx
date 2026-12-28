import {
	definePlugin,
	type FolioAPI,
	Icons,
	ModeSwitch,
	OutlineList,
	type PanelContext,
	SettingsPanel,
	useEditor,
	useT,
} from "@folio/editor/react";
import { iconSvg } from "@yumg/float-glass";
import {
	createContext,
	lazy,
	type ReactNode,
	Suspense,
	useContext,
	useState,
} from "react";
import { useTranslation } from "react-i18next";
import {
	type AgentPlugin,
	icons as agentIcons,
} from "../../../packages/agent/src/index";
import { localizePath } from "../../i18n/routing";
import { changeSkin, otherSkin, SKIN_ICON, useSkin } from "../../lib/skin";
import { keepShown, type Shown } from "../demoAgent";
import { useLocale } from "../LocaleProvider";
import { sampleMarkdown } from "../sample";
import type { Pretender } from "./pretender";
import "./home.css";

/** What the page keeps for its menu. */
export interface Home {
	/** Null in a benchmark. */
	agent: AgentPlugin | null;
	pretender: Pretender;
	/** Every reason beside the text, or only the current one. */
	cards: Shown;
	setCards(cards: Shown): void;
	/** What the visitor writes is marked too, while changes are shown. */
	own: boolean;
	setOwn(own: boolean): void;
	emojiFont?: string;
	toast(words: string): void;
}
export const HomeContext = createContext<Home | null>(null);

const ExportPage = lazy(() =>
	import("./DataPage").then((all) => ({ default: all.ExportPage })),
);
const ImportPage = lazy(() =>
	import("./DataPage").then((all) => ({ default: all.ImportPage })),
);

/** Beside the text there is only room for notes and lines on a wide screen. */
const ROOM_BESIDE = 1000;
/** From here on the editor has the outline beside the text. */
const ROOM_FOR_OUTLINE = 1180;

const buttonOf = (event: MouseEvent) =>
	(event.target as Element | null)?.closest("button") ?? undefined;
const hasRoom = (editor: FolioAPI) =>
	(editor.root ?? document.documentElement).clientWidth > ROOM_FOR_OUTLINE &&
	editor.getMode() !== "split";
/** The tools are at the keyboard: there is no bar of them to put away. */
const isPhone = () =>
	window.matchMedia("(pointer: coarse) and (max-width: 720px)").matches;

/**
 * The home page's own buttons in the corners: the outline, and a menu with all
 * that would otherwise fill a bar above the text. On a phone also "Mark": the
 * tools have it, but those are only there while one writes.
 */
export const homeMenu = (agent: AgentPlugin | null) =>
	definePlugin({
		name: "home",
		messages: {
			zh: { home: { more: "更多" } },
			en: { home: { more: "More" } },
		},
		buttons: [
			{
				key: "homeOutline",
				title: "outline.title",
				icon: <Icons.Outline size={17} />,
				active: (editor) => editor.getSettings().outline && hasRoom(editor),
				onClick(editor, event) {
					if (hasRoom(editor))
						editor.setSettings({ outline: !editor.getSettings().outline });
					else editor.openPanel("homeOutline", { anchor: buttonOf(event) });
				},
				in: { corner: "start" },
			},
			...(agent
				? [
						{
							key: "homeMark",
							title: "agent.mark",
							icon: agentIcons.mark,
							visible: (editor: FolioAPI) => isPhone() && !editor.isReadOnly(),
							active: agent.isPicking,
							onClick: agent.mark,
							in: { corner: "start" as const },
						},
					]
				: []),
			{
				key: "homeMore",
				title: "home.more",
				icon: iconSvg("more", 17),
				panel: "homeMore",
				in: { corner: true },
			},
		],
		/** What the buttons show depends on the window as well. */
		setup(editor) {
			const now = () => `${hasRoom(editor)} ${isPhone()}`;
			let last = now();
			const look = () => {
				if (last === now()) return;
				last = now();
				editor.refresh();
			};
			window.addEventListener("resize", look);
			return () => window.removeEventListener("resize", look);
		},
		panels: {
			homeOutline: {
				title: "outline.title",
				floats: true,
				component: Headings,
			},
			homeMore: { title: "home.more", floats: true, component: Menu },
		},
	});

function Headings({ close }: PanelContext) {
	return (
		<div className="home-menu">
			<OutlineList onGo={close} />
		</div>
	);
}

/** Drawn by the look's own icons, without a component for each. */
const Drawn = ({ svg }: { svg: string }) => (
	// biome-ignore lint/security/noDangerouslySetInnerHtml: the page's own icons
	<span className="home-icon" dangerouslySetInnerHTML={{ __html: svg }} />
);
const icon = (name: Parameters<typeof iconSvg>[0]) => (
	<Drawn svg={iconSvg(name, 17)} />
);

function Row({
	icon,
	label,
	value,
	page,
	disabled,
	onClick,
}: {
	icon?: ReactNode;
	label: string;
	/** What it is now. */
	value?: string;
	/** Goes on to another page of the menu. */
	page?: boolean;
	disabled?: boolean;
	onClick(): void;
}) {
	return (
		<button
			type="button"
			className="fo-menu-item"
			disabled={disabled}
			onClick={onClick}
		>
			<span className="fo-menu-icon">{icon}</span>
			<span className="fo-menu-label">{label}</span>
			{value ? <span className="fo-menu-hint">{value}</span> : null}
			{page ? <Icons.ChevronRight size={14} className="home-next" /> : null}
		</button>
	);
}
const Line = () => <div className="fo-menu-sep" />;

type Page = "all" | "file" | "export" | "import" | "try" | "looks" | "display";
const BACK_TO: Partial<Record<Page, Page>> = {
	looks: "try",
	export: "file",
	import: "file",
};

function Menu({ editor, close }: PanelContext) {
	const home = useContext(HomeContext);
	const locale = useLocale();
	const look = useSkin();
	const { t } = useTranslation();
	const of = useT();
	const [page, setPage] = useState<Page>("all");
	const [theme, setTheme] = useState(editor.getTheme);
	const [lines, setLines] = useState(() => home?.agent?.getLines());
	const canUndo = useEditor((s) => s.canUndo);
	const canRedo = useEditor((s) => s.canRedo);
	const readOnly = editor.isReadOnly();
	if (!home) return null;
	const { pretender, cards, setCards, own, setOwn, toast } = home;
	const run = (action: () => void) => () => {
		close();
		action();
	};
	const copy = (format: "rich" | "markdown") =>
		run(
			() =>
				void editor
					.copy({ format })
					.then((done) =>
						toast(t(`app.home.${done ? "copied" : "copyFailed"}`)),
					),
		);
	const wide = window.innerWidth >= ROOM_BESIDE;
	const review = editor.review.getState();

	const body = () => {
		switch (page) {
			case "file":
				return (
					<>
						{readOnly ? null : (
							<>
								<Row
									icon={<Icons.FilePlus size={17} />}
									label={of("file.new")}
									onClick={run(() => void editor.newDocument())}
								/>
								<Row
									icon={icon("import")}
									label={of("file.import")}
									onClick={run(editor.openImport)}
								/>
								<Line />
							</>
						)}
						<Row
							icon={<Icons.Markdown size={17} />}
							label={of("file.exportMd")}
							onClick={run(() => editor.download("md"))}
						/>
						<Row
							icon={<Icons.Code size={17} />}
							label={of("file.exportHtml")}
							onClick={run(() => editor.download("html"))}
						/>
						<Line />
						<Row
							icon={icon("share")}
							label={t("app.home.data.exportTitle")}
							page
							onClick={() => setPage("export")}
						/>
						{readOnly ? null : (
							<Row
								icon={icon("import")}
								label={t("app.home.data.importTitle")}
								page
								onClick={() => setPage("import")}
							/>
						)}
					</>
				);
			case "export":
			case "import": {
				const props = { editor, agent: home.agent, say: toast };
				return (
					<Suspense fallback={null}>
						{page === "export" ? (
							<ExportPage {...props} done={close} />
						) : (
							<ImportPage {...props} />
						)}
					</Suspense>
				);
			}
			case "try":
				return (
					<>
						<Row
							icon={<Icons.Copy size={17} />}
							label={t(`app.home.${review?.open ? "hide" : "show"}Changes`)}
							disabled={!review?.count}
							onClick={run(() => editor.review.setOpen(!review?.open))}
						/>
						<Row
							icon={icon("list")}
							label={of("review.records.title")}
							onClick={run(() => void editor.review.openRecords())}
						/>
						<Row
							icon={icon("read")}
							label={t("app.home.looksTitle")}
							page
							onClick={() => setPage("looks")}
						/>
						<Row
							icon={<Icons.Pen size={17} />}
							label={t("app.home.own")}
							value={t(`app.home.${own ? "on" : "off"}`)}
							onClick={() => {
								setOwn(!own);
								if (review?.count) toast(t("app.home.ownLater"));
							}}
						/>
						{wide ? (
							<Row
								icon={icon("sidebar")}
								label={t(
									`app.home.cards${cards === "all" ? "Current" : "All"}`,
								)}
								onClick={() => setCards(cards === "all" ? "current" : "all")}
							/>
						) : null}
						{wide && home.agent ? (
							<Row
								icon={icon("scribble")}
								label={t(
									`app.home.lines${lines === "all" ? "Current" : "All"}`,
								)}
								onClick={() => {
									const next = lines === "all" ? "current" : "all";
									home.agent?.setLines(next);
									keepShown("lines", next);
									setLines(next);
								}}
							/>
						) : null}
						{readOnly ? null : (
							<>
								<Line />
								<Row
									icon={icon("bell")}
									label={t("app.home.once")}
									onClick={run(() => pretender.once(editor))}
								/>
								<Row
									icon={icon("edit")}
									label={t("app.home.elsewhere")}
									onClick={run(() => pretender.elsewhere(editor))}
								/>
								<Row
									icon={icon("history")}
									label={t("app.home.often")}
									onClick={run(() => pretender.often(editor))}
								/>
								<Line />
								<Row
									icon={icon("sync")}
									label={t("app.home.sample")}
									onClick={run(() => {
										pretender.stop(editor);
										editor.setMarkdown(sampleMarkdown(locale));
										toast(t("app.home.sampleDone"));
									})}
								/>
							</>
						)}
					</>
				);
			case "looks": {
				const list = t("app.home.looks.list", {
					returnObjects: true,
				}) as unknown as { name: string; what: string }[];
				return (
					<div className="home-looks">
						<dl>
							{list.map(({ name, what }) => (
								<div key={name}>
									<dt>{name}</dt>
									<dd>{what}</dd>
								</div>
							))}
						</dl>
						<p>{t("app.home.looks.note")}</p>
					</div>
				);
			}
			case "display":
				return (
					<SettingsPanel
						toolbar={!readOnly && !isPhone()}
						emojiFont={home.emojiFont}
					/>
				);
			default: {
				const themes = ["auto", "light", "dark"] as const;
				const Theme = {
					auto: Icons.Monitor,
					light: Icons.Sun,
					dark: Icons.Moon,
				};
				const Now = Theme[theme];
				return (
					<>
						<ModeSwitch />
						<Line />
						{/* Where the tools are at the keyboard, that may be away. */}
						{editor.root?.dataset.corner === "alone" && !readOnly ? (
							<>
								<Row
									icon={<Icons.Undo size={17} />}
									label={of("help.undo")}
									disabled={!canUndo}
									onClick={editor.undo}
								/>
								<Row
									icon={<Icons.Redo size={17} />}
									label={of("help.redo")}
									disabled={!canRedo}
									onClick={editor.redo}
								/>
								<Line />
							</>
						) : null}
						<Row
							icon={icon("file")}
							label={of("file.title")}
							page
							onClick={() => setPage("file")}
						/>
						<Row
							icon={<Icons.Copy size={17} />}
							label={of("file.copyAll")}
							onClick={copy("rich")}
						/>
						<Row
							icon={<Icons.Markdown size={17} />}
							label={of("file.copyMd")}
							onClick={copy("markdown")}
						/>
						{editor.hasVersions ? (
							<Row
								icon={icon("history")}
								label={of("versions.title")}
								onClick={run(editor.openHistory)}
							/>
						) : null}
						<Row
							icon={icon("select")}
							label={t("app.home.tryAi")}
							page
							onClick={() => setPage("try")}
						/>
						<Line />
						<Row
							icon={<Icons.Sliders size={17} />}
							label={of("settings.title")}
							page
							onClick={() => setPage("display")}
						/>
						<Row
							icon={<Now size={17} />}
							label={t("app.home.theme")}
							value={t(`app.home.themes.${theme}`)}
							onClick={() => {
								const next = themes[(themes.indexOf(theme) + 1) % 3];
								editor.setTheme(next);
								setTheme(next);
							}}
						/>
						<Row
							icon={<Drawn svg={SKIN_ICON} />}
							label={t("app.home.look")}
							value={t(`app.home.lookNames.${look ?? "default"}`)}
							onClick={() => look && changeSkin(otherSkin(look))}
						/>
						<Row
							icon={<Icons.Globe size={17} />}
							label={t("app.home.language")}
							value={t("app.home.languageName")}
							onClick={() =>
								window.location.assign(
									localizePath(
										window.location.pathname,
										locale === "zh" ? "en" : "zh",
									),
								)
							}
						/>
						{window.matchMedia("(hover: hover)").matches ? (
							<Row
								icon={<Icons.Keyboard size={17} />}
								label={of("help.title")}
								onClick={run(editor.openHelp)}
							/>
						) : null}
					</>
				);
			}
		}
	};
	const titles: Record<Page, string> = {
		all: "",
		file: of("file.title"),
		export: t("app.home.data.exportTitle"),
		import: t("app.home.data.importTitle"),
		try: t("app.home.tryAi"),
		looks: t("app.home.looksTitle"),
		display: of("settings.title"),
	};
	return (
		<div className="home-menu" data-page={page}>
			{page === "all" ? null : (
				<button
					type="button"
					className="fo-menu-back"
					onClick={() => setPage(BACK_TO[page] ?? "all")}
				>
					<Icons.ChevronLeft size={16} />
					{titles[page]}
				</button>
			)}
			{body()}
		</div>
	);
}
