import { expect, it } from "vitest";
import { fit } from "./fit";

const wide = {
	width: 1400,
	cards: false,
	single: true,
	narrow: false,
	some: true,
	pages: false,
};
const prefs = { outline: "list", pages: false } as const;

it("has the list beside the text where there is room, else the dashes", () => {
	expect(fit(wide, prefs)).toEqual({
		beside: "list",
		panel: false,
		canList: true,
		button: "list",
	});
	expect(fit({ ...wide, width: 1047 }, prefs)).toMatchObject({
		beside: "dashes",
		button: "drawer",
	});
	expect(fit({ ...wide, width: 1048 }, prefs).beside).toBe("list");
});

it("keeps to what was chosen", () => {
	expect(fit(wide, { ...prefs, outline: "dashes" })).toMatchObject({
		beside: "dashes",
		canList: true,
	});
	expect(fit(wide, { ...prefs, outline: "off" }).beside).toBeNull();
});

it("leaves the side of the text to its cards", () => {
	expect(fit({ ...wide, cards: true }, prefs).beside).toBe("dashes");
	expect(fit({ ...wide, cards: true, width: 1800 }, prefs).beside).toBe("list");
});

it("puts the pages of the host beside the text, and needs more room with them", () => {
	const pages = { ...wide, pages: true };
	expect(fit(pages, prefs)).toMatchObject({ panel: false, button: "panel" });
	expect(fit(pages, { ...prefs, pages: true })).toMatchObject({
		panel: true,
		beside: "list",
	});
	expect(
		fit({ ...pages, width: 1200 }, { ...prefs, pages: true }),
	).toMatchObject({ panel: true, beside: "dashes" });
	expect(
		fit({ ...pages, width: 1000 }, { ...prefs, pages: true }),
	).toMatchObject({ panel: false, button: "drawer" });
});

it("has only the drawer on a phone, in the split view and for one heading", () => {
	for (const other of [{ narrow: true }, { single: false }, { some: false }])
		expect(fit({ ...wide, ...other }, prefs)).toMatchObject({
			beside: null,
			button: "drawer",
		});
});
