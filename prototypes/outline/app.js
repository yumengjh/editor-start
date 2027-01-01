const $ = (query, root = document) => root.querySelector(query);
const el = (tag, props = {}, ...children) => {
	const made = Object.assign(document.createElement(tag), props);
	made.append(...children);
	return made;
};
const svg = (d, size = 24) => {
	const box = el("span", { style: "display:grid" });
	box.innerHTML = `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
	return box.firstChild;
};
const ICONS = {
	back: '<path d="M14.5 5.5 8 12l6.5 6.5"/>',
	next: '<path d="m9.5 6 6 6-6 6"/>',
	more: '<g fill="currentColor" stroke="none"><circle cx="5.6" cy="12" r="1.75"/><circle cx="12" cy="12" r="1.75"/><circle cx="18.4" cy="12" r="1.75"/></g>',
	outline: '<path d="M4.5 6.5h15M8.5 12h11M12.5 17.5h7"/>',
	sidebar: '<rect x="3.5" y="5" width="17" height="14" rx="3.2"/><path d="M9.5 5v14"/>',
	spark: '<path d="M11 4.5c.7 4 2.5 5.8 6.5 6.5-4 .7-5.8 2.5-6.5 6.5-.7-4-2.5-5.8-6.5-6.5 4-.7 5.8-2.5 6.5-6.5Z"/><path d="M18.5 15.5v4M16.5 17.5h4"/>',
	write: '<path d="M12 4.5H7.5a3 3 0 0 0-3 3v9a3 3 0 0 0 3 3h9a3 3 0 0 0 3-3V12"/><path d="m9.8 14.2.6-2.9 7.7-7.7a1.63 1.63 0 0 1 2.3 2.3l-7.7 7.7z"/>',
	search: '<circle cx="10.8" cy="10.8" r="6.3"/><path d="m15.5 15.5 4.3 4.3"/>',
	pin: '<path d="M12 15v5.5M8.3 3.8h7.4M9.4 3.8v5.4L6.9 12.4a1.6 1.6 0 0 0 1.3 2.6h7.6a1.6 1.6 0 0 0 1.3-2.6l-2.5-3.2V3.8"/>',
	// To the edge, where only the line is left.
	away: '<path d="M19.5 5v14M4.5 12h10M10.5 7.500 15 12l-4.500 4.500"/>',
	fold: '<path d="m8 5 4 4 4-4M8 19l4-4 4 4"/>',
	unfold: '<path d="m8 9 4-4 4 4M8 15l4 4 4-4"/>',
};

/* ------------------------------ what is there ----------------------------- */

const HEADINGS = [
	[1, "元旦去山里两天"], [2, "出发前"], [3, "要带的东西"], [3, "车况检查"], [3, "天气"],
	[2, "路线"], [3, "第一天走东边"], [3, "第二天看天气"], [2, "住的地方"], [3, "怎么联系"], [3, "取暖和热水"],
	[2, "吃什么"], [2, "花费"], [3, "油费和过路费"], [3, "住宿"], [2, "拍照的几个位置"], [2, "和家里报平安"],
	[2, "万一下雪"], [3, "防滑链怎么装"], [3, "什么时候该掉头"], [2, "回来以后"], [2, "下次要改的"],
].map(([level, text], i) => ({ id: `h${i}`, level, text }));
const BOOKS = [
	["🏔️", "出门", ["元旦去山里两天", "春天的骑行路线", "露营清单"], true],
	["📒", "随手记", ["读书摘抄", "想买的东西", "一些句子"], true],
	["🧰", "工作", ["周会记录", "接口的几个问题"], false],
];
const WORDS = ["山里的路很窄，对面来车时要靠边等，别急着按喇叭。", "早上结了一层霜，太阳出来以后半个小时才化。", "这一段以后再补，先把想到的写下来。", "镇上的店五点半就关门了，要买的东西趁早。", "手机在山坳里没有信号，提前把地图存好。"];

const body = document.body;
const scroller = $("#scroll");
const note = $("#note");
HEADINGS.forEach(({ id, level, text }, i) => {
	note.append(el(`h${level}`, { id, textContent: text }));
	// One without a text of its own: its card names what is beneath it.
	if (i === 5) return;
	for (let k = 0; k < 1 + ((i * 7) % 3); k++) note.append(el("p", { textContent: Array.from({ length: 2 + ((i + k) % 4) }, (_, j) => WORDS[(i + k * 2 + j) % WORDS.length]).join("") }));
});

const asked = new URLSearchParams(location.search);
const state = {
	mode: asked.get("mode") ?? (innerWidth <= 700 ? "phone" : "pc"),
	side: asked.get("side") ?? "left",
	theme: asked.get("theme") ?? "light",
	speed: Number(asked.get("speed") ?? 1),
	/** What was chosen; where there is no room for it, there are the dashes all the same. */
	kept: asked.get("kept") !== "no",
	chat: false,
	notes: false,
	drawer: false,
	page: "outline",
	folded: new Set(),
	current: "h0",
};
body.dataset.mode = state.mode;
const phone = state.mode === "phone";
const calm = matchMedia("(prefers-reduced-motion: reduce)").matches;
const ease = (name) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();

/** Put somewhere else by `change`, it goes there instead of jumping. Only moved, never laid out on the way. */
function slide(elements, change, ms = 380) {
	const before = elements.map((each) => each.getBoundingClientRect());
	change();
	if (calm) return;
	elements.forEach((each, i) => {
		const after = each.getBoundingClientRect();
		const x = before[i].left - after.left;
		if (Math.abs(x) > 0.5) each.animate([{ translate: `${x}px 0` }, { translate: "0 0" }], { duration: ms, easing: ease("--ui-push") });
	});
}

/* -------------------------------- headings -------------------------------- */

const hasUnder = (i) => i > 0 && HEADINGS[i + 1]?.level > HEADINGS[i].level;
const parents = HEADINGS.filter((_, i) => hasUnder(i)).map(({ id }) => id);

/** Every list of headings that there is; what is folded is the same in all. */
const lists = [];
function headingList(onGo) {
	const mark = el("i", { className: "mark" });
	const list = el("ul", { className: "list" });
	const rows = HEADINGS.map(({ id, level, text }, i) => {
		const fold = el("button", { className: "fold", type: "button", disabled: !hasUnder(i) }, svg(ICONS.next, 14));
		fold.onclick = () => toggleFold([id], !state.folded.has(id));
		const row = el("button", { className: "row", type: "button", textContent: text, title: text });
		row.onclick = () => onGo(id);
		const item = el("li", {}, fold, row);
		item.style.setProperty("--depth", Math.max(0, level - 2));
		if (i === 0) row.style.fontWeight = 600;
		list.append(item);
		return { id, item, fold };
	});
	const box = el("div", { className: "body" }, mark, list);
	const made = { box, mark, rows, draw: () => drawList(made) };
	lists.push(made);
	return made;
}
/** The heading that shows for the one that is read, which may be folded into it. */
function shownFor(id) {
	let i = HEADINGS.findIndex((each) => each.id === id);
	while (i > 0 && isHidden(i)) i--;
	return HEADINGS[i].id;
}
function isHidden(i) {
	let level = HEADINGS[i].level;
	for (let k = i - 1; k > 0; k--)
		if (HEADINGS[k].level < level) {
			if (state.folded.has(HEADINGS[k].id)) return true;
			level = HEADINGS[k].level;
		}
	return false;
}
function drawList({ box, mark, rows }) {
	const current = shownFor(state.current);
	rows.forEach(({ id, item, fold }, i) => {
		item.hidden = isHidden(i);
		const open = !state.folded.has(id);
		fold.setAttribute("aria-expanded", open);
		fold.setAttribute("aria-label", `${open ? "折叠" : "展开"}“${HEADINGS[i].text}”`);
		if (id === current) item.setAttribute("aria-current", "true");
		else item.removeAttribute("aria-current");
	});
	const row = rows.find(({ id }) => id === current)?.item;
	if (!row?.offsetHeight) return;
	mark.style.transform = `translateY(${row.offsetTop + (row.offsetHeight - mark.offsetHeight) / 2}px)`;
	// What is read stays in view.
	const [top, bottom] = [row.offsetTop, row.offsetTop + row.offsetHeight];
	if (top < box.scrollTop) box.scrollTop = top - 8;
	else if (bottom > box.scrollTop + box.clientHeight) box.scrollTop = bottom + 8 - box.clientHeight;
}
function toggleFold(ids, close) {
	const before = lists.map(({ rows }) => rows.map(({ item }) => (item.offsetHeight ? item.getBoundingClientRect().top : null)));
	for (const id of ids) close ? state.folded.add(id) : state.folded.delete(id);
	for (const list of lists) list.draw();
	drawFoldAll();
	if (calm) return;
	// The rows below close up, or make room; new ones come out from under theirs.
	lists.forEach(({ rows }, l) => rows.forEach(({ item }, i) => {
		if (!item.offsetHeight) return;
		const was = before[l][i];
		const y = was === null ? -10 : was - item.getBoundingClientRect().top;
		if (!y) return;
		item.animate([{ translate: `0 ${y}px`, opacity: was === null ? 0 : 1 }, { translate: "0 0", opacity: 1 }], { duration: 300, easing: ease("--ui-push") });
	}));
}
const foldAlls = [];
function foldAll(className, size) {
	const button = el("button", { className, type: "button" });
	button.onclick = () => toggleFold(parents, !parents.every((id) => state.folded.has(id)));
	foldAlls.push([button, size]);
	return button;
}
function drawFoldAll() {
	const all = parents.every((id) => state.folded.has(id));
	for (const [button, size] of foldAlls) {
		button.replaceChildren(svg(all ? ICONS.unfold : ICONS.fold, size));
		button.ariaLabel = button.title = all ? "全部展开" : "全部折叠";
	}
}

/* ---------------------------------- notes --------------------------------- */

let openNote = "元旦去山里两天";
function notesList(onOpen) {
	const list = el("ul", { className: "list" });
	const draw = () => {
		list.replaceChildren(...BOOKS.flatMap((book) => {
			const [emoji, name, notes, open] = book;
			const row = el("button", { className: "row", type: "button" }, emoji, el("span", { textContent: name }), el("small", { textContent: notes.length }));
			row.onclick = () => { book[3] = !book[3]; draw(); };
			row.setAttribute("aria-expanded", open);
			return [el("li", { className: "book" }, row), ...(open ? notes.map((title) => {
				const row = el("button", { className: "row", type: "button", textContent: title });
				row.onclick = () => { openNote = title; draw(); onOpen(title); };
				const item = el("li", { className: "in" }, row);
				if (title === openNote) item.setAttribute("aria-current", "true");
				return item;
			}) : [])];
		}));
	};
	draw();
	const search = el("label", { className: "search" }, svg(ICONS.search, 18), el("input", { type: "text", placeholder: "搜索所有笔记" }));
	return { nodes: [search, el("div", { className: "body" }, list)], draw };
}
const showNote = (title) => {
	$("#h0").textContent = title;
	scroller.scrollTop = 0;
};

/* ------------------------------ where one reads ---------------------------- */

let tops = [];
const measure = () => { tops = HEADINGS.map(({ id }) => $(`#${id}`).offsetTop); };
/** Chosen in the list: that one counts until somebody scrolls, also where the page ends before it. */
let chosen = null;
function read() {
	const { scrollTop, clientHeight, scrollHeight } = scroller;
	const left = scrollHeight - clientHeight - scrollTop;
	// Over the last screen the eye goes down the page, which cannot go on.
	const at = scrollTop + 120 + (clientHeight - 160) * Math.max(0, 1 - left / clientHeight) ** 2;
	let i = 0;
	while (i + 1 < tops.length && tops[i + 1] <= at) i++;
	const current = chosen ?? HEADINGS[i].id;
	if (current === state.current) return;
	state.current = current;
	for (const list of lists) list.draw();
	drawDashes();
}
scroller.addEventListener("scroll", read, { passive: true });
for (const name of ["wheel", "touchmove", "pointerdown"]) scroller.addEventListener(name, () => { chosen = null; }, { passive: true });

function go(id) {
	const heading = $(`#${id}`);
	chosen = id;
	scroller.scrollTo({ top: heading.offsetTop - 84, behavior: calm ? "auto" : "smooth" });
	read();
	let still = 0;
	let last = -1;
	const arrived = () => {
		still = scroller.scrollTop === last ? still + 1 : 0;
		last = scroller.scrollTop;
		if (still < 4) return requestAnimationFrame(arrived);
		heading.classList.remove("here");
		void heading.offsetWidth;
		heading.classList.add("here");
	};
	arrived();
}

/* ------------------------------- wide windows ------------------------------ */

const TEXT = 736;
const BESIDE = 244 + 14 + 30;
const outline = $("#outline");
const putAway = el("button", { className: "icon", type: "button", title: "收起，只留短横", ariaLabel: "收起，只留短横" }, svg(ICONS.away, 18));
const side = headingList(go);
outline.append(el("div", { className: "head" }, el("span", { textContent: "目录" }), putAway, foldAll("icon", 18)), side.box);

const rail = $("#rail");
const card = $("#card");
const bring = el("button", { className: "icon", type: "button", title: "展开目录", ariaLabel: "展开目录" }, svg(ICONS.outline, 18));
const dashes = el("div", { className: "dashes", tabIndex: 0, role: "slider", ariaLabel: "跳到标题", ariaOrientation: "vertical" });
const marks = HEADINGS.map(() => el("i"));
dashes.append(...marks);
rail.append(bring, dashes);

function layout() {
	if (phone) return;
	const right = state.chat ? 348 : 0;
	const left = state.notes ? 292 : 24;
	const all = innerWidth - right;
	const room = all - left - TEXT >= BESIDE;
	const open = state.kept && room;
	const width = Math.min(TEXT, all - left - 64);
	const most = all - width - (open ? BESIDE : 56);
	body.style.setProperty("--chat", `${right}px`);
	body.style.setProperty("--width", `${width}px`);
	body.style.setProperty("--left", `${Math.max(left, Math.min(most, (all - width) / 2))}px`);
	body.dataset.outline = open ? "open" : "line";
	body.dataset.chat = state.chat ? "on" : "off";
	bring.disabled = !room;
	if (open) leave(0);
	pitch = Math.max(5, Math.min(10, (innerHeight * 0.62) / HEADINGS.length));
	dashes.style.setProperty("--pitch", `${pitch}px`);
	drawDashes();
}
const relayout = (change) => slide([note, rail, outline], () => { change?.(); layout(); });
putAway.onclick = () => relayout(() => { state.kept = false; });
bring.onclick = () => relayout(() => { state.kept = true; });

/* The dashes, and the card beside the one that is pointed at. */
let pitch = 10;
/** Where the pointer is among them, in dashes; null: nowhere. */
let at = null;
/** The heading the card is about; -1: none. */
let told = -1;
let timer = 0;
/** Of their full length of 26px: 6 far away, then 10, 14, 20 and 26 under the pointer. */
const long = (far) => (6 + 20 * Math.max(0, 1 - far / 4) ** 1.2) / 26;
function drawDashes() {
	const current = HEADINGS.findIndex(({ id }) => id === state.current);
	const on = at === null ? current : Math.round(at);
	marks.forEach((mark, i) => {
		mark.style.setProperty("--long", at === null ? (i === current ? 16 / 26 : 6 / 26) : long(Math.abs(i - at)).toFixed(3));
		mark.className = i === on ? "on" : i === current ? "near" : "";
	});
	dashes.ariaValueNow = on + 1;
	dashes.ariaValueMin = 1;
	dashes.ariaValueMax = HEADINGS.length;
	dashes.ariaValueText = HEADINGS[on].text;
}
/** How the part begins; one without a text of its own: what is beneath it. */
function beginning(i) {
	let text = "";
	for (let next = $(`#${HEADINGS[i].id}`).nextElementSibling; next?.tagName === "P" && text.length < 140; next = next.nextElementSibling) text += next.textContent;
	if (text) return text;
	const under = [];
	for (let k = i + 1; HEADINGS[k]?.level > HEADINGS[i].level; k++) under.push(HEADINGS[k].text);
	return under.join(" · ");
}
function tell(i) {
	if (told === i) return;
	const first = told < 0;
	told = i;
	const says = beginning(i);
	card.replaceChildren(el("b", { textContent: $(`#${HEADINGS[i].id}`).textContent }), ...(says ? [el("span", { textContent: says })] : []));
	// In the middle beside its dash, but never out of the window.
	const dash = marks[i].getBoundingClientRect();
	const high = card.offsetHeight;
	const y = Math.max(68, Math.min(innerHeight - high - 12, dash.top + dash.height / 2 - high / 2));
	if (first) card.style.transition = "none";
	card.style.setProperty("--y", `${Math.round(y)}px`);
	if (first) { void card.offsetWidth; card.style.transition = ""; }
	else if (!calm) for (const words of card.children) words.animate([{ opacity: 0.25 }, { opacity: 1 }], { duration: 160, easing: "ease-out" });
	card.toggleAttribute("data-open", true);
}
function untell() {
	told = -1;
	card.toggleAttribute("data-open", false);
}
function point(place) {
	const was = at === null ? -1 : Math.round(at);
	at = Math.max(0, Math.min(HEADINGS.length - 1, place));
	rail.classList.add("follows");
	drawDashes();
	const i = Math.round(at);
	// The first after a moment: a pointer may only pass by. Then at once.
	if (told >= 0) return clearTimeout(timer), tell(i);
	if (was === i) return;
	clearTimeout(timer);
	timer = setTimeout(() => tell(i), 70);
}
/** After a moment: the pointer may be on its way to the card. */
function leave(ms) {
	clearTimeout(timer);
	const end = () => {
		at = null;
		rail.classList.remove("follows");
		untell();
		drawDashes();
	};
	if (ms) timer = setTimeout(end, ms);
	else end();
}
const choose = () => {
	const i = at === null ? -1 : Math.round(at);
	clearTimeout(timer);
	untell();
	if (i >= 0) go(HEADINGS[i].id);
};
const placeOf = (e) => (e.clientY - dashes.getBoundingClientRect().top - 8) / pitch - 0.5;
dashes.addEventListener("pointermove", (e) => point(placeOf(e)));
// A finger slides over them, and goes where it lets go.
dashes.addEventListener("pointerdown", (e) => { e.preventDefault(); if (e.pointerType !== "mouse") dashes.setPointerCapture(e.pointerId); point(placeOf(e)); });
dashes.addEventListener("pointerup", (e) => { choose(); if (e.pointerType !== "mouse") leave(0); });
dashes.addEventListener("pointercancel", () => leave(0));
card.onclick = () => { choose(); leave(0); };
for (const each of [rail, card]) {
	each.addEventListener("pointerenter", (e) => { if (e.pointerType === "mouse" && at !== null) clearTimeout(timer); });
	each.addEventListener("pointerleave", (e) => { if (e.pointerType === "mouse") leave(180); });
}
dashes.addEventListener("keydown", (e) => {
	const now = at === null ? HEADINGS.findIndex(({ id }) => id === state.current) : Math.round(at);
	const to = { ArrowDown: now + 1, ArrowUp: now - 1, Home: 0, End: HEADINGS.length - 1 }[e.key];
	if (to !== undefined) { e.preventDefault(); point(to); }
	else if (e.key === "Enter" || e.key === " ") { e.preventDefault(); at ??= now; choose(); }
});
dashes.addEventListener("blur", () => leave(0));
addEventListener("keydown", (e) => { if (e.key === "Escape") { leave(0); setDrawer(false); } });

/* ---------------------------------- drawer --------------------------------- */

const drawer = $("#drawer");
const away = $("#away");
const pages = {};
const tabs = el("div", { className: "ui-segments", role: "group", ariaLabel: "目录或笔记" });
const action = el("span");
const inDrawer = headingList((id) => { setDrawer(false); go(id); });
pages.outline = el("div", { className: "page" }, inDrawer.box);
pages.notes = el("div", { className: "page" }, ...notesList((title) => { setDrawer(false); showNote(title); }).nodes);
const foldButton = foldAll("ui-btn", 24);
const writeButton = el("button", { className: "ui-btn", type: "button", ariaLabel: "写笔记" }, svg(ICONS.write));
for (const [key, label] of [["outline", "目录"], ["notes", "笔记"]]) {
	const button = el("button", { className: "ui-segment", type: "button", textContent: label });
	button.onclick = () => { state.page = key; drawPage(); };
	button.dataset.key = key;
	tabs.append(button);
}
drawer.append(el("div", { className: "dhead" }, tabs, action), el("div", { className: "pages" }, pages.outline, pages.notes));
function drawPage() {
	for (const button of tabs.children) button.setAttribute("aria-pressed", String(button.dataset.key === state.page));
	const first = state.page === "outline";
	first ? delete pages.outline.dataset.off : (pages.outline.dataset.off = "before");
	first ? (pages.notes.dataset.off = "after") : delete pages.notes.dataset.off;
	action.replaceChildren(first ? foldButton : writeButton);
	if (first) inDrawer.draw();
}
function setDrawer(open) {
	if (state.drawer === open) return;
	state.drawer = open;
	away.hidden = !open;
	drawer.style.transform = "";
	drawer.toggleAttribute("data-open", open);
	panelButton.setAttribute("aria-expanded", String(open));
	if (open) inDrawer.draw();
}
away.onclick = () => setDrawer(false);
/* It follows the finger back to its edge. */
for (const each of [drawer, away]) {
	let from = null;
	let dx = 0;
	let seen = [];
	each.addEventListener("pointerdown", (e) => { from = { x: e.clientX, y: e.clientY, on: false }; dx = 0; seen = []; });
	each.addEventListener("pointermove", (e) => {
		if (!from || !state.drawer) return;
		const [x, y] = [e.clientX - from.x, e.clientY - from.y];
		if (!from.on) {
			if (Math.abs(y) > 10 && Math.abs(y) > Math.abs(x)) { from = null; return; }
			if (Math.abs(x) < 9) return;
			from.on = true;
			from.x += Math.sign(x) * 9;
			each.setPointerCapture(e.pointerId);
			drawer.toggleAttribute("data-held", true);
		}
		const sign = state.side === "left" ? -1 : 1;
		dx = (e.clientX - from.x) * sign;
		// Against its edge it gives way a little.
		if (dx < 0) dx = -14 * (1 - Math.exp(dx / 60));
		seen = [...seen.filter(([t]) => e.timeStamp - t < 80), [e.timeStamp, dx]];
		drawer.style.transform = `translateX(${dx * sign}px)`;
	});
	const end = (e) => {
		if (!from?.on) { from = null; return; }
		from = null;
		drawer.toggleAttribute("data-held", false);
		const [t, x] = seen[0] ?? [e.timeStamp, dx];
		const speed = (dx - x) / Math.max(1, e.timeStamp - t);
		const close = speed > 0.35 || (dx > drawer.offsetWidth * 0.4 && speed > -0.1);
		// The click that may come with letting go chooses nothing; the next one does.
		const swallow = (e) => { e.stopPropagation(); e.preventDefault(); };
		addEventListener("click", swallow, { capture: true, once: true });
		setTimeout(() => removeEventListener("click", swallow, { capture: true }), 60);
		if (close) setDrawer(false);
		else drawer.style.transform = "";
	};
	each.addEventListener("pointerup", end);
	each.addEventListener("pointercancel", end);
}

/* ---------------------------------- islands --------------------------------- */

const [left, right] = [$(".ui-top-left"), $(".ui-top-right")];
const btn = (icon, label, onclick) => el("button", { className: "ui-btn", type: "button", ariaLabel: label, title: label, onclick }, svg(ICONS[icon]));
const panelButton = phone
	? btn("outline", "目录和笔记", () => setDrawer(!state.drawer))
	: btn("sidebar", "笔记", () => relayout(() => {
		state.notes = !state.notes;
		$("#notes").toggleAttribute("data-open", state.notes);
		panelButton.setAttribute("aria-expanded", String(state.notes));
	}));
left.append(btn("back", "返回"));
right.append(btn("spark", "对话", () => !phone && relayout(() => { state.chat = !state.chat; })), btn("more", "更多"));
if (!phone) {
	const notes = $("#notes");
	const list = notesList(showNote);
	notes.append(el("div", { className: "head", style: "padding-left:12px" }, el("span", { textContent: "笔记" }), el("button", { className: "icon", type: "button", ariaLabel: "写笔记" }, svg(ICONS.write, 18))), ...list.nodes);
	notes.style.transformOrigin = "66px -34px";
}
/** The button goes to the side where the drawer is: out of one island, and into the other. */
function place(animated) {
	drawer.style.transition = "none";
	drawer.dataset.side = state.side;
	void drawer.offsetWidth;
	drawer.style.transition = "";
	const move = () => (state.side === "right" && phone ? right.prepend(panelButton) : left.append(panelButton));
	if (!animated || calm) return move();
	const was = [left, right].map((each) => each.offsetWidth);
	move();
	[left, right].forEach((each, i) => each.animate([{ width: `${was[i]}px` }, { width: `${each.offsetWidth}px` }], { duration: 420, easing: ease("--ui-spring") }));
	panelButton.animate([{ scale: 0.3, opacity: 0 }, { scale: 1, opacity: 1 }], { duration: 460, delay: 90, fill: "backwards", easing: ease("--ui-spring") });
}

/* ------------------------------------ all ----------------------------------- */

const slower = () => {
	if (state.speed === 1) return;
	for (const animation of document.getAnimations()) if (animation.playbackRate !== state.speed) animation.playbackRate = state.speed;
	requestAnimationFrame(slower);
};
window.app = {
	state,
	set(next) {
		if (next.theme) document.documentElement.dataset.theme = state.theme = next.theme;
		if (next.speed) {
			const was = state.speed;
			state.speed = Number(next.speed);
			if (was === 1) slower();
		}
		if (next.side && next.side !== state.side) {
			const wait = state.drawer ? 300 / state.speed : 0;
			setDrawer(false);
			state.side = next.side;
			setTimeout(() => place(true), wait);
		}
	},
};
document.documentElement.dataset.theme = state.theme;
place(false);
drawFoldAll();
drawPage();
layout();
measure();
read();
for (const list of lists) list.draw();
slower();
addEventListener("resize", () => { layout(); measure(); read(); for (const list of lists) list.draw(); });
document.fonts.ready.then(() => { measure(); read(); });
