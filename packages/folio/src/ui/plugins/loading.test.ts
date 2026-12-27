import { afterEach, describe, expect, it, vi } from "vitest";
import type { FolioAPI } from "../../options";
import type { FolioPlugin, LoadingView } from "../../plugin";
import { LoadingHost } from "./loading";

const element = { replaceChildren: vi.fn() } as unknown as HTMLElement;
const editor = {} as FolioAPI;
const plugin = (
	name: string,
	loading?: FolioPlugin["loading"],
): FolioPlugin => ({ name, loading });

describe("what a plugin shows until the editor is there", () => {
	afterEach(() => vi.restoreAllMocks());

	it("is nothing without such a plugin", () => {
		const host = new LoadingHost();
		expect(host.begin([plugin("a")], element, "Loading")).toBe(false);
		host.ready(editor);
		host.end();
	});

	it("is the first that shows something, told of the editor and of the end", () => {
		const view = { ready: vi.fn(), destroy: vi.fn() } satisfies LoadingView;
		const none = vi.fn(() => null);
		const later = vi.fn(() => view);
		const host = new LoadingHost();
		const plugins = [
			plugin("none", none),
			plugin("one", () => view),
			plugin("later", later),
		];
		expect(host.begin(plugins, element, "Loading")).toBe(true);
		expect(none).toHaveBeenCalledWith(element, { label: "Loading" });
		expect(later).not.toHaveBeenCalled();
		host.ready(editor);
		expect(view.ready).toHaveBeenCalledWith(editor);
		expect(view.destroy).not.toHaveBeenCalled();
		host.end();
		host.end();
		expect(view.destroy).toHaveBeenCalledTimes(1);
	});

	it("goes on with the next where one fails", () => {
		const error = vi.spyOn(console, "error").mockImplementation(() => {});
		const host = new LoadingHost();
		const plugins = [
			plugin("broken", () => {
				throw new Error("no");
			}),
			plugin("one", () => ({})),
		];
		expect(host.begin(plugins, element, "Loading")).toBe(true);
		expect(error).toHaveBeenCalled();
	});
});
