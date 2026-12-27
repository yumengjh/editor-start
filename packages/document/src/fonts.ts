/**
 * Fonts by the name people know them by. A document only has that name; which
 * family draws it depends on the system: 仿宋 is FangSong on Windows and
 * STFangsong on a Mac.
 */
export interface Font {
	/** What is stored. */
	name: string;
	en?: string;
	/** For Chinese; it has Latin letters too, others have no Chinese. */
	cjk?: true;
	/** The same font under its other names. */
	also?: readonly string[];
	/** Not the same, but the nearest where it is missing. */
	like?: readonly string[];
	generic: "serif" | "sans-serif" | "monospace";
}

export const FONTS: readonly Font[] = [
	{
		name: "宋体",
		en: "SimSun",
		cjk: true,
		also: ["SimSun", "NSimSun", "Songti SC", "STSong", "华文宋体"],
		like: [
			"Yue Song",
			"Noto Serif CJK SC",
			"Source Han Serif SC",
			"Noto Serif SC",
		],
		generic: "serif",
	},
	{
		name: "黑体",
		en: "SimHei",
		cjk: true,
		also: ["SimHei", "Heiti SC", "STHeiti", "华文黑体"],
		like: ["PingFang SC", "Noto Sans CJK SC", "Source Han Sans SC"],
		generic: "sans-serif",
	},
	{
		name: "仿宋",
		en: "FangSong",
		cjk: true,
		also: [
			"FangSong",
			"仿宋_GB2312",
			"FangSong_GB2312",
			"STFangsong",
			"华文仿宋",
		],
		like: ["Yue FangSong", "Zhuque Fangsong", "Songti SC", "Noto Serif CJK SC"],
		generic: "serif",
	},
	{
		name: "楷体",
		en: "KaiTi",
		cjk: true,
		also: ["KaiTi", "楷体_GB2312", "KaiTi_GB2312", "Kaiti SC", "STKaiti"],
		like: ["Yue Kai", "LXGW WenKai", "Songti SC", "Noto Serif CJK SC"],
		generic: "serif",
	},
	{
		name: "微软雅黑",
		en: "Microsoft YaHei",
		cjk: true,
		also: ["Microsoft YaHei"],
		like: ["PingFang SC", "Noto Sans CJK SC", "Source Han Sans SC"],
		generic: "sans-serif",
	},
	{
		name: "Times New Roman",
		like: ["Liberation Serif", "Tinos", "Times"],
		generic: "serif",
	},
	{
		name: "Arial",
		like: ["Liberation Sans", "Arimo", "Helvetica"],
		generic: "sans-serif",
	},
	{ name: "Calibri", like: ["Carlito"], generic: "sans-serif" },
	{ name: "Cambria", like: ["Caladea"], generic: "serif" },
	{ name: "Georgia", like: ["Gelasio"], generic: "serif" },
	{
		name: "Courier New",
		like: ["Liberation Mono", "Cousine", "Courier"],
		generic: "monospace",
	},
];

const byName = new Map(
	FONTS.flatMap((font) =>
		[font.name, ...(font.also ?? [])].map((name) => [name.toLowerCase(), font]),
	),
);
export const findFont = (name: string) => byName.get(name.toLowerCase());

/** Words that need no quotes in CSS: nothing else can be in a name. */
const NAME = /^[\p{L}_][\p{L}\p{N}_-]*(?: [\p{L}_][\p{L}\p{N}_-]*)*$/u;
const GENERIC = /^(?:serif|sans-serif|monospace|cursive|system-ui|inherit)$/i;
const CJK = /[\p{sc=Han}\p{sc=Hiragana}\p{sc=Katakana}\p{sc=Hangul}]/u;
const hasCjk = (name: string) => findFont(name)?.cjk ?? CJK.test(name);
const familiesOf = (font: Font) => [
	font.name,
	...(font.also ?? []),
	...(font.like ?? []),
];

const split = (value: string) =>
	value
		.replace(/var\(.*$/s, "")
		.split(",")
		.map((name) => name.trim().replace(/^(["'])(.*)\1$/, "$2"));

/** The one for Latin letters and the one for Chinese, of what is stored. */
export function fontParts(value: string | undefined): {
	latin?: string;
	cjk?: string;
} {
	const names = value ? split(value).filter((name) => NAME.test(name)) : [];
	return {
		latin: names.find((name) => !GENERIC.test(name) && !hasCjk(name)),
		cjk: names.find(hasCjk),
	};
}

/**
 * What is stored for a `font-family`: at most a Latin font, then a Chinese one.
 * `known`: only where the list begins with one of the fonts above, for what a
 * browser says about an element that may just have the page's own fonts.
 */
export function fontOf(css: string, known = false): string | undefined {
	const names = split(css);
	const out: string[] = [];
	for (let i = 0; i < names.length && out.length < 2; ) {
		const name = names[i];
		if (!name || !NAME.test(name) || GENERIC.test(name)) break;
		const font = findFont(name);
		if (!font && known) break;
		const cjk = hasCjk(name);
		if (out.length && !cjk) break;
		out.push(font?.name ?? name);
		if (cjk) break;
		// Past those that stand in for it.
		const same = new Set(font ? familiesOf(font) : []);
		for (i++; same.has(names[i]); ) i++;
	}
	return out.length ? out.join(", ") : undefined;
}

/**
 * The `font-family` that draws it here. A Latin font alone leaves Chinese in
 * the font it had, which a style or the page says in `--fo-cjk`.
 */
export function fontStack(value: string | undefined): string {
	const { latin, cjk } = fontParts(value);
	const main = cjk ?? latin;
	if (!main) return "";
	const names = [latin, cjk].flatMap((name) => {
		const font = name ? findFont(name) : undefined;
		return font ? familiesOf(font) : (name ?? []);
	});
	const generic = findFont(main)?.generic ?? "serif";
	return [...new Set(names), cjk ? generic : `var(--fo-cjk, ${generic})`].join(
		", ",
	);
}

/** As Word does it: a Chinese font is for all of the text, a Latin one only for Latin. */
export function mergeFont(
	old: string | undefined,
	chosen: string | undefined,
): string | undefined {
	const next = fontParts(chosen);
	if (!chosen || next.cjk) return chosen;
	const { cjk } = fontParts(old);
	return cjk ? `${next.latin}, ${cjk}` : next.latin;
}

const present = new Map<string, boolean>();

/** What a letter looks like in it, to tell a font from what stands in for it. */
function drawn(families: string, text: string) {
	const canvas = document.createElement("canvas");
	canvas.width = 80;
	canvas.height = 40;
	const context = canvas.getContext("2d", { willReadFrequently: true });
	if (!context) return "";
	context.font = `30px ${families}`;
	context.fillText(text, 2, 30);
	return context.getImageData(0, 0, 80, 40).data.join();
}

/** Whether this device has it. A document keeps the name in any case. */
export function hasFont(font: Font): boolean {
	let has = present.get(font.name);
	if (has === undefined) {
		const text = font.cjk ? "永国" : "Rag";
		const own = [font.name, ...(font.also ?? [])]
			.map((name) => `"${name}"`)
			.join();
		has = ["serif", "sans-serif"].some(
			(generic) => drawn(`${own}, ${generic}`, text) !== drawn(generic, text),
		);
		present.set(font.name, has);
	}
	return has;
}

/** Whether the page brings an open font for it: `@yumg/yuedoc-fonts`. */
function isBrought(font: Font) {
	for (const face of document.fonts)
		if (font.like?.includes(face.family.replace(/["']/g, ""))) return true;
	return false;
}

export interface FontChoice {
	/** What is stored. */
	name: string;
	label: string;
	/** For Chinese as well; the others are for Latin letters only. */
	cjk: boolean;
	/** Whether it can be drawn; if not, the nearest is shown instead. */
	here: boolean;
}

export const fontChoices = (locale: string): FontChoice[] =>
	FONTS.map((font) => ({
		name: font.name,
		label: locale.startsWith("zh") ? font.name : (font.en ?? font.name),
		cjk: Boolean(font.cjk),
		here: hasFont(font) || isBrought(font),
	}));

/** The font of some words, as a style that the editor does not have itself. */
export const fontStyle = {
	key: "x-font" as const,
	css: "font-family",
	read: fontOf,
	draw: fontStack,
	merge: (old: string | undefined, chosen: string) =>
		mergeFont(old, chosen) ?? chosen,
	title: "doc.font",
	reset: "doc.fonts.reset",
	choices: ({ locale }: { locale: string }) =>
		fontChoices(locale).map(({ name, label, cjk, here }) => ({
			value: name,
			label,
			group: cjk ? "doc.fonts.chinese" : "doc.fonts.western",
			note: here ? undefined : "doc.fonts.missing",
		})),
	current(value: string) {
		const { cjk, latin } = fontParts(value);
		return [cjk, latin].filter((name) => name !== undefined);
	},
	toolbar: { before: "fontSize" },
};
