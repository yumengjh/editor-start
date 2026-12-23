import { describe, expect, it } from "vitest";
import type { FolioOptions } from "./options";
import { type Skin, withSkin } from "./skin";

const skin: Skin = {
	name: "test",
	defaults: {
		header: ["title", "spacer", "theme"],
		keyboardPanels: "popover",
		statusbar: false,
	},
};
const given = (options: FolioOptions) => withSkin({ skin, ...options });

describe("withSkin", () => {
	it("leaves options alone without a skin, or one that has no defaults", () => {
		const options: FolioOptions = { header: false };
		expect(withSkin(options)).toBe(options);
		const named = { skin: { name: "plain" } };
		expect(withSkin(named)).toBe(named);
	});

	it("fills in what the host leaves out", () => {
		expect(given({})).toMatchObject({
			header: ["title", "spacer", "theme"],
			keyboardPanels: "popover",
			statusbar: false,
		});
		// As a React prop, left out and undefined are the same.
		expect(given({ statusbar: undefined }).statusbar).toBe(false);
	});

	it("keeps what the host says", () => {
		expect(given({ header: false }).header).toBe(false);
		expect(given({ header: ["mode"] }).header).toEqual(["mode"]);
		expect(given({ statusbar: true }).statusbar).toBe(true);
		expect(given({ keyboardPanels: "keyboard" }).keyboardPanels).toBe(
			"keyboard",
		);
	});

	it("reads true for a list as the skin's own list", () => {
		expect(given({ header: true }).header).toEqual([
			"title",
			"spacer",
			"theme",
		]);
	});
});
