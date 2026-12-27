/**
 * A caret that writes a line, goes to the next one, and writes that too. When
 * the editor is there it goes to the end of its first text and blinks there.
 */

/** In the window, px. */
export interface Rect {
	left: number;
	top: number;
	width: number;
	height: number;
}
/** Where the editor's text is: what a line becomes. */
export interface Text {
	/** The end of its last line. */
	end: Rect;
	/** All of it. */
	all: Rect;
}

const EVEN = "cubic-bezier(.45,0,.55,1)";
const GLIDE = "cubic-bezier(.32,.72,0,1)";
const SIZE = { width: 148, height: 62 };
const ROUND = 2600;
/** Of the way to the text; the lines are a little quicker. */
const GO = 460;
const BLINK = { ms: 900, times: 3 };
/** Of the caret, when it has blinked, or is in the way. */
const FADE = 160;

const LINES = [
	{ width: 148, top: 9, from: 0.06, to: 0.4 },
	{ width: 92, top: 43, from: 0.46, to: 0.7 },
];

function part(css: string): HTMLElement {
	const element = document.createElement("div");
	element.style.cssText = `position:absolute;left:0;${css}`;
	return element;
}

export class Writing {
	readonly element = part(
		`width:${SIZE.width}px;height:${SIZE.height}px;color:inherit`,
	);
	private readonly lines = LINES.map(({ width, top }) =>
		part(
			`top:${top}px;width:${width}px;height:10px;border-radius:5px;transform-origin:0 50%`,
		),
	);
	private readonly caret = part(
		"top:0;width:3px;height:28px;border-radius:2px;background:currentColor;transform:translate(97px,34px)",
	);

	constructor(still: boolean) {
		this.element.append(...this.lines, this.caret);
		if (still) return;
		const forever = { duration: ROUND, iterations: Infinity };
		for (const [i, { from, to }] of LINES.entries()) {
			const none = { transform: "scaleX(0)", opacity: 1 };
			const all = { transform: "scaleX(1)", opacity: 1 };
			const gone = { ...all, opacity: 0 };
			this.lines[i].animate(
				[
					none,
					{ ...none, offset: from, easing: EVEN },
					{ ...all, offset: to },
					{ ...all, offset: 0.84 },
					{ ...gone, offset: 0.94 },
					gone,
				],
				forever,
			);
		}
		const at = (x: number, y: number) => `translate(${x}px,${y}px)`;
		this.caret.animate(
			[
				{ transform: at(0, 0) },
				{ transform: at(0, 0), offset: 0.06, easing: EVEN },
				{ transform: at(153, 0), offset: 0.4, easing: GLIDE },
				{ transform: at(0, 34), offset: 0.46, easing: EVEN },
				{ transform: at(97, 34), offset: 0.7 },
				{ transform: at(97, 34), offset: 0.9, easing: GLIDE },
				{ transform: at(0, 0) },
			],
			forever,
		);
		this.element.animate(
			[
				{ opacity: 0, transform: "scale(.94)" },
				{ opacity: 1, transform: "none" },
			],
			{ duration: 200, easing: GLIDE },
		);
	}

	/** Two lines with the caret behind them. */
	hold() {
		for (const element of [...this.lines, this.caret])
			for (const animation of element.getAnimations()) animation.cancel();
	}

	paint(line: string) {
		for (const element of this.lines) element.style.background = line;
	}

	/** Each line turns into a text, and is gone before that is there. */
	become(texts: readonly Text[], stays: boolean) {
		for (const [i, line] of this.lines.entries()) {
			const text = texts[i]?.all;
			if (!text) {
				this.fade(line);
				continue;
			}
			go(line, barOf(text, i), i ? 5 : 8, 400);
			line.animate([{ opacity: 1 }, { opacity: 0 }], {
				delay: 200,
				duration: 120,
				fill: "forwards",
			});
		}
		const end = texts[0]?.end;
		if (!end) return this.fade(this.caret);
		go(this.caret, end, 2, GO);
		if (stays)
			this.caret.animate(
				[
					{ opacity: 1 },
					{ opacity: 1, offset: 0.5 },
					{ opacity: 0, offset: 0.51 },
					{ opacity: 0 },
				],
				{ delay: GO, duration: BLINK.ms, iterations: BLINK.times },
			);
	}

	/** The text may still move, when a font comes or a panel opens. */
	follow(texts: readonly Text[]) {
		const base = this.element.getBoundingClientRect();
		const put = ({ style }: HTMLElement, { left, top }: Rect) => {
			style.left = `${left - base.left}px`;
			style.top = `${top - base.top}px`;
		};
		for (const [i, line] of this.lines.entries())
			if (texts[i]) put(line, barOf(texts[i].all, i));
		if (texts[0]) put(this.caret, texts[0].end);
	}

	/** Until it has blinked for the last time, ms. */
	static readonly stays = GO + BLINK.ms * BLINK.times + 200;

	leave() {
		this.fade(this.caret);
		return FADE;
	}

	private fade(element: HTMLElement) {
		element.animate(
			[{ opacity: getComputedStyle(element).opacity }, { opacity: 0 }],
			{
				duration: FADE,
				fill: "forwards",
			},
		);
	}
}

/** The line that turns into a text: as long, and in the middle of it. */
function barOf(text: Rect, i: number): Rect {
	const height = i ? 10 : 16;
	return { ...text, top: text.top + (text.height - height) / 2, height };
}

/** From where it is seen now, to `to`, without squeezing its corners. */
function go(element: HTMLElement, to: Rect, radius: number, duration: number) {
	const from = element.getBoundingClientRect();
	const { opacity } = getComputedStyle(element);
	for (const animation of element.getAnimations()) animation.cancel();
	const x = Math.max(0.001, from.width / to.width);
	const y = Math.max(0.001, from.height / to.height);
	const base = (element.offsetParent ?? element).getBoundingClientRect();
	Object.assign(element.style, {
		left: `${to.left - base.left}px`,
		top: `${to.top - base.top}px`,
		width: `${to.width}px`,
		height: `${to.height}px`,
		borderRadius: `${radius}px`,
		transform: "none",
		transformOrigin: "0 0",
	});
	const before = Math.min(from.width, from.height) / 2;
	element.animate(
		[
			{
				transform: `translate(${from.left - to.left}px,${from.top - to.top}px) scale(${x},${y})`,
				borderRadius: `${before / x}px / ${before / y}px`,
			},
			{ transform: "none", borderRadius: `${radius}px / ${radius}px` },
		],
		{ duration, easing: GLIDE },
	);
	element.animate([{ opacity }, { opacity: 1 }], { duration: 120 });
}
