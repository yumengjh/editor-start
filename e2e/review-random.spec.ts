import { expect, type Page, test } from "@playwright/test";

/*
 * A person who keeps pressing things in the trial page: an AI proposes more,
 * one is chosen, another turned down, the last few taken back. Whatever they
 * do, what they did not decide on stays where it is on the screen, and the
 * text comes where it was shown. The numbers are the same each time; a failure
 * says what was pressed.
 */

const NOTES = [
	"meeting",
	"since",
	"polish",
	"trip",
	"moves",
	"house",
	"rewrite",
	"code",
	"two",
	"long",
];
const SEEDS = 3;
const TURNS = 24;

/** The same `Math.random` for the page each time. */
const seeded = (seed: number) => {
	let state = seed;
	Math.random = () => {
		state = (state + 0x6d2b79f5) | 0;
		let t = Math.imul(state ^ (state >>> 15), 1 | state);
		t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
	};
};

/** Presses, in the page, and says what went wrong. */
async function press(turns: number) {
	const wait = (ms: number) => new Promise((done) => setTimeout(done, ms));
	const all = (what: string) => [
		...document.querySelectorAll<HTMLElement>(what),
	];
	const one = (what: string) => all(what)[0];
	const pick = <T>(list: T[]) => list[Math.floor(Math.random() * list.length)];
	const words = (el: HTMLElement) => el.innerText.trim().slice(0, 24);
	const list = one(".fo-review-row, .fo-blk").closest(".fo-blocks");
	if (!list) throw new Error("no text");

	/** From the top: `b:` a block, `g:` what would come between two. */
	const read = () => {
		const seen = new Map<string, { el: HTMLElement; current: boolean }>();
		const going = new Set(
			all(".fo-review-row.is-current").map((el) => el.dataset.reviewKey),
		);
		for (const el of list.querySelectorAll<HTMLElement>(
			".fo-blk[data-block-id], .fo-review-row",
		)) {
			if (!el.getClientRects().length) continue;
			// A proposed change has the block in it that it would be.
			if (el.parentElement?.closest(".fo-review-row, .fo-review-after"))
				continue;
			const { blockId, reviewAt, reviewKey, reviewPlace } = el.dataset;
			// What is in conflict with a block belongs to it, wherever that is.
			const here =
				blockId ??
				(reviewPlace === "between" && !el.dataset.reviewHeld ? null : reviewAt);
			const name = here ? `b:${here}` : `g:${reviewKey}`;
			// A block that moves can have another change where it is.
			const { reviewLeaves } = el.dataset;
			const current =
				el.classList.contains("is-current") ||
				Boolean(reviewLeaves && going.has(reviewLeaves));
			const known = seen.get(name);
			if (!known) seen.set(name, { el, current });
			else if (current) known.current = true;
		}
		return seen;
	};
	/** Until nothing changes any more. */
	const still = async () => {
		let last = "";
		for (let same = 0, i = 0; same < 3 && i < 80; i++) {
			await wait(25);
			const now = [...read()]
				.map(([name, { el }]) => name + Math.round(el.offsetTop))
				.join();
			const moves = all(".fo-review-coming, .fo-review-slot").length;
			same = now === last && !moves ? same + 1 : 0;
			last = now;
		}
	};
	const menu = async (label: string, after = 260) => {
		one('[data-part="more"]').click();
		await wait(30);
		const item = all('[role="menuitem"]').find(
			(each) => each.innerText.trim() === label,
		) as HTMLButtonElement | undefined;
		const can = item && !item.disabled;
		if (can) item.click();
		else one(".scrim")?.click();
		await wait(after);
		return Boolean(can);
	};

	const log: string[] = [];
	const past: string[] = [];
	const text = () =>
		[...read()].map(([name, { el }]) => `${name} ${words(el)}`).join("\n");
	const stays = (before: string[], after: string[], what: string) => {
		const now = new Set(after);
		const then = new Set(before);
		const a = before.filter((each) => now.has(each));
		const b = after.filter((each) => then.has(each));
		if (a.join() === b.join()) return;
		throw new Error(
			`${what}\n${log.join("\n")}\nwas ${a.join(" ")}\nis  ${b.join(" ")}\n${text()}`,
		);
	};
	const switchTo = (label: string) =>
		all(".fo-review-switch button")
			.find((each) => each.innerText.includes(label))
			?.click();

	switchTo("对照");
	await still();
	// Several about the same few blocks: then they are in each other's way.
	for (let i = 0; i < 5; i++) await menu("模拟 AI 改一处", 720);
	await still();
	for (let turn = 0; turn < turns; turn++) {
		const before = [...read()];
		const names = before.map(([name]) => name);
		const what = Math.random();
		if (what < 0.3) {
			if (!(await menu("模拟 AI 改一处"))) continue;
			await still();
			log.push(`AI: ${one('[data-part="toast"]').innerText}`);
			stays(names, [...read().keys()], "more came");
			past.length = 0;
			continue;
		}
		if (what < 0.38 && past.length) {
			const back = one(".fo-review-bar .fo-review-back") as HTMLButtonElement;
			if (!back || back.disabled) continue;
			back.click();
			await still();
			log.push("take back");
			const then = past.shift();
			const now = [...read().keys()];
			const lost = then?.split("\n").filter((name) => !now.includes(name));
			if (then) stays(then.split("\n"), now, "taken back");
			if (lost?.length)
				throw new Error(
					`not as before\n${log.join("\n")}\nwas\n${then}\nis\n${text()}`,
				);
			continue;
		}
		if (what < 0.44) {
			switchTo(pick(["编辑", "改后"]));
			await wait(80);
			switchTo("对照");
			await still();
			log.push("looked at it another way");
			stays(names, [...read().keys()], "looked");
			// What waits until one gets there may have come.
			const now = read();
			if (names.some((name) => !now.has(name)))
				throw new Error(
					`not the same\n${log.join("\n")}\nwas\n${names.join("\n")}\nis\n${text()}`,
				);
			continue;
		}
		const rows = all(".fo-review-row:not([data-review-state=conflict])");
		if (!rows.length) {
			if (!(await menu("模拟 AI 改一处"))) break;
			await still();
			past.length = 0;
			continue;
		}
		const row = pick(rows);
		if (!row.classList.contains("is-current")) row.click();
		await still();
		const now = [...read()];
		const same = now.map(([name]) => name);
		stays(names, same, "went to one");
		const current = new Set(
			now.flatMap(([name, { current }]) => (current ? [name] : [])),
		);
		const yes = Math.random() < 0.65;
		log.push(`${yes ? "yes" : "no"} to: ${words(row)} [${[...current]}]`);
		const button = one(`.fo-review-bar .fo-review-${yes ? "accept" : "reject"}`);
		if (!button) break;
		button.click();
		await still();
		const after = [...read().keys()];
		// What was shown between two is a block there now.
		const known = new Set(same);
		const comes = same.filter((name) => name[0] === "g" && current.has(name));
		const mark = (list: string[], is: (name: string) => boolean) =>
			list.map((name) => (is(name) ? "here" : name));
		const undecided = (name: string) => name === "here" || !current.has(name);
		if (yes && comes.length) {
			const was = mark(same, (name) => comes.includes(name));
			const is = mark(
				after,
				(name) => !known.has(name) || (name[0] === "b" && current.has(name)),
			);
			const some = (list: string[], other: string[]) =>
				list.filter((name) => undecided(name) && other.includes(name)).join();
			// More than one block may have been marked: only when it is clear.
			if (
				is.filter((name) => name === "here").length === comes.length &&
				some(was, is) !== some(is, was)
			)
				throw new Error(
					`not where it was shown\n${log.join("\n")}\nwas ${some(was, is)}\nis  ${some(is, was)}\n${text()}`,
				);
		}
		stays(same.filter(undecided), after.filter(undecided), "decided");
		past.unshift(same.join("\n"));
	}
	return log.length;
}

const open = async (page: Page, note: string, seed: number) => {
	page.on("pageerror", (error) => {
		throw error;
	});
	await page.addInitScript(seeded, seed);
	await page.goto(`/trial#${note}`);
	await expect(page.locator(".fo-review-switch")).toBeVisible();
};

test.skip(
	process.env.E2E_SKIN === "float-glass",
	"The page looks the same in both runs.",
);

for (const note of NOTES)
	for (let seed = 1; seed <= SEEDS; seed++)
		test(`${note} ${seed}: nothing goes anywhere by itself`, async ({
			page,
		}) => {
			test.setTimeout(90_000);
			if (seed === 2) await page.setViewportSize({ width: 390, height: 844 });
			await open(page, note, seed * 7919 + NOTES.indexOf(note));
			const did = await page.evaluate(press, TURNS);
			expect(did).toBeGreaterThan(3);
		});
