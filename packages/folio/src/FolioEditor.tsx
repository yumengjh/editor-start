import type { SyncSession, SyncStatus } from "./sync/http";
import "./blocks";
import {
	type CSSProperties,
	forwardRef,
	type ReactNode,
	useCallback,
	useEffect,
	useId,
	useImperativeHandle,
	useLayoutEffect,
	useMemo,
	useRef,
	useState,
} from "react";
import { applyBodyFont, needsFiles } from "./bodyFont";
import { blocksToText } from "./dom/blockText";
import { copyData, copyText } from "./dom/copyText";
import { isMarkdownFile } from "./dom/paste";
import { applyEmojiFont } from "./emojiFont";
import { createTranslator, type Translate } from "./i18n";
import {
	parseMarkdown,
	serializeHtml,
	serializeMarkdown,
	withParagraphIndent,
} from "./markdown";
import { formatBytes } from "./model/media";
import { createBlock, floats, hasContent, picturesOf } from "./model/schema";
import type { Block, ViewMode } from "./model/types";
import { applyHeadingWeight, headingWeightOf } from "./model/weight";
import {
	ALL_MODES,
	DEFAULT_HEADER,
	DEFAULT_IMAGE_TOOLBAR,
	DEFAULT_TOOLBAR,
	type FolioAPI,
	type FolioOptions,
	type HeaderItem,
	type Theme,
	type ToolbarItem,
	type VersionsOptions,
} from "./options";
import { watchOutline } from "./outline";
import type { FolioPlugin, PluginButton } from "./plugin";
import { enhanceHtml } from "./render/enhance";
import { type Skin, withSkin } from "./skin";
import { readStats, watchStats } from "./stats";
import { prepareStickers } from "./stickers";
import { browserStorage } from "./storage/browser";
import {
	clipboardData,
	focusEnd,
	insertBlock,
	setBlocksType,
	targetBlockIds,
	updateBlocks,
} from "./store/commands";
import { connectHost, type HostConnection, type SaveState } from "./store/host";
import { createStorage, type Storage } from "./store/persist";
import { whenIdle } from "./store/schedule";
import { defaultSettings, EditorStore } from "./store/store";
import {
	applyTypography,
	typographyAttributes,
	withSpacing,
} from "./typography";
import { AnnotationControls } from "./ui/annotations";
import { AnnotationHost } from "./ui/annotations/host";
import { readPlace, readRange } from "./ui/annotations/places";
import { BlockToolbar } from "./ui/BlockToolbar";
import {
	MODES,
	ModeSwitch,
	Outline,
	Popover,
	SettingsPanel,
	ShortcutsDialog,
	StatusBar,
	ThemeButton,
} from "./ui/Chrome";
import { CustomButton, IconSlot } from "./ui/CustomButton";
import {
	type Runtime,
	RuntimeContext,
	useEditor,
	useRuntime,
	type ViewOptions,
} from "./ui/context";
import { CoverControls } from "./ui/cover";
import { CoverHost } from "./ui/cover/host";
import { EmojiPicker } from "./ui/emoji/EmojiPicker";
import { FormatToolbar } from "./ui/FormatToolbar";
import { compressImage, readAttachment, readDataUrl } from "./ui/fileData";
import { Find } from "./ui/find/Find";
import { goToBlock } from "./ui/goTo";
import { highlightCode } from "./ui/highlight";
import { ImageToolbar } from "./ui/ImageToolbar";
import { InlineToolbar } from "./ui/InlineToolbar";
import { Icons, SkinIcons } from "./ui/icons";
import { cropImage } from "./ui/images";
import { useKeyboardToolbar } from "./ui/keyboard/useKeyboardToolbar";
import { LazyBoundary } from "./ui/LazyPart";
import { retryableImport } from "./ui/lazyImport";
import { goToDocumentPlace, readDocumentPlace } from "./ui/place";
import { gather, readPasted } from "./ui/plugins/extras";
import { LoadingHost } from "./ui/plugins/loading";
import { MenuController } from "./ui/plugins/menus";
import { PluginHost } from "./ui/plugins/PluginHost";
import { PanelController } from "./ui/plugins/panels";
import { placeItems } from "./ui/plugins/place";
import { useButtons } from "./ui/plugins/useButtons";
import { richControllers } from "./ui/RichText";
import { RecordsOverlay, ReviewControls } from "./ui/review";
import { ReviewHost } from "./ui/review/host";
import { RoomHost } from "./ui/room/host";
import { SlashMenu } from "./ui/SlashMenu";
import { StickerToolbar } from "./ui/StickerToolbar";
import { blocksFormat } from "./ui/selection/commands";
import { isMac, shortcutGroups } from "./ui/shortcuts";
import { Corner, SideControls } from "./ui/side";
import { SideHost } from "./ui/side/host";
import { preloadSourceViews, SourceViews } from "./ui/sourceViewLoader";
import { Suggestions } from "./ui/suggestions";
import { Typewriter } from "./ui/typewriter";
import { type UploadKind, UploadNotice, Uploads } from "./ui/uploads";
import { useTouchZoom } from "./ui/useTouchZoom";
import { PreviewView, preloadVirtualPreview, WysiwygView } from "./ui/Views";
import {
	HistoryButton,
	hasVersions,
	useVersionsHost,
	VersionsOverlay,
} from "./ui/versions";
import {
	preloadsNow,
	resolveVirtual,
	VIRTUAL_PREVIEW_DEFAULTS,
	VIRTUAL_SOURCE_DEFAULTS,
	VIRTUALIZE_DEFAULTS,
	virtualKey,
} from "./virtualConfig";

/** Only for who asks where things are. */
const loadMeasure = retryableImport(() => import("./layout/measure"));

export interface FolioEditorProps extends FolioOptions {
	style?: CSSProperties;
	/**
	 * Rendered until the editor mounts on the client (SSR, first paint) and
	 * while a `storageKey` draft is read. Default: "Loading the editor…"
	 * after 0.3 s; `null` shows nothing. A plugin's `loading` goes before it.
	 */
	fallback?: ReactNode;
	/** Mount on the first render (client-only hosts; no SSR placeholder). */
	immediate?: boolean;
}

const sameItems = (a: readonly unknown[], b: readonly unknown[]) =>
	a.length === b.length && a.every((item, i) => item === b[i]);
const keyOf = (value: unknown) =>
	value === undefined ? "" : JSON.stringify(value);

function download(file: File) {
	const url = URL.createObjectURL(file);
	const a = document.createElement("a");
	a.href = url;
	a.download = file.name;
	document.body.appendChild(a);
	a.click();
	a.remove();
	setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** An exported page looks as it did in the editor. */
function exportTypography(option: FolioOptions["typography"]) {
	const set = typographyAttributes(option);
	const trim = { trim: "trim-start", full: "space-all" };
	const punctuation = set["data-punctuation"];
	const body = [
		set["data-autospace"] ? "" : "text-autospace:normal",
		punctuation ? `text-spacing-trim:${trim[punctuation]}` : "",
	].filter(Boolean);
	if (!body.length) return "";
	return `body{${body.join(";")}}pre,code{text-autospace:no-autospace;text-spacing-trim:space-all}`;
}

/** GitHub's light colors, as in render.css. */
const EXPORT_CODE_CSS = `pre{background:#f6f8fa;padding:.85rem 1rem;border-radius:10px;overflow:auto;line-height:1.6;tab-size:2}pre[data-wrap]{white-space:pre-wrap;overflow-wrap:anywhere}pre:not([data-language-name=""])::before{content:attr(data-language-name);display:block;position:sticky;left:0;margin-bottom:.4rem;color:#59636e;font:.75rem/1.6 sans-serif}.fo-code-lines{display:block;width:max-content;min-width:100%}[data-wrap] .fo-code-lines{width:auto}.fo-code-line{display:block;position:relative;min-height:1.6em}[data-line-color=yellow]{--c:#fff8c5}[data-line-color=green]{--c:#dafbe1}[data-line-color=red]{--c:#ffebe9}[data-line-color=blue]{--c:#ddf4ff}[data-line-color=purple]{--c:#fbefff}[data-line-color]{background:var(--c);box-shadow:-1rem 0 var(--c),1rem 0 var(--c)}[data-line-numbers] .fo-code-line{padding-left:calc(var(--fo-digits)*1ch + 1.5em)}[data-line-numbers] .fo-code-line::before{content:attr(data-n);position:absolute;left:0;width:calc(var(--fo-digits)*1ch);color:#818b98;text-align:right;user-select:none}.fo-tk-keyword{color:#cf222e}.fo-tk-string{color:#0a3069}:is(.fo-tk-number,.fo-tk-constant,.fo-tk-prop,.fo-tk-attr,.fo-tk-tag){color:#0550ae}.fo-tk-comment{color:#59636e}:is(.fo-tk-fn,.fo-tk-meta){color:#6639ba}:is(.fo-tk-type,.fo-tk-variable){color:#953800}.fo-tk-regexp{color:#116329}.fo-tk-inserted{color:#116329;background:#dafbe1}.fo-tk-deleted{color:#82071e;background:#ffebe9}`;

const EXPORT_CSS = `body{max-width:46rem;margin:3rem auto;padding:0 1.25rem;font:16px/1.7 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,"PingFang SC","Microsoft YaHei",sans-serif;color:#1d1d1f}h1,h2,h3{line-height:1.25;letter-spacing:-.02em}${EXPORT_CODE_CSS}code{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:.9em}:not(pre)>code{background:#f2f2f4;padding:.1em .35em;border-radius:5px}blockquote{margin:0;padding-left:1rem;border-left:3px solid #d2d2d7;color:#6e6e73}table{border-collapse:collapse}th,td{border:1px solid #e3e3e8;padding:.4rem .7rem}[data-shaded]{background:#f6f6f7}table[data-open~=inner]{border:1px solid #e3e3e8}table[data-open~=inner] :is(th,td){border-style:none}table[data-open~=ends]{border-top-style:hidden;border-bottom-style:hidden}table[data-open~=sides]{border-left-style:hidden;border-right-style:hidden}img{max-width:100%;border-radius:8px}figure{margin:1.5rem 0;text-align:center}figcaption{color:#6e6e73;font-size:.875rem;text-align:center}.callout{padding:.75rem 1rem;border-radius:10px;background:#f2f6ff}.callout-tip{background:#effaf3}.callout-warning{background:#fff8e6}.callout-danger{background:#fff0f0}.callout p{margin:0}.task-list{list-style:none;padding-left:1.2rem}hr{border:0;border-top:1px solid #e3e3e8;margin:2rem 0}`;

const exportHeadings = (weight: number) =>
	headingWeightOf(weight) ? `h1,h2,h3,h4,h5,h6{font-weight:${weight}}` : "";

const MAX_EMBEDDED_FILE = 10 * 1024 * 1024;

/** Store a file the way the host asked, or inside the document. */
async function storeFile(
	file: File,
	kind: UploadKind,
	options: FolioOptions,
	t: Translate,
	edited = false,
): Promise<string> {
	if (kind === "image") {
		const { uploadImage, compressImages = !uploadImage } = options;
		const image = compressImages
			? await compressImage(file, {
					...(compressImages === true ? undefined : compressImages),
					// Once is enough, unless it is too large.
					...(edited ? { minBytes: Number.POSITIVE_INFINITY } : undefined),
				})
			: file;
		return (uploadImage ?? readDataUrl)(image);
	}
	const { uploadFile, attachments } = options;
	const maxSize =
		(typeof attachments === "object" ? attachments.maxSize : undefined) ??
		(uploadFile ? Number.POSITIVE_INFINITY : MAX_EMBEDDED_FILE);
	if (file.size > maxSize)
		throw new UploadNotice(
			t("attachment.tooLarge", { max: formatBytes(maxSize) }),
		);
	return (uploadFile ?? readAttachment)(file);
}

function initialBlocks(props: FolioOptions, saved: Block[] | null): Block[] {
	// A controlled value always wins; otherwise the saved draft, then the defaults.
	if (props.value !== undefined) return parseMarkdown(props.value);
	if (saved?.length) return saved;
	if (props.defaultBlocks?.length) return props.defaultBlocks;
	return props.defaultValue
		? parseMarkdown(props.defaultValue)
		: [createBlock("paragraph")];
}

/**
 * The Folio editor. Renders nothing but a fallback on the server and mounts
 * on the client; size it with CSS (it fills its parent's height).
 */
export const FolioEditor = forwardRef<FolioAPI, FolioEditorProps>(
	function FolioEditor(given, ref) {
		const props = withSkin(given);
		const [mounted, setMounted] = useState(Boolean(props.immediate));
		useEffect(() => setMounted(true), []);
		const [host] = useState(() => new LoadingHost());
		useEffect(() => () => host.end(), [host]);
		const theme = props.theme ?? props.defaultTheme ?? "auto";
		const fallback = (
			<div
				className={`folio folio-loading ${props.className ?? ""}`}
				data-theme={theme}
				data-skin={props.skin?.name}
				data-layout={props.layout ?? "page"}
				data-toolbar={props.toolbar === false ? undefined : ""}
				style={props.style}
			>
				<EditorLoading
					locale={props.locale}
					messages={props.messages}
					translate={props.translate}
					plugins={props.plugins}
					fallback={props.fallback}
					host={host}
				/>
			</div>
		);
		if (!mounted) return fallback;
		if (props.storageKey) {
			return (
				<StoredEditor
					key={props.storageKey}
					{...props}
					apiRef={ref}
					storageKey={props.storageKey}
					loading={fallback}
					host={host}
				/>
			);
		}
		return <EditorRoot {...props} apiRef={ref} host={host} />;
	},
);

/** Shown while the editor mounts; quiet for a quick mount. */
function EditorLoading({
	plugins,
	fallback,
	host,
	...props
}: Pick<FolioOptions, "locale" | "messages" | "translate" | "plugins"> & {
	fallback?: ReactNode;
	host: LoadingHost;
}) {
	const [shown, setShown] = useState<"" | "words" | "plugin">("");
	const place = useRef<HTMLDivElement>(null);
	const label = createTranslator(props)("lazy.loading", {
		part: createTranslator(props)("lazy.parts.editor"),
	});
	const able = plugins?.some((plugin) => plugin.loading) ?? false;
	const latest = useRef({ plugins, label });
	latest.current = { plugins, label };
	useEffect(() => {
		const timer = setTimeout(() => {
			const { plugins = [], label } = latest.current;
			const drawn =
				place.current !== null && host.begin(plugins, place.current, label);
			setShown(drawn ? "plugin" : "words");
		}, 300);
		return () => clearTimeout(timer);
	}, [host]);
	return (
		<>
			{shown === "plugin" ? (
				<output className="fo-sr-only" aria-busy="true">
					{label}
				</output>
			) : fallback !== undefined ? (
				fallback
			) : (
				<output className="fo-editor-loading" aria-busy="true">
					{shown ? (
						<span className="fo-load-card">
							<span className="fo-load-spinner" aria-hidden="true" />
							{label}
						</span>
					) : null}
				</output>
			)}
			{able ? <div ref={place} className="fo-loading-view" /> : null}
		</>
	);
}

type ApiRef = React.ForwardedRef<FolioAPI>;
type EditorRootProps = FolioEditorProps & { apiRef: ApiRef; host: LoadingHost };

interface Draft {
	blocks: Block[] | null;
	error: boolean;
}

function StoredEditor({
	loading,
	storageKey,
	...props
}: EditorRootProps & { storageKey: string; loading: ReactNode }) {
	const [storage] = useState(() =>
		createStorage(storageKey, (props.storage ?? browserStorage()).database),
	);
	const [draft, setDraft] = useState<Draft | null>(null);
	const load = useRef<Promise<Block[] | null> | null>(null);
	useEffect(() => {
		let active = true;
		load.current ??= storage.loadDoc();
		void load.current.then(
			(blocks) => {
				if (active) setDraft({ blocks, error: false });
			},
			() => {
				if (active) setDraft({ blocks: null, error: true });
			},
		);
		return () => {
			active = false;
		};
	}, [storage]);
	if (!draft) return loading;
	return (
		<EditorRoot
			{...props}
			storageKey={storageKey}
			text={storage}
			draft={draft}
		/>
	);
}

function EditorRoot({
	text: storage = null,
	draft,
	...props
}: EditorRootProps & { text?: Storage | null; draft?: Draft }) {
	const propsRef = useRef(props);
	propsRef.current = props;
	/* ------------------------------ plugins ------------------------------- */
	// Before the document is read: what they add to Markdown is known then.
	const pluginsRef = useRef<readonly FolioPlugin[]>([]);
	if (!sameItems(pluginsRef.current, props.plugins ?? []))
		pluginsRef.current = props.plugins ?? [];
	const plugins = pluginsRef.current;
	const extras = useMemo(() => gather(plugins), [plugins]);
	const extrasRef = useRef(extras);
	extrasRef.current = extras;

	/** Of all that is kept; `storage` is about the document's text only. */
	const [records] = useState(() => props.storage ?? browserStorage());

	const instanceId = useId().replace(/[^\w-]/g, "");

	/* ------------------------------- store -------------------------------- */
	const [store] = useState(() => {
		const settings = {
			...defaultSettings,
			// A compact box (a comment field) has no room for an outline.
			...(props.layout === "compact" ? { outline: false } : null),
			...props.settings,
			...storage?.loadSettings(),
		};
		const s = new EditorStore(
			initialBlocks(props, draft?.blocks ?? null),
			settings,
		);
		const modes = props.modes?.length ? props.modes : ALL_MODES;
		const mode = props.mode ?? storage?.loadMode() ?? props.defaultMode;
		if (mode && modes.includes(mode)) s.setMode(mode);
		else if (!modes.includes(s.state.mode)) s.setMode(modes[0]);
		return s;
	});

	/* ------------------------------ versions ------------------------------ */
	const versionsOption = props.versions ?? true;
	const versionsIn: VersionsOptions =
		typeof versionsOption === "object" ? versionsOption : {};
	const versions = useVersionsHost(store, {
		enabled: versionsOption !== false,
		auto: versionsIn.auto !== false,
		storageKey: props.storageKey,
		storage: records,
		kv: versionsIn.store,
		docId: versionsIn.docId,
		changes: versionsIn.changes,
		// With server versions, the history panel reads and saves them there.
		backend: props.sync?.versions,
		backendDocId: props.sync?.docId,
	});

	/* ------------------------------- theme -------------------------------- */
	const [themeState, setThemeState] = useState<Theme>(
		() => storage?.loadTheme() ?? props.defaultTheme ?? "auto",
	);
	const theme = props.theme ?? themeState;
	const setTheme = useCallback(
		(next: Theme) => {
			setThemeState(next);
			storage?.saveTheme(next);
			propsRef.current.onThemeChange?.(next);
		},
		[storage],
	);

	/* -------------------------------- text -------------------------------- */
	const messagesKey = keyOf(props.messages);
	// biome-ignore lint/correctness/useExhaustiveDependencies: messages are tracked by value through messagesKey
	const t = useMemo<Translate>(() => {
		const translator = createTranslator({
			locale: props.locale,
			messages: props.messages,
			plugins,
			translate: (key, vars) => propsRef.current.translate?.(key, vars),
		});
		return translator;
	}, [props.locale, messagesKey, plugins]);

	/* ------------------------------ runtime ------------------------------- */
	const rootRef = useRef<HTMLDivElement | null>(null);
	const [layer] = useState(() => {
		const el = document.createElement("div");
		el.className = "folio-layer";
		return el;
	});
	useLayoutEffect(() => {
		document.body.appendChild(layer);
		return () => layer.remove();
	}, [layer]);

	const keyboardBar = useKeyboardToolbar(
		props.keyboardToolbar,
		Boolean(props.readOnly),
	);
	const slashKey = keyOf(props.slashMenu);
	const virtualizeKey = virtualKey(props.virtualize);
	const virtualSourceKey = virtualKey(props.virtualSource);
	const virtualPreviewKey = virtualKey(props.virtualPreview);
	// A compact box grows with its content, so it defaults to full rendering.
	const virtualFallback = props.layout === "compact" ? false : "auto";
	const reviewCards = props.review?.cards ?? "all";
	// biome-ignore lint/correctness/useExhaustiveDependencies: option objects are tracked by value via their keys
	const viewOptions = useMemo<ViewOptions>(
		() => ({
			reviewCards,
			readOnly: Boolean(props.readOnly),
			virtualize: resolveVirtual(
				props.virtualize,
				VIRTUALIZE_DEFAULTS,
				virtualFallback,
			),
			virtualSource: resolveVirtual(
				props.virtualSource,
				VIRTUAL_SOURCE_DEFAULTS,
				virtualFallback,
			),
			virtualPreview: resolveVirtual(
				props.virtualPreview,
				VIRTUAL_PREVIEW_DEFAULTS,
				virtualFallback,
			),
			slashMenu: props.slashMenu !== false && !props.readOnly,
			slashItems: Array.isArray(props.slashMenu) ? props.slashMenu : null,
			inlineToolbar: props.inlineToolbar !== false && !props.readOnly,
			blockHandles: props.blockHandles !== false,
			fonts: props.fonts,
			markdownShortcuts: props.markdownShortcuts !== false,
			placeholder: props.placeholder,
			attachments: Boolean(props.attachments ?? true),
			emojis: Boolean(props.emojis ?? true) || Boolean(props.stickers),
			pluginItems: extras.slash,
			keyboardToolbar: keyboardBar.enabled,
			dropImport: props.dropImport !== false,
			codeBlock: {
				wrap: props.codeBlock?.wrap ?? false,
				lineNumbers: props.codeBlock?.lineNumbers ?? false,
			},
		}),
		[
			reviewCards,
			props.readOnly,
			virtualizeKey,
			virtualSourceKey,
			virtualPreviewKey,
			virtualFallback,
			slashKey,
			props.inlineToolbar,
			props.blockHandles,
			props.fonts,
			props.markdownShortcuts,
			props.placeholder,
			Boolean(props.attachments ?? true),
			Boolean(props.emojis ?? true) || Boolean(props.stickers),
			extras,
			keyboardBar.enabled,
			props.dropImport,
			props.codeBlock?.wrap,
			props.codeBlock?.lineNumbers,
		],
	);

	/** No list: the built-in emoji; an empty one: none. */
	const emojiGroups = useMemo(
		() =>
			props.emojis === false
				? []
				: Array.isArray(props.emojis)
					? props.emojis
					: undefined,
		[props.emojis],
	);

	const [uploads] = useState(
		() =>
			new Uploads(
				store,
				(file, kind, edited) =>
					storeFile(file, kind, propsRef.current, tRef.current, edited),
				() => (propsRef.current.attachments ?? true) !== false,
			),
	);
	useEffect(() => () => uploads.dispose(), [uploads]);
	/** Pictures that a plugin has stored right now. */
	const storing = useRef(0);

	const [panels] = useState(
		() =>
			new PanelController(store, (name) => extrasRef.current.panels.get(name)),
	);
	const [menus] = useState(() => new MenuController());
	const [review] = useState(
		() =>
			new ReviewHost(
				store,
				() => Boolean(propsRef.current.readOnly),
				() => propsRef.current.review,
				() => rootRef.current,
				() => {
					const { versions, storageKey } = propsRef.current;
					const doc =
						(typeof versions === "object" && versions.docId) || storageKey;
					return doc ? { storage: records, doc } : null;
				},
			),
	);
	useEffect(() => () => review.end(), [review]);
	const [annotations] = useState(() => new AnnotationHost());
	const [side] = useState(
		() =>
			new SideHost(
				() => store.refresh(),
				(width) => propsRef.current.onSide?.(width),
			),
	);
	useEffect(() => () => side.drop(), [side]);
	const [cover] = useState(
		() =>
			new CoverHost(store, () => rootRef.current, {
				able: () => {
					const { readOnly, modes } = propsRef.current;
					return !readOnly && (!modes?.length || modes.includes("wysiwyg"));
				},
				options: () => propsRef.current.cover,
				// What else is open is about the text, or has the bottom of a phone.
				alone: () => {
					panels.close();
					annotations.stopPicking();
					side.closeSheet();
				},
			}),
	);
	useEffect(() => () => cover.drop(), [cover]);
	const [room] = useState(
		() =>
			new RoomHost(() => rootRef.current, {
				has: () =>
					review.getState()?.open === true ||
					Boolean(
						annotations.getShown()?.all.some(({ annotation: a }) => a.card),
					),
				subscribe(listener) {
					const offs = [
						review.subscribe(listener),
						annotations.subscribe(listener),
					];
					return () => {
						for (const off of offs) off();
					};
				},
			}),
	);
	const [suggestions] = useState(
		() =>
			new Suggestions(
				store,
				() => rootRef.current,
				() => Boolean(propsRef.current.readOnly),
				() =>
					tRef.current(
						matchMedia("(pointer: coarse)").matches
							? "suggestion.tap"
							: "suggestion.key",
					),
			),
	);
	useEffect(() => () => suggestions.end(), [suggestions]);
	const reviewRecords = props.review?.records;
	useEffect(() => {
		if (reviewRecords)
			review.readRecords().catch((error) => console.error("[folio]", error));
	}, [review, reviewRecords]);
	const [help, setHelp] = useState(false);
	const openFind = useRef<(() => void) | null>(null);
	const fileInput = useRef<HTMLInputElement>(null);
	const tRef = useRef(t);
	tRef.current = t;
	const themeRef = useRef(theme);
	themeRef.current = theme;

	const title = useCallback(
		() => store.getTitle() || tRef.current("untitled"),
		[store],
	);

	const confirmAction = useCallback(async (message: string) => {
		const ask = propsRef.current.confirm ?? ((m: string) => window.confirm(m));
		return Boolean(await ask(message));
	}, []);

	const syncRef = useRef<SyncSession | null>(null);
	const [syncStatus, setSyncStatus] = useState<SyncStatus | null>(null);

	const [api] = useState<FolioAPI>(() => {
		const fileName = (ext: string) =>
			`${
				title()
					.replace(/[\\/:*?"<>|]+/g, " ")
					.trim() || "untitled"
			}.${ext}`;
		const activeController = () => {
			const el = document.activeElement as HTMLElement | null;
			return el && rootRef.current?.contains(el)
				? richControllers.get(el)
				: undefined;
		};
		const handle: FolioAPI = {
			store,
			get root() {
				return rootRef.current;
			},
			get sync() {
				return syncRef.current;
			},
			layer,
			review,
			storage: records,
			storageKey: props.storageKey,
			use(name) {
				for (const { provides } of propsRef.current.plugins ?? []) {
					const service = provides?.[name]?.(handle);
					if (service) return service;
				}
			},
			get t() {
				return tRef.current;
			},
			get locale() {
				return propsRef.current.locale ?? "en";
			},
			getMarkdown: () => store.getMarkdown(),
			setMarkdown: (markdown, o) =>
				handle.setBlocks(parseMarkdown(markdown), o),
			getBlocks: () => store.state.blocks,
			setBlocks: (blocks, o) =>
				o?.history === false
					? store.load(blocks)
					: store.commit(blocks, { focus: null, origin: "load" }),
			getHTML: () => serializeHtml(store.forHtml(store.state.blocks)),
			copy: async ({ format = "rich", ids } = {}) => {
				const set = ids && new Set(ids);
				const blocks = set
					? store.state.blocks.filter(({ id }) => set.has(id))
					: store.state.blocks;
				if (!blocks.length) return false;
				if (format === "markdown")
					return copyText(
						(set ? serializeMarkdown(blocks) : store.getMarkdown()).trimEnd(),
					);
				const text = blocksToText(store.forHtml(blocks));
				return format === "text"
					? copyText(text)
					: copyData(clipboardData(store, blocks, text));
			},
			isUploading: () => uploads.pending || storing.current > 0,
			getTitle: title,
			getMode: () => store.state.mode,
			setMode: (mode) => store.setMode(mode),
			getTheme: () => themeRef.current,
			setTheme: (next) => setTheme(next),
			getSettings: () => store.state.settings,
			setSettings: (patch) => store.setSettings(patch),
			focus: (position = "end") => {
				if (position === "end") return focusEnd(store);
				const first = store.state.blocks.find(hasContent);
				if (first) store.focus(first.id, "start");
			},
			undo: () => store.undo(),
			redo: () => store.redo(),
			getBlock: (id) => store.get(id),
			floats,
			getTargets: () =>
				targetBlockIds(store)
					.map((id) => store.get(id))
					.filter((block): block is Block => block !== undefined),
			updateBlocks: (ids, change, options) =>
				updateBlocks(store, ids, change, options),
			scrollToBlock: (id, align = "center") =>
				goToBlock(store, rootRef.current, id, align),
			getPlace: () => readDocumentPlace(store),
			goToPlace: (place) => goToDocumentPlace(store, place),
			subscribeOutline: (listener) =>
				watchOutline(store, rootRef.current, listener),
			getStats: () => readStats(store, rootRef.current),
			subscribeStats: (listener) =>
				watchStats(store, rootRef.current, listener),
			isReadOnly: () => Boolean(propsRef.current.readOnly),
			openPanel: (name, options = {}) =>
				panels.open(name, options, rootRef.current),
			openPiece: (key) => activeController()?.openPiece(key) ?? false,
			closePanel: panels.close,
			openMenu: (options) => menus.open(options),
			setHidden: (owner, ids) => store.setHidden(owner, ids),
			isHidden: (id) => store.isHidden(id),
			refresh: () => store.refresh(),
			getRange: () => readRange(store, rootRef.current),
			placeAt: (x, y) => readPlace(store, rootRef.current, x, y),
			annotate: (owner, list) => annotations.set(owner, list),
			pick: (picking) => annotations.pick(picking),
			suggestWith: (suggester) => suggestions.with(suggester),
			suggestNow: () => suggestions.now(),
			openSide: (panel) => side.open(panel, handle),
			closeSide: () => side.close(),
			getSide: () => side.getName(),
			openCover: (given) => cover.open(given, handle),
			closeCover: () => cover.close(),
			getCover: () => cover.getName(),
			setRoom: (owner, needs) => room.set(owner, needs),
			subscribeRoom: (listener) => room.subscribe(listener),
			insertBlock: (type, blockProps) => insertBlock(store, type, blockProps),
			setBlockType: (type, blockProps) =>
				setBlocksType(store, type, blockProps),
			toggleMark: (mark) =>
				(blocksFormat(store) ?? activeController())?.toggle(mark),
			getSelection: () => store.state.selection,
			setSelection: (selection) => {
				if (
					selection?.kind === "text" &&
					selection.anchor.blockId === selection.focus.blockId
				) {
					const { anchor, focus } = selection;
					store.focus(anchor.blockId, {
						start: Math.min(anchor.offset, focus.offset),
						end: Math.max(anchor.offset, focus.offset),
					});
					return;
				}
				store.setSelection(selection);
			},
			getFile: (format) => {
				if (format === "md")
					return new File([store.getMarkdown()], fileName("md"), {
						type: "text/markdown;charset=utf-8",
					});
				const { codeBlock, typography } = propsRef.current;
				const body = enhanceHtml(
					serializeHtml(store.forHtml(store.state.blocks)),
					{
						highlight: highlightCode,
						codeBlock,
						links: false,
					},
				);
				const name = title().replace(/</g, "&lt;");
				const lang =
					rootRef.current?.closest("[lang]")?.getAttribute("lang") ?? "en";
				const html = `<!DOCTYPE html>\n<html lang="${lang}">\n<head>\n<meta charset="utf-8">\n<meta name="viewport" content="width=device-width, initial-scale=1">\n<title>${name}</title>\n<style>${EXPORT_CSS}${exportHeadings(store.state.settings.headingWeight)}${exportTypography(withSpacing(typography, store.state.settings.spacing))}</style>\n</head>\n<body>\n${body}\n</body>\n</html>\n`;
				return new File([html], fileName("html"), {
					type: "text/html;charset=utf-8",
				});
			},
			storeImage: async (file) => {
				storing.current++;
				try {
					return await storeFile(file, "image", propsRef.current, tRef.current);
				} finally {
					storing.current--;
				}
			},
			measure: async ({ blocks, ...options } = {}) => {
				const { measure } = await loadMeasure();
				const { current: root } = rootRef;
				if (!root) throw new Error("The editor is not on the page.");
				const { forHtml, state } = store;
				const page = { root, locale: api.locale, forHtml };
				return measure(page, blocks ?? state.blocks, options);
			},
			getPictures: picturesOf,
			replacePicture: (from, to) => store.replacePicture(from, to),
			download: (format) => download(handle.getFile(format)),
			newDocument: async () => {
				if (!(await confirmAction(tRef.current("file.confirmNew")))) return;
				const first = createBlock("heading", { level: 1 });
				store.load([first]);
				store.focus(first.id, "start");
			},
			openImport: () => fileInput.current?.click(),
			openHelp: () => setHelp(true),
			getShortcuts: () => {
				const { modes, onSave, shortcuts, slashMenu, markdownShortcuts } =
					propsRef.current;
				return shortcutGroups({
					t: tRef.current,
					mac: isMac(),
					extras: extrasRef.current,
					modes: modes?.length ? modes : ALL_MODES,
					saves: Boolean(onSave || storage),
					versions: hasVersions(store),
					keys: shortcuts !== false,
					slash: slashMenu !== false,
					typing: markdownShortcuts !== false,
				});
			},
			openFind: () => openFind.current?.(),
			selectAll: () => {
				const { mode } = store.state;
				if (
					propsRef.current.readOnly ||
					(mode !== "wysiwyg" && mode !== "split")
				)
					return;
				// The caret goes, and the keyboard with it: blocks are selected now.
				const active = document.activeElement;
				if (active instanceof HTMLElement && rootRef.current?.contains(active))
					active.blur();
				store.selectAllBlocks();
			},
			saveVersion: (name) => versions.saveVersion(name),
			get hasVersions() {
				return hasVersions(store);
			},
			listVersions: () => versions.listVersions(),
			getVersion: (id) => versions.getVersion(id),
			get stickers() {
				return propsRef.current.stickers;
			},
			cropImage,
			openHistory: () => versions.openHistory(),
			restoreVersion: (id) => versions.restoreVersion(id),
			updateVersion: (id, patch) => versions.updateVersion(id, patch),
			deleteVersion: (id) => versions.deleteVersion(id),
			exportVersion: (id) => versions.exportVersion(id),
			subscribe: (listener) => store.subscribeChanges(listener),
		};
		return handle;
	});
	useImperativeHandle(props.apiRef, () => api, [api]);
	// After the plugins' `setup`: theirs is an effect of a part of this.
	const { host } = props;
	useLayoutEffect(() => host.ready(api), [host, api]);
	// Before the views are drawn: a preview may be the first of them.
	store.forHtml = (blocks) =>
		withParagraphIndent(
			extrasRef.current.plugins.reduce<Block[]>(
				(all, plugin) => (plugin.forHtml?.(all, api) as Block[]) ?? all,
				blocks,
			),
			store.state.settings.paragraphIndent,
		);
	store.forCopy = (copied, blocks) =>
		extrasRef.current.plugins.reduce(
			(all, plugin) => plugin.transformCopied?.(all, blocks, api) ?? all,
			copied,
		);
	store.readPasted = (data) => readPasted(extrasRef.current, data, api);

	/* -------------------------------- sync -------------------------------- */
	const syncProvider = props.sync;
	const syncStorageKey = props.storageKey;
	useEffect(() => {
		if (!syncProvider) return;
		const session = syncProvider.connect(store, {
			storageKey: syncStorageKey,
			storage: records,
		});
		syncRef.current = session;
		setSyncStatus(session.status);
		const off = session.subscribe((status) => {
			setSyncStatus(status);
			propsRef.current.onSyncStatus?.(status, api);
		});
		return () => {
			off();
			session.destroy();
			syncRef.current = null;
			setSyncStatus(null);
		};
	}, [syncProvider, syncStorageKey, records, store, api]);

	const [slash] = useState<Runtime["slash"]>(() => ({ current: null }));
	const [emoji] = useState<Runtime["emoji"]>(() => ({ current: null }));
	const [keyboard] = useState<Runtime["keyboard"]>(() => ({ hidden: false }));
	const [linkListeners] = useState(() => new Set<() => void>());
	const runtime = useMemo<Runtime>(
		() => ({
			id: `folio${instanceId}`,
			store,
			api,
			t,
			options: viewOptions,
			extras,
			panels,
			menus,
			review,
			annotations,
			side,
			cover,
			room,
			suggestions,
			root: rootRef,
			layer,
			slash,
			uploads,
			images: () => propsRef.current.images ?? {},
			confirm: confirmAction,
			emoji,
			keyboard,
			linkListeners,
			prepareStickers: (files, { cutout, onOpen, onClose }) => {
				const { locale, messages, translate } = propsRef.current;
				return prepareStickers(files, {
					locale,
					messages,
					translate,
					theme: themeRef.current,
					cutout,
					onOpen,
					onClose,
					confirm: confirmAction,
				});
			},
			requestLink: () => {
				for (const l of linkListeners) l();
			},
			mac: isMac(),
		}),
		[
			instanceId,
			store,
			api,
			t,
			viewOptions,
			extras,
			panels,
			menus,
			review,
			annotations,
			side,
			cover,
			room,
			suggestions,
			layer,
			slash,
			uploads,
			emoji,
			keyboard,
			linkListeners,
			confirmAction,
		],
	);

	/* ---------------------- controlled props → store ---------------------- */
	useEffect(() => {
		const value = props.value;
		if (value === undefined) return;
		const current = store.getMarkdown();
		if (value === current) return;
		// Ignore differences that are only Markdown normalization (e.g. on mount).
		if (serializeMarkdown(parseMarkdown(value)) === current) return;
		store.setFromSource(value, "load");
	}, [props.value, store]);

	useEffect(() => {
		if (props.mode && props.mode !== store.state.mode)
			store.setMode(props.mode);
	}, [props.mode, store]);

	/* ----------------------------- store → host ---------------------------- */
	const initialSaveState = draft?.error ? "error" : "saved";
	const [saved, setSaved] = useState<SaveState>(initialSaveState);
	const hostRef = useRef<HostConnection | null>(null);
	useEffect(() => {
		// Change events carry no Markdown: hosts read it on demand.
		const host = connectHost(
			store,
			storage,
			{
				onChange: (change) => propsRef.current.onChange?.(change, api),
				onModeChange: (mode) => propsRef.current.onModeChange?.(mode),
				onSaveState: setSaved,
			},
			{ initialSaveState },
		);
		hostRef.current = host;
		// Wait until the effect is live so Strict Mode's first setup cannot edit
		// the document just before its autosave connection is disposed.
		queueMicrotask(() => {
			if (hostRef.current === host) propsRef.current.onReady?.(api);
		});
		return () => {
			hostRef.current = null;
			host.dispose();
		};
	}, [store, api, storage, initialSaveState]);

	const save = useCallback(() => {
		const { onSave } = propsRef.current;
		if (onSave) onSave(api);
		else hostRef.current?.save();
	}, [api]);

	/* ---------------------------- file actions ---------------------------- */
	const importFile = async (file?: File | null) => {
		if (!file) return;
		const text = await file.text();
		if (!(await confirmAction(t("file.confirmReplace")))) return;
		store.load(parseMarkdown(text));
	};

	/* ------------------------------ shortcuts ------------------------------ */
	const modes = props.modes?.length ? props.modes : ALL_MODES;
	const onKeyDown = (e: React.KeyboardEvent) => {
		if (e.defaultPrevented || !(e.metaKey || e.ctrlKey)) return;
		const key = e.key.toLowerCase();
		if (props.shortcuts !== false) {
			if (key === "s" && (props.onSave || storage)) {
				e.preventDefault();
				save();
				return;
			}
			if (key === "/" || key === "?") {
				e.preventDefault();
				setHelp((v) => !v);
				return;
			}
			if (e.shiftKey && /^Digit[1-4]$/.test(e.code)) {
				const next = MODES[Number(e.code.slice(5)) - 1].mode;
				if (modes.includes(next)) {
					e.preventDefault();
					store.setMode(next);
				}
				return;
			}
		}
		// Undo from a focused button (e.g. after clicking a toolbar control).
		const target = e.target as HTMLElement;
		if (
			key === "z" &&
			!props.readOnly &&
			!target.closest("input, textarea, [contenteditable='true']")
		) {
			e.preventDefault();
			if (e.shiftKey) store.redo();
			else store.undo();
		}
	};

	/* ------------------------------- render -------------------------------- */
	const [dragFile, setDragFile] = useState(false);
	const dropImport = props.dropImport !== false && !props.readOnly;
	const toolbarItems: ToolbarItem[] =
		props.toolbar === false || props.readOnly
			? []
			: Array.isArray(props.toolbar)
				? props.toolbar
				: DEFAULT_TOOLBAR;
	const headerItems: HeaderItem[] =
		props.header === false
			? []
			: Array.isArray(props.header)
				? props.header
				: DEFAULT_HEADER;

	return (
		<RuntimeContext.Provider value={runtime}>
			<Frame
				rootRef={rootRef}
				className={props.className}
				style={props.style}
				theme={theme}
				skin={props.skin}
				layout={props.layout === "compact" ? "compact" : "page"}
				toolbar={props.toolbarPlacement ?? "top"}
				handles={viewOptions.blockHandles && !viewOptions.readOnly}
				divider={props.toolbarDivider !== false}
				zoom={props.touchZoom}
				typography={props.typography}
				loadFont={props.loadFont}
				emojiFont={props.emojiFont}
				onKeyDown={onKeyDown}
				onDragOver={(e) => {
					const files = Array.from(e.dataTransfer.items).filter(
						(i) => i.kind === "file",
					);
					if (!files.length || props.readOnly) return;
					e.preventDefault();
					// Only the type is known while dragging, and "" for some systems' .md.
					if (
						dropImport &&
						files.some(
							(i) => !i.type || /^text\/(plain|.*markdown)$/.test(i.type),
						)
					)
						setDragFile(true);
				}}
				onDragLeave={(e) => {
					if (e.currentTarget === e.target) setDragFile(false);
				}}
				onDrop={(e) => {
					setDragFile(false);
					const files = Array.from(e.dataTransfer.files);
					// Already handled by the block under the pointer.
					if (!files.length || props.readOnly || e.defaultPrevented) return;
					// Never let the browser leave the page for a file dropped here.
					e.preventDefault();
					const file = dropImport && files.find(isMarkdownFile);
					if (file) void importFile(file);
					else if (store.state.mode === "wysiwyg")
						uploads.insertAfter(null, files);
				}}
			>
				<input
					ref={fileInput}
					type="file"
					accept=".md,.markdown,.txt,text/markdown,text/plain"
					hidden
					onChange={(e) => {
						void importFile(e.target.files?.[0]);
						e.target.value = "";
					}}
				/>
				<PluginHost sibling={fileInput} />
				<Typewriter />
				{headerItems.length ? (
					<Header
						items={headerItems}
						modes={modes}
						hasToolbar={toolbarItems.length > 0 && !keyboardBar.replaces}
						emojiFont={props.emojiFont}
						typography={props.typography}
						theme={theme}
						onTheme={setTheme}
						logo={props.logo}
						onNew={api.newDocument}
						onHelp={() => setHelp(true)}
					/>
				) : (
					<Corner
						toolbar={toolbarItems}
						alone={!toolbarItems.length || keyboardBar.replaces}
					/>
				)}
				<Body toolbarItems={keyboardBar.replaces ? [] : toolbarItems} />
				{props.statusbar !== false ? (
					<StatusBar saved={storage ? saved : null} sync={syncStatus} />
				) : null}
				<SlashMenu />
				<InlineToolbar />
				{props.imageToolbar === false || props.readOnly ? null : (
					<ImageToolbar
						items={
							Array.isArray(props.imageToolbar)
								? props.imageToolbar
								: DEFAULT_IMAGE_TOOLBAR
						}
					/>
				)}
				{props.readOnly ? null : (
					<>
						<StickerToolbar />
						<BlockToolbar />
					</>
				)}
				{keyboardBar.Toolbar ? (
					<keyboardBar.Toolbar
						items={props.keyboardToolbar}
						popover={props.keyboardPanels === "popover"}
						hooks={props.onKeyboardPanel}
						pullDown={props.keyboardPullDown !== false}
						rests={
							keyboardBar.replaces &&
							props.restingToolbar !== false &&
							props.layout !== "compact"
						}
						emojis={emojiGroups}
						stickers={props.stickers}
					/>
				) : null}
				{!viewOptions.emojis || props.readOnly || keyboardBar.enabled ? null : (
					<EmojiPicker groups={emojiGroups} stickers={props.stickers} />
				)}
				{help ? (
					<ShortcutsDialog
						groups={api.getShortcuts()}
						onClose={() => setHelp(false)}
					/>
				) : null}
				<ReviewControls />
				<AnnotationControls />
				<SideControls />
				<CoverControls />
				<RecordsOverlay />
				<VersionsOverlay
					confirm={confirmAction}
					shortcuts={props.shortcuts !== false}
					onOpen={versionsIn.onOpen}
					onClose={versionsIn.onClose}
				/>
				{dragFile ? (
					<div className="fo-drop-overlay">{t("file.drop")}</div>
				) : null}
				<Find opener={openFind} shortcut={props.shortcuts !== false} />
			</Frame>
		</RuntimeContext.Provider>
	);
}

/* ------------------------------------------------------------------ */
/* Pieces                                                              */
/* ------------------------------------------------------------------ */

function Frame({
	rootRef,
	className,
	style,
	theme,
	skin,
	layout,
	toolbar,
	handles,
	divider,
	zoom,
	typography: hostTypography,
	emojiFont: hostEmojiFont,
	loadFont,
	children,
	...handlers
}: {
	rootRef: React.RefObject<HTMLDivElement | null>;
	className?: string;
	style?: CSSProperties;
	theme: Theme;
	skin?: Skin;
	layout: "page" | "compact";
	toolbar: "top" | "bottom";
	handles: boolean;
	divider: boolean;
	zoom: FolioOptions["touchZoom"];
	typography: FolioOptions["typography"];
	emojiFont?: string;
	loadFont: FolioOptions["loadFont"];
	children: ReactNode;
	onKeyDown(e: React.KeyboardEvent): void;
	onDragOver(e: React.DragEvent): void;
	onDragLeave(e: React.DragEvent): void;
	onDrop(e: React.DragEvent): void;
}) {
	const mode = useEditor((s) => s.mode);
	const settings = useEditor((s) => s.settings);
	const { layer, options } = useRuntime();
	const typography = useMemo(
		() => withSpacing(hostTypography, settings.spacing),
		[hostTypography, settings.spacing],
	);
	const emojiFont = settings.emoji === "system" ? undefined : hostEmojiFont;
	useTouchZoom(zoom, { root: rootRef, layer });
	const look = skin?.name;
	// Menus render into the layer: keep its theme / font in step with the root.
	useLayoutEffect(() => {
		layer.dataset.theme = theme;
		if (look) layer.dataset.skin = look;
		else delete layer.dataset.skin;
		applyTypography(layer, typography);
	}, [layer, theme, look, typography]);
	const { font } = settings;
	useLayoutEffect(() => {
		applyBodyFont(layer, font, options.fonts);
		if (rootRef.current) applyBodyFont(rootRef.current, font, options.fonts);
	}, [layer, rootRef, font, options.fonts]);
	const { headingWeight } = settings;
	useLayoutEffect(() => {
		applyHeadingWeight(layer, headingWeight);
		if (rootRef.current) applyHeadingWeight(rootRef.current, headingWeight);
	}, [layer, rootRef, headingWeight]);
	const broughtFonts = useRef(new Set<string>());
	const bringFont = useRef(loadFont);
	bringFont.current = loadFont;
	useEffect(() => {
		if (!needsFiles(font) || broughtFonts.current.has(font)) return;
		broughtFonts.current.add(font);
		// Without it the text stays in what the device has; the next time asks again.
		Promise.resolve()
			.then(() => bringFont.current?.(font))
			.catch((error) => {
				broughtFonts.current.delete(font);
				console.warn("[folio] The font could not be loaded.", error);
			});
	}, [font]);
	useLayoutEffect(() => {
		applyEmojiFont(layer, emojiFont);
		if (rootRef.current) applyEmojiFont(rootRef.current, emojiFont);
	}, [layer, rootRef, emojiFont]);
	return (
		<div
			ref={rootRef}
			className={`folio ${className ?? ""}`}
			style={style}
			data-theme={theme}
			data-skin={look}
			data-layout={layout}
			data-toolbar={toolbar}
			data-handles={handles ? "" : undefined}
			data-divider={divider ? undefined : "none"}
			data-mode={mode}
			data-width={settings.width}
			data-focus={settings.focusMode ? "" : undefined}
			data-indent={settings.paragraphIndent === "all" ? "all" : undefined}
			{...typographyAttributes(typography)}
			{...handlers}
		>
			<SkinIcons.Provider value={skin?.icons}>{children}</SkinIcons.Provider>
		</div>
	);
}

function Body({ toolbarItems }: { toolbarItems: ToolbarItem[] }) {
	const { store, options, extras } = useRuntime();
	const mode = useEditor((s) => s.mode);
	const sourcePreload = useEditor((s) =>
		preloadsNow(options.virtualSource, s.blocks.length),
	);
	const previewPreload = useEditor((s) =>
		preloadsNow(options.virtualPreview, s.blocks.length),
	);
	useEffect(() => {
		if (sourcePreload) return whenIdle(() => preloadSourceViews(true));
	}, [sourcePreload]);
	useEffect(() => {
		if (previewPreload) return whenIdle(preloadVirtualPreview);
	}, [previewPreload]);
	const settings = useEditor((s) => s.settings);
	const showOutline = settings.outline && !extras.outline && mode !== "split";
	return (
		<>
			{toolbarItems.length && settings.toolbar && mode !== "preview" ? (
				<FormatToolbar items={toolbarItems} />
			) : null}
			<div className="fo-workspace">
				{showOutline ? <Outline /> : null}
				<main className="fo-stage">
					{mode === "wysiwyg" ? <WysiwygView /> : null}
					{mode === "split" || mode === "source" ? (
						<LazyBoundary
							part="source"
							kind="fill"
							onClose={() => store.setMode("wysiwyg")}
						>
							<SourceViews split={mode === "split"} />
						</LazyBoundary>
					) : null}
					{mode === "preview" ? <PreviewView /> : null}
				</main>
			</div>
		</>
	);
}

function splitGroups(items: HeaderItem[]) {
	const groups: HeaderItem[][] = [[]];
	for (const item of items) {
		if (item === "spacer") groups.push([]);
		else groups[groups.length - 1].push(item);
	}
	return groups;
}

function Header(props: {
	items: HeaderItem[];
	modes: ViewMode[];
	hasToolbar: boolean;
	emojiFont?: string;
	typography?: FolioOptions["typography"];
	theme: Theme;
	onTheme(theme: Theme): void;
	logo?: FolioOptions["logo"];
	onNew(): void;
	onHelp(): void;
}) {
	const { store, t, api, mac, options, extras } = useRuntime();
	const settings = useEditor((s) => s.settings);
	const mode = useEditor((s) => s.mode);
	const canUndo = useEditor((s) => s.canUndo);
	const canRedo = useEditor((s) => s.canRedo);
	// A string: the header re-renders only when the title text changes.
	const title = useEditor((state) => {
		// Subscribe to edits while reading the derived title from the index.
		void state.blocks;
		return store.getTitle() || t("untitled");
	});
	const mod = mac ? "⌘" : "Ctrl+";
	const [start] = props.items;
	const first = typeof start === "object" ? start.key : start;
	const groups = splitGroups(
		placeItems(
			props.items,
			useButtons(),
			({ in: { header, corner } }) =>
				header ?? (corner === "start" ? { before: first } : corner),
		),
	);

	const toggle = (
		key: "toolbar" | "outline" | "focusMode",
		label: string,
		Icon: typeof Icons.Toolbar,
		options: { className?: string; disabled?: boolean } = {},
	) => {
		const { className = "fo-hide-sm", disabled = false } = options;
		const on = settings[key] && !disabled;
		return (
			<button
				key={key}
				type="button"
				className={`fo-icon-btn ${className}${on ? " on" : ""}`}
				title={t(label)}
				aria-label={t(label)}
				aria-pressed={on}
				disabled={disabled}
				onClick={() => store.setSettings({ [key]: !settings[key] })}
			>
				<Icon size={17} />
			</button>
		);
	};

	/** Stays at the end when the others slide, where there is little room. */
	const stays = (item?: HeaderItem) =>
		typeof item === "object" &&
		(item as Partial<PluginButton>).in?.corner === true;

	const render = (item: HeaderItem, i: number): ReactNode => {
		if (typeof item === "object")
			return (
				<CustomButton key={item.key} item={item} keepFocus={stays(item)} />
			);
		switch (item) {
			case "|":
				return <span key={`sep${i}`} className="fo-sep" />;
			case "logo":
				if (props.logo === false) return null;
				return props.logo === undefined ? (
					<Icons.Logo key={item} size={20} className="fo-logo" />
				) : (
					<IconSlot key={item} icon={props.logo} className="fo-logo" />
				);
			case "title":
				return (
					<span key={item} className="fo-doc-title" title={title}>
						{title}
					</span>
				);
			case "mode":
				return props.modes.length > 1 ? (
					<ModeSwitch key={item} modes={props.modes} />
				) : null;
			case "undo":
				return options.readOnly ? null : (
					<button
						key={item}
						type="button"
						className="fo-icon-btn"
						title={`${t("help.undo")}  ${mod}Z`}
						aria-label={t("help.undo")}
						disabled={!canUndo}
						onClick={() => store.undo()}
					>
						<Icons.Undo size={17} />
					</button>
				);
			case "redo":
				return options.readOnly ? null : (
					<button
						key={item}
						type="button"
						className="fo-icon-btn"
						title={`${t("help.redo")}  ${mod}⇧Z`}
						aria-label={t("help.redo")}
						disabled={!canRedo}
						onClick={() => store.redo()}
					>
						<Icons.Redo size={17} />
					</button>
				);
			case "toolbar":
				return props.hasToolbar
					? toggle("toolbar", "settings.toolbar", Icons.Toolbar)
					: null;
			case "outline":
				// Where the page has no room for one, neither the button is shown.
				if (extras.outline) return null;
				return toggle("outline", "outline.toggle", Icons.Outline, {
					className: "fo-outline-toggle",
					disabled: mode === "split",
				});
			case "focus":
				return toggle("focusMode", "settings.focusMode", Icons.Focus);
			case "settings":
				return (
					<Popover
						key={item}
						button={<Icons.Sliders size={17} />}
						title={t("settings.title")}
					>
						{(close) => (
							<SettingsPanel
								onLeave={close}
								toolbar={props.hasToolbar}
								emojiFont={props.emojiFont}
								typography={props.typography}
							/>
						)}
					</Popover>
				);
			case "help":
				return (
					<button
						key={item}
						type="button"
						className="fo-icon-btn fo-hide-sm"
						title={`${t("help.title")}  ${mod}/`}
						aria-label={t("help.title")}
						onClick={props.onHelp}
					>
						<Icons.Keyboard size={17} />
					</button>
				);
			case "theme":
				return (
					<ThemeButton
						key={item}
						theme={props.theme}
						onChange={props.onTheme}
					/>
				);
			case "file":
				return (
					<FileMenu
						key={item}
						onNew={props.onNew}
						api={api}
						readOnly={options.readOnly}
					/>
				);
			case "history":
				return <HistoryButton key={item} />;
			default:
				return null;
		}
	};

	return (
		<header className="fo-topbar" data-groups={groups.length}>
			{groups.map((group, g) => (
				<div
					// biome-ignore lint/suspicious/noArrayIndexKey: groups are positional
					key={g}
					className={`fo-topbar-group${g === 0 ? " start" : g === groups.length - 1 ? " end" : " middle"}`}
					data-stay={stays(group[group.length - 1]) || undefined}
				>
					{group.map(render)}
				</div>
			))}
		</header>
	);
}

function FileMenu({
	onNew,
	api,
	readOnly,
}: {
	onNew(): void;
	api: FolioAPI;
	readOnly: boolean;
}) {
	const { t } = useRuntime();
	const entry = (
		key: string,
		icon: ReactNode,
		label: string,
		run: () => void,
		close: () => void,
	) => (
		<button
			key={key}
			type="button"
			className="fo-menu-item"
			onClick={() => {
				close();
				run();
			}}
		>
			<span className="fo-menu-icon">{icon}</span>
			<span className="fo-menu-label">{t(label)}</span>
		</button>
	);
	return (
		<Popover button={<Icons.Download size={17} />} title={t("file.title")}>
			{(close) => (
				<div className="fo-menu">
					{readOnly ? null : (
						<>
							{entry(
								"new",
								<Icons.FilePlus size={16} />,
								"file.new",
								onNew,
								close,
							)}
							{entry(
								"import",
								<Icons.Upload size={16} />,
								"file.import",
								api.openImport,
								close,
							)}
							<div className="fo-menu-sep" />
						</>
					)}
					{entry(
						"md",
						<Icons.Markdown size={16} />,
						"file.exportMd",
						() => api.download("md"),
						close,
					)}
					{entry(
						"html",
						<Icons.Code size={16} />,
						"file.exportHtml",
						() => api.download("html"),
						close,
					)}
					{entry(
						"copyAll",
						<Icons.Copy size={16} />,
						"file.copyAll",
						() => void api.copy(),
						close,
					)}
					{entry(
						"copy",
						<Icons.Copy size={16} />,
						"file.copyMd",
						() => void api.copy({ format: "markdown" }),
						close,
					)}
				</div>
			)}
		</Popover>
	);
}
