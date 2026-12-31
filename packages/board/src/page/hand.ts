/**
 * What is drawn by hand around or under words, and goes where they go: a style
 * of text of `@yumg/yueditor`, by its shape. All of it is in the style of the
 * words, so that it needs no stylesheet and looks the same in the editor, in a
 * preview and on a server.
 */

export const HAND_KINDS = ["circle", "underline", "wavy", "highlight"] as const;
export type HandKind = (typeof HAND_KINDS)[number];

/** Seen on white and on black. */
export const HAND_COLORS = {
	red: "#ff3b30",
	orange: "#ff9500",
	yellow: "#ffcc00",
	green: "#34c759",
	blue: "#0a84ff",
	purple: "#af52de",
} as const;
export type HandColor = keyof typeof HAND_COLORS;

const usualColor = (kind: HandKind): HandColor =>
	kind === "highlight" ? "yellow" : "red";

const isKind = (word: string): word is HandKind =>
	HAND_KINDS.some((kind) => kind === word);
const isColor = (word: string): word is HandColor =>
	Object.keys(HAND_COLORS).includes(word);

/** `circle blue`, in this order and with a color; undefined for anything else. */
export function readHand(
	value: string,
): { kind: HandKind; color: HandColor } | undefined {
	const words = value.trim().toLowerCase().split(/\s+/);
	const [kind, color = isKind(kind) ? usualColor(kind) : ""] = words;
	return words.length <= 2 && isKind(kind) && isColor(color)
		? { kind, color }
		: undefined;
}

/** `stretched` to the size of the words; a line keeps its thickness. */
function picture(box: string, drawn: string, stretched = true) {
	const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${box}"${stretched ? ' preserveAspectRatio="none"' : ""}>${drawn}</svg>`;
	return `url(data:image/svg+xml,${encodeURIComponent(svg)})`;
}
const line = (d: string, color: string, width: number) =>
	`<path d="${d}" fill="none" stroke="${color}" stroke-width="${width}" stroke-linecap="round" stroke-linejoin="round" vector-effect="non-scaling-stroke"/>`;

const cached = new Map<string, Record<string, string>>();

/** All is behind the text and takes next to no room, so that no line moves. */
export function drawHand(value: string): Record<string, string> {
	const hand = readHand(value);
	if (!hand) return {};
	let css = cached.get(value);
	if (css) return css;
	const color = HAND_COLORS[hand.color];
	const once = { "background-repeat": "no-repeat" };
	const DRAWN: Record<HandKind, () => Record<string, string>> = {
		// Round once and a little on, as a pen does. Not an ellipse: one that is long
		// goes through the first and the last letter.
		circle: () => ({
			"background-image": picture(
				"100 100",
				line(
					"M66 7C42 3 12 5 5 27-1 52 4 80 14 90 28 96 74 96 87 89 98 77 97 37 90 19 82 5 52 4 24 11",
					color,
					2,
				),
			),
			"background-size": "100% 100%",
			...once,
			padding: "0.2em 0.4em",
			margin: "0 -0.1em",
		}),
		underline: () => ({
			"background-image": picture(
				"100 10",
				line("M1 6C22 3 44 3 62 5S90 6 99 3", color, 2),
			),
			"background-size": "100% 0.32em",
			"background-position": "0 100%",
			...once,
			"padding-bottom": "0.16em",
		}),
		wavy: () => ({
			"background-image": picture(
				"20 10",
				line("M0 5C3.4 1 6.6 1 10 5S16.6 9 20 5", color, 1.6),
			),
			"background-size": "0.8em 0.4em",
			"background-position": "0 100%",
			"background-repeat": "repeat-x",
			"padding-bottom": "0.2em",
		}),
		highlight: () => ({
			"background-image": picture(
				"100 100",
				`<path d="M1 16C30 10 66 13 99 8L98 90C70 93 34 90 2 95Z" fill="${color}" fill-opacity=".42"/>`,
			),
			"background-size": "100% 100%",
			...once,
			padding: "0.05em 0.15em",
			margin: "0 -0.15em",
		}),
	};
	css = {
		...DRAWN[hand.kind](),
		// Each line of them has its own.
		"-webkit-box-decoration-break": "clone",
		"box-decoration-break": "clone",
	};
	cached.set(value, css);
	return css;
}

const NAMES = `${HAND_KINDS.map((kind) => `\`${kind}\``).join(", ")}`;

export const handStyle = {
	key: "x-hand" as const,
	css: "--hand",
	read(value: string) {
		const hand = readHand(value);
		return hand && `${hand.kind} ${hand.color}`;
	},
	draw: drawHand,
	joined: true as const,
	tool: {
		name: "by_hand",
		schema: {
			type: "string" as const,
			minLength: 1,
			maxLength: 30,
			description: `Of words: drawn on them as with a pen, ${NAMES}, with one of ${Object.keys(HAND_COLORS).join(", ")} where another color than usual is asked for, such as \`circle blue\`; or \`none\`. For a few words, not whole paragraphs.`,
		},
		read(said: unknown): { value: string | null } | string {
			const text = String(said).trim();
			if (text.toLowerCase() === "none") return { value: null };
			const value = handStyle.read(text);
			return value
				? { value }
				: `There is no \`by_hand\` ${JSON.stringify(text)}. It is ${NAMES}, then a color: ${Object.keys(HAND_COLORS).join(", ")}; or \`none\`.`;
		},
	},
};

/** What people choose from on a phone: a few of each, not every color. */
const OFFERED: Record<HandKind, readonly HandColor[]> = {
	circle: ["red", "blue", "green"],
	underline: ["red", "blue", "green"],
	wavy: ["red", "blue", "green"],
	highlight: ["yellow", "green", "blue", "red"],
};

/** The letters are the same in all of them, smaller in a ring. */
const LETTERS =
	'<circle cx="7.6" cy="9.8" r="3"/><path d="M10.6 6.8v6M13.6 3.8v9"/><circle cx="16.6" cy="9.8" r="3"/>';
/** Two letters with the mark on them, in its color. */
export function handIcon(value: string) {
	const { kind, color } = readHand(value) ?? { kind: "wavy", color: "blue" };
	const pen = (d: string, width: number) =>
		`<path d="${d}" stroke="${HAND_COLORS[color]}" stroke-width="${width}"/>`;
	const DRAWN: Record<HandKind, () => string> = {
		wavy: () =>
			LETTERS +
			pen(
				"M3.5 18.7c1.4-2.6 2.8-2.6 4.25 0s2.85 2.6 4.25 0 2.85-2.6 4.25 0 2.85 2.6 4.25 0",
				2,
			),
		underline: () => LETTERS + pen("M3.4 19C8.6 17.4 14.4 17.2 20.6 18.2", 2.2),
		circle: () =>
			`<g transform="translate(3.1 5.2) scale(.74)" stroke-width="2.1">${LETTERS}</g>${pen(
				"M15.6 4C8.4 2.6 1.7 5.6 1.7 12.2S8 20.8 13.6 20.2 22.4 16.4 22.3 11.6 17 3.9 9.2 5.2",
				1.9,
			)}`,
		highlight: () =>
			`<path d="M2.2 5.6C8.4 4 15.4 4.6 22 3.8L21.6 19C15.2 20 8.8 19.2 2.6 20.2Z" fill="${HAND_COLORS[color]}" fill-opacity=".5" stroke="none"/><g transform="translate(0 3.4)">${LETTERS}</g>`,
	};
	return `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${DRAWN[kind]()}</svg>`;
}

/** `texts`: the message keys start with it. */
export const handMenu = (texts: string, toolbar: boolean | object) => ({
	...handStyle,
	title: `${texts}.hand.title`,
	reset: `${texts}.hand.none`,
	choices: () =>
		HAND_KINDS.flatMap((kind) =>
			OFFERED[kind].map((color) => ({
				value: `${kind} ${color}`,
				label: `${texts}.hand.${kind}_${color}`,
			})),
		),
	palette: {
		usual: "wavy blue",
		icon: handIcon,
		sample: `${texts}.hand.sample`,
		rows: (["wavy", "underline", "circle", "highlight"] as const).map(
			(kind) => ({
				label: `${texts}.hand.${kind}`,
				values: (Object.keys(HAND_COLORS) as HandColor[]).map((color) => ({
					value: `${kind} ${color}`,
					label: `${texts}.hand.${kind}_${color}`,
				})),
			}),
		),
	},
	...(typeof toolbar === "object" && { toolbar }),
});
