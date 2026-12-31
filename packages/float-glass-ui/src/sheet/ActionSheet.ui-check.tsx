import { OverlayHost, UiProvider, useOverlays } from "@yumg/float-glass/react";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { ActionSheet } from "./ActionSheet";

it.each([
	"select",
	"cancel",
	"escape",
] as const)("opens a labelled modal, ignores disabled actions, and restores focus on %s", async (how) => {
	vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
	const prototype = HTMLDialogElement.prototype;
	const showModal = Object.getOwnPropertyDescriptor(prototype, "showModal");
	const close = Object.getOwnPropertyDescriptor(prototype, "close");
	// The DOM test environment does not implement native modal methods.
	prototype.showModal = function () {
		this.open = true;
	};
	prototype.close = function () {
		this.open = false;
	};
	const select = vi.fn();
	const disabled = vi.fn();
	function Trigger() {
		const { show } = useOverlays();
		return (
			<button
				type="button"
				onClick={(event) =>
					show(
						<ActionSheet
							title="Actions"
							description="Choose an action"
							cancelLabel="Cancel"
							returnFocusTo={event.currentTarget}
							actions={[
								{
									id: "archive",
									label: "Archive",
									disabled: true,
									onSelect: disabled,
								},
								{
									id: "delete",
									label: "Delete",
									icon: "trash",
									danger: true,
									onSelect: select,
								},
							]}
						/>,
						{ modal: true },
					)
				}
			>
				Open
			</button>
		);
	}
	const container = document.createElement("div");
	document.body.append(container);
	const root = createRoot(container);
	try {
		await act(() =>
			root.render(
				<UiProvider>
					<Trigger />
					<OverlayHost />
				</UiProvider>,
			),
		);
		const opener = container.querySelector("button");
		expect.assert(opener);
		await act(() => opener.click());
		const dialog = container.querySelector("dialog");
		expect.assert(dialog);
		expect(dialog.open).toBe(true);
		expect(document.activeElement).toBe(dialog.querySelector("h2"));
		expect(
			document.getElementById(dialog.getAttribute("aria-labelledby") ?? "")
				?.textContent,
		).toBe("Actions");
		expect(
			document.getElementById(dialog.getAttribute("aria-describedby") ?? "")
				?.textContent,
		).toBe("Choose an action");
		const [archive, remove, cancel] = dialog.querySelectorAll("button");
		await act(() => archive.click());
		expect(disabled).not.toHaveBeenCalled();
		expect(dialog.open).toBe(true);
		expect(remove.hasAttribute("data-danger")).toBe(true);
		await act(() => {
			if (how === "select") remove.click();
			if (how === "cancel") cancel.click();
			if (how === "escape")
				dialog.dispatchEvent(new Event("cancel", { cancelable: true }));
		});
		expect(dialog.open).toBe(false);
		expect(select).toHaveBeenCalledTimes(how === "select" ? 1 : 0);
		expect(document.activeElement).toBe(opener);
	} finally {
		await act(() => root.unmount());
		container.remove();
		if (showModal) Object.defineProperty(prototype, "showModal", showModal);
		else Reflect.deleteProperty(prototype, "showModal");
		if (close) Object.defineProperty(prototype, "close", close);
		else Reflect.deleteProperty(prototype, "close");
		vi.unstubAllGlobals();
	}
});
