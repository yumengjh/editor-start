import { OverlayHost, UiProvider, useOverlays } from "@yumg/float-glass/react";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { FormDialog } from "./FormDialog";

it("preserves a failed submission, prevents duplicate saves, and restores focus after retry", async () => {
	vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
	// This DOM environment does not implement the native top layer.
	const prototype = HTMLDialogElement.prototype;
	const showModal = Object.getOwnPropertyDescriptor(prototype, "showModal");
	const close = Object.getOwnPropertyDescriptor(prototype, "close");
	prototype.showModal = function () {
		this.open = true;
	};
	prototype.close = function () {
		this.open = false;
	};
	const container = document.createElement("div");
	document.body.append(container);
	const root = createRoot(container);
	let rejectSave!: (error: Error) => void;
	const save = vi
		.fn((_values: FormData) => Promise.resolve())
		.mockImplementationOnce(
			() =>
				new Promise<void>((_, reject) => {
					rejectSave = reject;
				}),
		);
	function Trigger() {
		const { show } = useOverlays();
		return (
			<button
				type="button"
				onClick={(event) =>
					show(
						<FormDialog
							title="Rename"
							cancelLabel="Cancel"
							submitLabel="Save"
							errorLabel="Failed"
							returnFocusTo={event.currentTarget}
							onSubmit={save}
						>
							<input
								aria-label="Title"
								name="title"
								defaultValue="Note"
								required
							/>
						</FormDialog>,
						{ modal: true },
					)
				}
			>
				Rename
			</button>
		);
	}
	try {
		await act(() =>
			root.render(
				<UiProvider>
					<Trigger />
					<OverlayHost />
				</UiProvider>,
			),
		);
		const trigger = container.querySelector("button");
		expect.assert(trigger);
		await act(() => trigger.click());
		const form = container.querySelector("form");
		expect.assert(form);
		const input = form.querySelector("input");
		expect.assert(input);
		input.value = "New title";
		await act(() => {
			form.requestSubmit();
			form.requestSubmit();
		});
		expect(save).toHaveBeenCalledTimes(1);
		expect(save.mock.calls[0][0].get("title")).toBe("New title");
		expect(form.querySelector("button")?.disabled).toBe(true);
		await act(() => rejectSave(new Error("Already exists")));
		expect(form.querySelector('[role="alert"]')?.textContent).toBe(
			"Already exists",
		);
		expect(input.value).toBe("New title");
		expect(container.querySelector("dialog")?.open).toBe(true);
		await act(() => form.requestSubmit());
		expect(save).toHaveBeenCalledTimes(2);
		expect(container.querySelector("dialog")?.open).toBe(false);
		expect(document.activeElement).toBe(trigger);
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
