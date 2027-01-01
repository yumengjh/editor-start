/**
 * The document as a Word file. What is worked out here is worked out by Word
 * there: headings have a numbered list, captions count themselves, references
 * and the contents are fields. No DOM: pictures are handed in.
 */
import type { Entry } from "./project";
import { entriesOf, spaced } from "./project";
import { labelOf, type Resolved } from "./resolve";
import type { Page } from "./setup";
import { STYLE_IDS, STYLES, type StyleId, styleOf } from "./styles";
import {
	type DocBlock,
	type DocumentProps,
	type Run,
	type StyleRule,
	textOf,
} from "./types";
import { zip } from "./zip";

export interface Picture {
	bytes: Uint8Array;
	type: "png" | "jpeg" | "gif";
	width: number;
	height: number;
}

export interface DocxInput {
	blocks: readonly DocBlock[];
	/** All lines of an indented paragraph move in, not only the first. */
	indentAll?: boolean;
	settings: DocumentProps;
	resolved: Resolved;
	page: Page;
	title: string;
	lost: string;
	/** "第 {{n}} 页 共 {{all}} 页"; empty for no footer. */
	footer: string;
	pictures: ReadonlyMap<string, Picture>;
	/** Where each heading is on paper, for the contents until Word counts itself. */
	pageOf(block: string): number | undefined;
	chinese: boolean;
	/** How high Word makes one line, in sizes of the letters. */
	oneLine: number;
}

export interface DocxOutput {
	bytes: Uint8Array<ArrayBuffer>;
	/** How many blocks of a type could not be taken along. */
	skipped: ReadonlyMap<string, number>;
}

const MM = 1440 / 25.4;
const mm = (value: number) => Math.round(value * MM);
/** CSS pixels to twentieths of a point, and to half points. */
const twips = (px: number) => Math.round(px * 15);
const halves = (px: number) => Math.max(2, Math.round(px * 1.5));

const xml = (text: string) =>
	text
		// XML has no way to say these at all.
		.replace(/[^\t\n\r\u0020-\uD7FF\uE000-\uFFFD\u{10000}-\u{10FFFF}]/gu, "")
		.replace(/&/g, "&amp;")
		.replace(/</g, "&lt;")
		.replace(/>/g, "&gt;")
		.replace(/"/g, "&quot;");

const HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const W =
	'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"';
const REL =
	"http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const TYPE = "application/vnd.openxmlformats-officedocument.wordprocessingml";

/** Word knows colors as six digits only. */
function color(value: unknown): string | undefined {
	if (typeof value !== "string") return undefined;
	const hex = value.match(/^#([\da-f]{3}|[\da-f]{6})(?:[\da-f]{2})?$/i)?.[1];
	if (hex)
		return (
			hex.length === 3 ? [...hex].map((c) => c + c).join("") : hex
		).toUpperCase();
	const rgb = value.match(/^rgba?\(\s*(\d+)[\s,]+(\d+)[\s,]+(\d+)/);
	return rgb
		?.slice(1, 4)
		.map((n) => Math.min(255, Number(n)).toString(16).padStart(2, "0"))
		.join("")
		.toUpperCase();
}

/* --------------------------------- pieces --------------------------------- */

function fonts(latin?: string, zh?: string) {
	const main = latin ?? zh;
	if (!main) return "";
	return `<w:rFonts w:ascii="${xml(main)}" w:hAnsi="${xml(main)}"${zh ? ` w:eastAsia="${xml(zh)}"` : ""} w:cs="${xml(main)}"/>`;
}

interface Look {
	latin?: string;
	zh?: string;
	bold?: boolean;
	italic?: boolean;
	strike?: boolean;
	underline?: boolean;
	color?: string;
	size?: number;
	shade?: string;
	style?: string;
}
/** In the order that the format asks for. */
function rPr(look: Look) {
	const { bold, italic, size } = look;
	const own = [
		look.style && `<w:rStyle w:val="${look.style}"/>`,
		fonts(look.latin, look.zh),
		bold !== undefined && `<w:b${bold ? "" : ' w:val="0"'}/>`,
		italic && "<w:i/>",
		look.strike && "<w:strike/>",
		look.color && `<w:color w:val="${look.color}"/>`,
		size && `<w:sz w:val="${halves(size)}"/><w:szCs w:val="${halves(size)}"/>`,
		look.underline && '<w:u w:val="single"/>',
		look.shade &&
			`<w:shd w:val="clear" w:color="auto" w:fill="${look.shade}"/>`,
	]
		.filter(Boolean)
		.join("");
	return own && `<w:rPr>${own}</w:rPr>`;
}

interface Para {
	style?: string;
	keepNext?: boolean;
	/** The list and the level; 0: in none. */
	list?: [id: number, level: number];
	/** Sides with a line, as they are written. */
	border?: string;
	shade?: string;
	before?: number;
	after?: number;
	line?: number;
	/** Twips, but the first line in hundredths of a letter of this size. */
	left?: number;
	letter?: number;
	hanging?: number;
	firstChars?: number;
	align?: string;
	section?: string;
}
function pPr(para: Para) {
	const { before, after, line, left, hanging, firstChars } = para;
	// Word counts letters; what does not know how goes by the length.
	const first = twips((Math.abs(firstChars ?? 0) / 100) * (para.letter ?? 16));
	const spacing = [
		before !== undefined && `w:before="${twips(before)}"`,
		after !== undefined && `w:after="${twips(after)}"`,
		line && `w:line="${Math.round(line * 240)}" w:lineRule="auto"`,
	].filter(Boolean);
	const indent = [
		left !== undefined && `w:left="${left}"`,
		hanging !== undefined && `w:hanging="${hanging}"`,
		firstChars !== undefined &&
			(firstChars < 0
				? `w:hangingChars="${-firstChars}" w:hanging="${first}"`
				: `w:firstLineChars="${firstChars}" w:firstLine="${first}"`),
	].filter(Boolean);
	const own = [
		para.style && `<w:pStyle w:val="${para.style}"/>`,
		para.keepNext && "<w:keepNext/>",
		para.list &&
			`<w:numPr><w:ilvl w:val="${para.list[1]}"/><w:numId w:val="${para.list[0]}"/></w:numPr>`,
		para.border && `<w:pBdr>${para.border}</w:pBdr>`,
		para.shade &&
			`<w:shd w:val="clear" w:color="auto" w:fill="${para.shade}"/>`,
		spacing.length && `<w:spacing ${spacing.join(" ")}/>`,
		indent.length && `<w:ind ${indent.join(" ")}/>`,
		para.align &&
			`<w:jc w:val="${para.align === "justify" ? "both" : para.align}"/>`,
		para.section,
	]
		.filter(Boolean)
		.join("");
	return own && `<w:pPr>${own}</w:pPr>`;
}
const p = (para: Para, inside = "") => `<w:p>${pPr(para)}${inside}</w:p>`;

const text = (value: string, look = "") =>
	value
		.split(/(\n|\t)/)
		.filter(Boolean)
		.map((part) =>
			part === "\n"
				? `<w:r>${look}<w:br/></w:r>`
				: part === "\t"
					? `<w:r>${look}<w:tab/></w:r>`
					: `<w:r>${look}<w:t xml:space="preserve">${xml(part)}</w:t></w:r>`,
		)
		.join("");

/** Something that Word works out, with what it says until then. */
const field = (code: string, shown: string, look = "") =>
	`<w:r>${look}<w:fldChar w:fldCharType="begin"/></w:r><w:r>${look}<w:instrText xml:space="preserve"> ${xml(code)} </w:instrText></w:r><w:r>${look}<w:fldChar w:fldCharType="separate"/></w:r>${text(shown, look)}<w:r>${look}<w:fldChar w:fldCharType="end"/></w:r>`;

const line = (side: string, shade = "auto", size = 4, space = 1) =>
	`<w:${side} w:val="single" w:sz="${size}" w:space="${space}" w:color="${shade}"/>`;

const noLine = (side: string) => `<w:${side} w:val="nil"/>`;

const MONO = "Consolas";

/* -------------------------------- the styles ------------------------------- */

const WORD_STYLE: Record<StyleId, [id: string, name: string]> = {
	body: ["Normal", "Normal"],
	heading1: ["Heading1", "heading 1"],
	heading2: ["Heading2", "heading 2"],
	heading3: ["Heading3", "heading 3"],
	title: ["Title", "Title"],
	subtitle: ["Subtitle", "Subtitle"],
	info: ["YdInfo", "Cover Line"],
	abstract: ["YdAbstract", "Abstract"],
};
/** What the pages show where a style says nothing. */
const USUAL: Partial<Record<StyleId, StyleRule>> = {
	body: { size: 16, lineHeight: 1.75, after: 6 },
	heading1: { size: 31, lineHeight: 1.3, before: 14, after: 6 },
	heading2: { size: 24, lineHeight: 1.3, before: 14, after: 6 },
	heading3: { size: 20, lineHeight: 1.3, before: 14, after: 6 },
};

function stylesXml(input: DocxInput, width: number) {
	const { styles = {}, numbering } = input.settings;
	const from = numbering?.from === 2 ? 2 : 1;
	const style = (
		id: string,
		name: string,
		para: Para,
		look: Look,
		more = "",
		extra = "",
	) => {
		const props = pPr(para).replace("</w:pPr>", `${extra}</w:pPr>`);
		return `<w:style w:type="paragraph"${id === "Normal" ? ' w:default="1"' : ""} w:styleId="${id}"><w:name w:val="${name}"/>${id === "Normal" ? "" : '<w:basedOn w:val="Normal"/>'}${more}<w:qFormat/>${props || (extra && `<w:pPr>${extra}</w:pPr>`)}${rPr(look)}</w:style>`;
	};
	const own = STYLE_IDS.map((id) => {
		const rule: StyleRule = { ...USUAL[id], ...STYLES[id], ...styles[id] };
		const [word, name] = WORD_STYLE[id];
		const level = id.startsWith("heading") ? Number(id.slice(-1)) : 0;
		const listed = Boolean(numbering?.headings) && level >= from;
		return style(
			word,
			name,
			{
				keepNext: level > 0 || undefined,
				list: listed ? [1, level - from] : undefined,
				before: rule.before ?? (id === "body" ? undefined : 0),
				after: rule.after,
				line: rule.lineHeight && rule.lineHeight / input.oneLine,
				letter: rule.size,
				firstChars:
					rule.firstLine !== undefined &&
					!["center", "right"].includes(rule.align ?? "")
						? Math.round(rule.firstLine * 100)
						: id === "body"
							? undefined
							: 0,
				align: rule.align ?? (id === "body" ? undefined : "left"),
			},
			{
				latin: rule.font?.latin,
				zh: rule.font?.zh,
				bold: id === "body" ? undefined : (rule.weight ?? 400) >= 600,
				italic: rule.italic,
				color: color(rule.color),
				size: rule.size,
			},
			id === "body" ? "" : '<w:next w:val="Normal"/>',
			level ? `<w:outlineLvl w:val="${level - 1}"/>` : "",
		);
	});
	const plain: Para = { before: 0, firstChars: 0, align: "left" };
	const toc = [1, 2, 3].map(
		(level) =>
			`<w:style w:type="paragraph" w:styleId="TOC${level}"><w:name w:val="toc ${level}"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:uiPriority w:val="39"/><w:pPr><w:tabs><w:tab w:val="right" w:leader="dot" w:pos="${width}"/></w:tabs><w:spacing w:before="0" w:after="60"/><w:ind w:left="${(level - 1) * 420}" w:firstLineChars="0" w:firstLine="0"/><w:jc w:val="left"/></w:pPr></w:style>`,
	);
	// Without a choice: what looks like the screen, and is there with Word.
	const latin = input.chinese ? "Arial" : "Calibri";
	return `${HEAD}<w:styles ${W}><w:docDefaults><w:rPrDefault><w:rPr>${fonts(latin, "微软雅黑")}<w:sz w:val="24"/><w:szCs w:val="24"/><w:lang w:val="en-US" w:eastAsia="zh-CN"/></w:rPr></w:rPrDefault><w:pPrDefault/></w:docDefaults>${own.join("")}${[
		4, 5, 6,
	]
		.map((level) =>
			style(
				`Heading${level}`,
				`heading ${level}`,
				{ ...plain, keepNext: true, before: 10, after: 4 },
				{ bold: true, size: 16 },
				'<w:next w:val="Normal"/>',
				`<w:outlineLvl w:val="${level - 1}"/>`,
			),
		)
		.join(
			"",
		)}${style("Caption", "caption", { ...plain, align: "center", after: 8, line: 1.2 }, {})}${style("YdCode", "Code", { ...plain, after: 8, line: 1.1, shade: "F5F5F7" }, { latin: MONO, size: 13 })}${style("YdQuote", "Quote Block", { ...plain, left: 240, border: line("left", "BFBFBF", 18, 8) }, { color: "595959" })}${style("Header", "header", { ...plain, align: "center", after: 0, line: 1, border: line("bottom", "A6A6A6") }, { size: 12 })}${style("Footer", "footer", { ...plain, align: "center", after: 0, line: 1 }, { size: 12 })}${toc.join("")}<w:style w:type="character" w:styleId="Hyperlink"><w:name w:val="Hyperlink"/><w:rPr><w:color w:val="0563C1"/><w:u w:val="single"/></w:rPr></w:style></w:styles>`;
}

function numberingXml(input: DocxInput, starts: number[]) {
	const { numbering = {} } = input.settings;
	const from = numbering.from === 2 ? 2 : 1;
	const { format } = numbering;
	const levels = Array.from({ length: 9 }, (_, i) => {
		const deep = Array.from({ length: i + 1 }, (_, k) => `%${k + 1}`).join(".");
		const count = `%${i + 1}`;
		const inChinese =
			(format === "chinese" && i < 2) || (format === "chapter" && i === 0);
		const said =
			format === "chinese"
				? ([`${count}、`, `（${count}）`, `${count}.`][i] ?? `（${count}）`)
				: format === "chapter" && i === 0
					? `第${count}章`
					: deep;
		const heading = from + i;
		return `<w:lvl w:ilvl="${i}"><w:start w:val="1"/><w:numFmt w:val="${inChinese ? "chineseCounting" : "decimal"}"/>${heading <= 3 ? `<w:pStyle w:val="Heading${heading}"/>` : ""}${format === "chapter" && i ? "<w:isLgl/>" : ""}<w:suff w:val="${/[、）]$/.test(said) ? "nothing" : "space"}"/><w:lvlText w:val="${said}"/><w:lvlJc w:val="left"/><w:pPr><w:ind w:left="0" w:firstLine="0"/></w:pPr></w:lvl>`;
	});
	const list = (id: number, one: (level: number) => [string, string]) =>
		`<w:abstractNum w:abstractNumId="${id}"><w:multiLevelType w:val="hybridMultilevel"/>${Array.from(
			{ length: 9 },
			(_, i) => {
				const [kind, said] = one(i);
				return `<w:lvl w:ilvl="${i}"><w:start w:val="1"/><w:numFmt w:val="${kind}"/><w:lvlText w:val="${said}"/><w:lvlJc w:val="left"/><w:pPr><w:ind w:left="${(i + 1) * 420}" w:hanging="420"/></w:pPr></w:lvl>`;
			},
		).join("")}</w:abstractNum>`;
	return `${HEAD}<w:numbering ${W}><w:abstractNum w:abstractNumId="0"><w:multiLevelType w:val="multilevel"/>${levels.join("")}</w:abstractNum>${list(1, (i) => ["bullet", "•◦▪"[i % 3]])}${list(2, (i) => ["decimal", `%${i + 1}.`])}<w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num><w:num w:numId="2"><w:abstractNumId w:val="1"/></w:num>${starts
		.map(
			(start, i) =>
				`<w:num w:numId="${i + 3}"><w:abstractNumId w:val="2"/><w:lvlOverride w:ilvl="0"><w:startOverride w:val="${start}"/></w:lvlOverride></w:num>`,
		)
		.join("")}</w:numbering>`;
}

/* -------------------------------- the document ----------------------------- */

export function toDocx(input: DocxInput): DocxOutput {
	const { settings, resolved, page, pictures } = input;
	const { numbering = {} } = settings;
	const from = numbering.from === 2 ? 2 : 1;
	const width = mm(page.width - 2 * page.side);
	const skipped = new Map<string, number>();
	const files: Record<string, string | Uint8Array> = {};
	const links: string[] = [];
	const link = (kind: string, target: string, external = false) => {
		links.push(
			`<Relationship Id="rId${links.length + 1}" Type="${REL}/${kind}" Target="${xml(target)}"${external ? ' TargetMode="External"' : ""}/>`,
		);
		return `rId${links.length}`;
	};
	link("styles", "styles.xml");
	link("numbering", "numbering.xml");
	link("settings", "settings.xml");

	/** Names that fields and links find their target by. */
	const marks = new Map(
		resolved.targets.map(({ block }, i) => [block, `_Ref${1000 + i}`]),
	);
	const byBlock = new Map(resolved.targets.map((each) => [each.block, each]));
	let markId = 0;
	const marked = (block: string, inside: string) => {
		const name = marks.get(block);
		if (!name) return inside;
		markId++;
		return `<w:bookmarkStart w:id="${markId}" w:name="${name}"/>${inside}<w:bookmarkEnd w:id="${markId}"/>`;
	};

	const lookOf = (run: Run, base: Look = {}): Look => {
		const m = run.marks ?? {};
		const names = String(m["x-font"] ?? "")
			.split(",")
			.map((name) => name.trim())
			.filter(Boolean);
		const zh = names.find((name) => /\p{sc=Han}/u.test(name));
		const latin = names.find((name) => name !== zh);
		const size = Number.parseFloat(String(m.size ?? ""));
		return {
			...base,
			...(m.code ? { latin: MONO, shade: "F2F2F4" } : {}),
			...(names.length ? { latin: latin ?? zh, zh } : {}),
			// Word only knows bold or not.
			...(m.bold || Number(m.weight) >= 600 ? { bold: true } : {}),
			...(m.italic ? { italic: true } : {}),
			...(m.strike ? { strike: true } : {}),
			...(m.underline ? { underline: true } : {}),
			...(color(m.color) ? { color: color(m.color) } : {}),
			...(color(m.bg) ? { shade: color(m.bg) } : {}),
			...(size ? { size } : {}),
		};
	};

	const reference = (label: string, look: string) => {
		const target = resolved.byLabel.get(label);
		if (!target) return text(input.lost, look);
		const name = marks.get(target.block);
		const own = resolved.numbers.get(target.block);
		if (target.kind !== "heading")
			return field(`REF ${name} \\h`, target.text, look);
		if (!own) return field(`REF ${name} \\h`, target.text, look);
		const at = appendix.has(target.block) ? -1 : target.text.indexOf(own);
		// The number is Word's, the words around it are not.
		if (at < 0)
			return `<w:hyperlink w:anchor="${name}">${text(target.text, look)}</w:hyperlink>`;
		// One link around it all: read back, it is one reference again.
		return `<w:hyperlink w:anchor="${name}">${text(target.text.slice(0, at), look)}${field(`REF ${name} \\n \\h`, own, look)}${text(target.text.slice(at + own.length), look)}</w:hyperlink>`;
	};

	const inline = (runs: Run[] | undefined, base?: Look) =>
		(runs ?? [])
			.map((run) => {
				const label = labelOf(run.marks?.link);
				const look = lookOf(run, base);
				if (label !== undefined) return reference(label, rPr(look));
				const href = run.marks?.link;
				if (typeof href === "string" && /^(?:https?:|mailto:)/i.test(href))
					return `<w:hyperlink r:id="${link("hyperlink", href, true)}">${text(run.text, rPr({ ...look, style: "Hyperlink" }))}</w:hyperlink>`;
				return text(run.text, rPr(look));
			})
			.join("");

	/** From an appendix on, headings have letters, which the list does not count. */
	const appendix = new Set<string>();
	{
		let inside = false;
		for (const block of input.blocks) {
			if (block.type !== "heading") continue;
			const level = Number(block.props.level) || 1;
			if (level === from && block.props.number === "appendix") inside = true;
			if (inside && level >= from) appendix.add(block.id);
		}
	}

	const direct = ({ props }: DocBlock): Para => ({
		...(["left", "center", "right", "justify"].includes(props.align)
			? { align: props.align }
			: {}),
		...(Number(props.lineHeight)
			? { line: Number(props.lineHeight) / input.oneLine }
			: {}),
		// Words in the middle are in the middle, not two letters beside it.
		...(["center", "right"].includes(props.align) ? { firstChars: 0 } : {}),
	});

	/** A paragraph moves in its first line, or all of it: as in the editor. */
	const movedIn = (block: DocBlock, id: StyleId, indent: number): Para => {
		if (!indent) return {};
		if (input.indentAll || ["center", "right"].includes(block.props.align))
			return { left: indent * 480 };
		const rule = { ...STYLES[id], ...settings.styles?.[id] };
		return {
			firstChars: Math.round(((rule.firstLine ?? 0) + indent * 2) * 100),
			letter: rule.size,
		};
	};

	const heading = (block: DocBlock) => {
		const level = Math.min(6, Math.max(1, Number(block.props.level) || 1));
		const own = resolved.numbers.get(block.id);
		const byHand = appendix.has(block.id) && own;
		// Levels four to six have a style, but not a place in it.
		const listed = Boolean(numbering.headings && own && !byHand);
		return p(
			{
				style: `Heading${level}`,
				...direct(block),
				...(numbering.headings && level >= from && !listed
					? { list: [0, 0] }
					: listed && level > 3
						? { list: [1, level - from] }
						: {}),
			},
			marked(
				block.id,
				(byHand ? text(spaced(own)) : "") + inline(block.content),
			),
		);
	};

	const caption = (block: DocBlock) => {
		const said = byBlock.get(block.id)?.text ?? "";
		const [, name = "", chapter = "", count = "1"] =
			said.match(/^(.*?)(?:([\dA-Z]+)-)?(\d+)$/) ?? [];
		const counted = numbering.headings && chapter;
		const live =
			counted && !numbering.format && !/[A-Z]/.test(chapter)
				? field(`STYLEREF ${from} \\s`, chapter)
				: text(chapter);
		const number = `${text(name)}${counted ? live + text("-") : ""}${field(`SEQ ${name.trim() || "Figure"} \\* ARABIC${counted ? ` \\s ${from}` : ""}`, count)}`;
		return p(
			{ style: "Caption", keepNext: block.props.kind === "table" || undefined },
			marked(block.id, number) + text("\u2002") + inline(block.content),
		);
	};

	const contents = (block: DocBlock) => {
		const entries: Entry[] = entriesOf(resolved, block);
		const depth = Math.min(6, Number(block.props.depth) || 3);
		if (!entries.length) return p({});
		const start = `<w:r><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:instrText xml:space="preserve"> TOC \\o "1-${depth}" \\h \\z \\u </w:instrText></w:r><w:r><w:fldChar w:fldCharType="separate"/></w:r>`;
		return entries
			.map(({ level, number, text: title, block: to }, i) => {
				const at = input.pageOf(to);
				const name = marks.get(to);
				return p(
					{ style: `TOC${Math.min(3, level + 1)}` },
					`${i ? "" : start}<w:hyperlink w:anchor="${name}" w:history="1">${text(`${number ? spaced(number) : ""}${title}\t`)}${field(`PAGEREF ${name} \\h`, at === undefined ? "" : String(at))}</w:hyperlink>${i === entries.length - 1 ? '<w:r><w:fldChar w:fldCharType="end"/></w:r>' : ""}`,
				);
			})
			.join("");
	};

	let drawn = 0;
	const media = new Map<Picture, string>();
	const picture = (block: DocBlock, room: number) => {
		const found = pictures.get(String(block.props.src));
		const about = String(block.props.caption ?? block.props.alt ?? "");
		if (!found) {
			skipped.set("image", (skipped.get("image") ?? 0) + 1);
			return p({ align: "center", firstChars: 0 }, text(`[${about || "?"}]`));
		}
		let id = media.get(found);
		if (!id) {
			const name = `media/image${media.size + 1}.${found.type}`;
			files[`word/${name}`] = found.bytes;
			id = link("image", name);
			media.set(found, id);
		}
		const most = (room / 15) * (Number(block.props.width) || 100) * 0.01;
		const tall = (page.height - 2 * page.top) * (96 / 25.4) - 60;
		const scale = Math.min(
			block.props.width ? most / found.width : Math.min(1, most / found.width),
			tall / found.height,
		);
		const cx = Math.round(found.width * scale * 9525);
		const cy = Math.round(found.height * scale * 9525);
		drawn++;
		const drawing = `<w:r><w:drawing><wp:inline xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" distT="0" distB="0" distL="0" distR="0"><wp:extent cx="${cx}" cy="${cy}"/><wp:docPr id="${drawn}" name="Picture ${drawn}" descr="${xml(about)}"/><a:graphic xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:nvPicPr><pic:cNvPr id="${drawn}" name="Picture ${drawn}"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip r:embed="${id}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill><pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r>`;
		const next = input.blocks[input.blocks.indexOf(block) + 1];
		return (
			p(
				{
					// A fixed height of lines would cut the picture off.
					line: 1,
					firstChars: 0,
					align: block.props.align ?? "center",
					keepNext: next?.type === "caption" || Boolean(about) || undefined,
				},
				drawing,
			) + (about ? p({ style: "Caption" }, text(about)) : "")
		);
	};

	const table = (block: DocBlock, room: number) => {
		const rows: Run[][][] = Array.isArray(block.props.rows)
			? block.props.rows
			: [];
		const columns = Math.max(1, ...rows.map((row) => row.length));
		const each = Math.floor(room / columns);
		type Area = { row: number; col: number; rows: number; cols: number };
		const areas = (value: unknown): (Area & { color?: string })[] =>
			Array.isArray(value) ? value : [];
		const over = (area: Area, r: number, c: number) =>
			r >= area.row &&
			r < area.row + area.rows &&
			c >= area.col &&
			c < area.col + area.cols;
		const merges = areas(block.props.merges).filter(
			({ rows, cols }) => rows * cols > 1,
		);
		const fillOf = (r: number, c: number) =>
			color(
				areas(block.props.fills)
					.filter((area) => over(area, r, c))
					.at(-1)?.color,
			) ??
			((block.props.headerRow && r === 0) ||
			(block.props.headerColumn && c === 0)
				? "F2F2F4"
				: undefined);
		const body = rows.map((row, r) => {
			const cells: string[] = [];
			for (let c = 0; c < columns; c++) {
				const area = merges.find((one) => over(one, r, c));
				if (area && c !== area.col) continue;
				const span = area?.cols ?? 1;
				const covered = area && r !== area.row;
				const fill = fillOf(r, c);
				const align = r === 0 ? "center" : block.props.align?.[c];
				cells.push(
					`<w:tc><w:tcPr><w:tcW w:w="${each * span}" w:type="dxa"/>${span > 1 ? `<w:gridSpan w:val="${span}"/>` : ""}${area && area.rows > 1 ? `<w:vMerge${covered ? "" : ' w:val="restart"'}/>` : ""}${fill ? `<w:shd w:val="clear" w:color="auto" w:fill="${fill}"/>` : ""}<w:vAlign w:val="center"/></w:tcPr>${p(
						{
							before: 2,
							after: 2,
							line: 1.2,
							firstChars: 0,
							align: align ?? "left",
						},
						covered
							? ""
							: inline(row[c], { size: 16, ...(r === 0 && { bold: true }) }),
					)}</w:tc>`,
				);
			}
			return `<w:tr><w:trPr><w:cantSplit/>${r === 0 ? "<w:tblHeader/>" : ""}</w:trPr>${cells.join("")}</w:tr>`;
		});
		return `<w:tbl><w:tblPr><w:tblW w:w="${each * columns}" w:type="dxa"/><w:jc w:val="center"/><w:tblBorders>${(
			[
				["top", "endBorders"],
				["left", "sideBorders"],
				["bottom", "endBorders"],
				["right", "sideBorders"],
				["insideH", "innerBorders"],
				["insideV", "innerBorders"],
			] as const
		)
			.map(([side, option]) =>
				block.props[option] === false
					? noLine(side)
					: line(side, "404040", 4, 0),
			)
			.join(
				"",
			)}</w:tblBorders><w:tblLayout w:type="fixed"/><w:tblCellMar><w:left w:w="100" w:type="dxa"/><w:right w:w="100" w:type="dxa"/></w:tblCellMar></w:tblPr><w:tblGrid>${`<w:gridCol w:w="${each}"/>`.repeat(columns)}</w:tblGrid>${body.join("")}</w:tbl>`;
	};

	/** Each numbered list that begins anew has its own, from its own number. */
	const starts: number[] = [];
	let counting = false;
	const like = {
		size: settings.styles?.body?.size,
	};
	const write = (block: DocBlock, room: number): string => {
		const { type, props } = block;
		const indent = Math.min(8, Math.max(0, Number(props.indent) || 0));
		if (type !== "numbered" && !(LISTS.has(type) && indent)) counting = false;
		switch (type) {
			case "heading":
				return heading(block);
			case "caption":
				return caption(block);
			case "toc":
				return contents(block);
			case "image":
				return picture(block, room);
			case "table":
				return table(block, room);
			case "paragraph": {
				const id = styleOf(block) ?? "body";
				return p(
					{
						style: id === "body" ? undefined : WORD_STYLE[id][0],
						// A small heading, written as one bold line.
						keepNext:
							(id === "body" &&
								Boolean(block.content?.length) &&
								textOf(block).length <= 40 &&
								block.content?.every(({ marks }) => marks?.bold)) ||
							undefined,
						...movedIn(block, id, indent),
						...direct(block),
					},
					inline(block.content),
				);
			}
			case "bulleted":
				return p(
					{ list: [2, indent], ...listed, ...direct(block) },
					inline(block.content),
				);
			case "numbered":
				if (!counting) starts.push(Number(props.start) || 1);
				counting = true;
				return p(
					{ list: [starts.length + 2, indent], ...listed, ...direct(block) },
					inline(block.content),
				);
			case "todo":
				return p(
					{
						firstChars: undefined,
						left: 420 * (indent + 1),
						hanging: 420,
						...direct(block),
					},
					text(`${props.checked ? "☑" : "☐"}\t`, rPr(like)) +
						inline(block.content),
				);
			case "quote":
				return p({ style: "YdQuote", ...direct(block) }, inline(block.content));
			case "callout":
				return p(
					{ shade: "EFF5FF", firstChars: 0, ...direct(block) },
					inline(block.content),
				);
			case "code":
				return p({ style: "YdCode" }, text(String(props.code ?? "")));
			case "divider":
				return p({
					border: line("bottom", "404040"),
					firstChars: 0,
					line: 1,
					after: 8,
				});
			case "attachment":
				return p({}, text(String(props.name || props.src || "")));
			case "document":
				return "";
			default:
				skipped.set(type, (skipped.get(type) ?? 0) + 1);
				return block.content ? p({}, inline(block.content)) : "";
		}
	};
	const listed: Para = { after: 0 };

	/* ----------------------------- pages and frames --------------------------- */

	const inFrame = width - 240;
	/** The chapter's title in a row, what it says in the next: Word cuts both. */
	const frame = (blocks: DocBlock[]) => {
		const rows: string[] = [];
		let now: string[] = [];
		const cell = (inside: string) =>
			rows.push(
				`<w:tr><w:tc><w:tcPr><w:tcW w:w="${width}" w:type="dxa"/></w:tcPr>${inside}</w:tc></w:tr>`,
			);
		const flush = () => {
			const inside = now.join("");
			// A cell has to end with a paragraph.
			if (inside)
				cell(
					inside.endsWith("</w:tbl>")
						? inside + p({ after: 0, line: 1 })
						: inside,
				);
			now = [];
		};
		for (const block of blocks) {
			const made = write(block, inFrame);
			if (block.type === "heading" && Number(block.props.level) === 1) {
				flush();
				cell(
					made
						.replace("</w:pPr>", '<w:jc w:val="center"/></w:pPr>')
						.replace(/<w:jc w:val="\w+"\/>(?=<w:jc)/, ""),
				);
			} else now.push(made);
		}
		flush();
		if (!rows.length) return "";
		return `<w:tbl><w:tblPr><w:tblW w:w="${width}" w:type="dxa"/><w:tblBorders>${["top", "left", "bottom", "right", "insideH"].map((side) => line(side, "404040", 4, 0)).join("")}</w:tblBorders><w:tblLayout w:type="fixed"/><w:tblCellMar><w:left w:w="120" w:type="dxa"/><w:right w:w="120" w:type="dxa"/></w:tblCellMar></w:tblPr><w:tblGrid><w:gridCol w:w="${width}"/></w:tblGrid>${rows.join("")}</w:tbl>`;
	};

	const numbered = input.blocks.some(
		(block) => block.type === "pagebreak" && block.props.numbers,
	);
	let header = "";
	let footer = "";
	if (page.header && input.title) {
		files["word/header1.xml"] =
			`${HEAD}<w:hdr ${W}>${p({ style: "Header" }, text(input.title))}</w:hdr>`;
		header = `<w:headerReference w:type="default" r:id="${link("header", "header1.xml")}"/>`;
	}
	if (input.footer) {
		const said = input.footer
			.split(/(\{\{\w+\}\})/)
			.map((part) =>
				part === "{{n}}"
					? field("PAGE", "1")
					: part === "{{all}}"
						? field("SECTIONPAGES", "1")
						: text(part),
			)
			.join("");
		files["word/footer1.xml"] =
			`${HEAD}<w:ftr ${W}>${p({ style: "Footer" }, said)}</w:ftr>`;
		footer = `<w:footerReference w:type="default" r:id="${link("footer", "footer1.xml")}"/>`;
	}
	if (numbered) {
		// A section without its own has that of the one before; the first has none.
		for (const [kind, tag] of [
			["header", "hdr"],
			["footer", "ftr"],
		])
			files[`word/${kind}0.xml`] = `${HEAD}<w:${tag} ${W}>${p({})}</w:${tag}>`;
	}
	const bare = numbered
		? `<w:headerReference w:type="default" r:id="${link("header", "header0.xml")}"/><w:footerReference w:type="default" r:id="${link("footer", "footer0.xml")}"/>`
		: "";
	const section = (counted: boolean) =>
		`<w:sectPr>${counted ? header + footer : bare}<w:type w:val="nextPage"/><w:pgSz w:w="${mm(page.width)}" w:h="${mm(page.height)}"${page.landscape ? ' w:orient="landscape"' : ""}/><w:pgMar w:top="${mm(page.top)}" w:right="${mm(page.side)}" w:bottom="${mm(page.top)}" w:left="${mm(page.side)}" w:header="${mm(page.top / 2)}" w:footer="${mm(page.top / 2)}" w:gutter="0"/>${counted && numbered ? '<w:pgNumType w:start="1"/>' : ""}</w:sectPr>`;

	const out: string[] = [];
	let counted = !numbered;
	let part: DocBlock[] = [];
	const flush = () => {
		if (counted && page.frame) out.push(frame(part));
		else out.push(...part.map((block) => write(block, width)));
		part = [];
	};
	for (const block of input.blocks) {
		if (block.type !== "pagebreak") {
			part.push(block);
			continue;
		}
		flush();
		if (block.props.numbers) {
			out.push(p({ after: 0, line: 1, section: section(counted) }));
			counted = true;
		} else
			out.push(p({ after: 0, line: 1 }, '<w:r><w:br w:type="page"/></w:r>'));
	}
	flush();
	// A table cannot be the last thing.
	if (out.at(-1)?.endsWith("</w:tbl>") || !out.length)
		out.push(p({ after: 0, line: 1 }));

	const kinds = new Set([...media.keys()].map(({ type }) => type));
	const parts = Object.keys(files).flatMap(
		(path) => path.match(/^word\/((?:header|footer)\d)\.xml$/)?.[1] ?? [],
	);
	files["word/document.xml"] =
		`${HEAD}<w:document ${W}><w:body>${out.join("")}${section(counted)}</w:body></w:document>`;
	files["word/styles.xml"] = stylesXml(input, width);
	files["word/numbering.xml"] = numberingXml(input, starts);
	files["word/settings.xml"] =
		`${HEAD}<w:settings ${W}><w:characterSpacingControl w:val="compressPunctuation"/><w:compat><w:compatSetting w:name="compatibilityMode" w:uri="http://schemas.microsoft.com/office/word" w:val="15"/></w:compat></w:settings>`;
	files["word/_rels/document.xml.rels"] =
		`${HEAD}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${links.join("")}</Relationships>`;
	return {
		skipped,
		bytes: zip({
			"[Content_Types].xml": `${HEAD}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>${[...kinds].map((kind) => `<Default Extension="${kind}" ContentType="image/${kind}"/>`).join("")}<Override PartName="/word/document.xml" ContentType="${TYPE}.document.main+xml"/>${["styles", "numbering", "settings"].map((name) => `<Override PartName="/word/${name}.xml" ContentType="${TYPE}.${name}+xml"/>`).join("")}${parts.map((name) => `<Override PartName="/word/${name}.xml" ContentType="${TYPE}.${name.slice(0, -1)}+xml"/>`).join("")}</Types>`,
			"_rels/.rels": `${HEAD}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${REL}/officeDocument" Target="word/document.xml"/></Relationships>`,
			...files,
		}),
	};
}
const LISTS = new Set(["bulleted", "numbered", "todo"]);
