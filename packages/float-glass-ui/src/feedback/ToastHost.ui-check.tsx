import { ToastHost, toast } from "@yumg/float-glass/react";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";

it("reuses the live region across replacement, cancellation, undo and timeout", async () => {
	vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
	vi.useFakeTimers();
	const container = document.createElement("div");
	document.body.append(container);
	const root = createRoot(container);
	let handle: ReturnType<typeof toast> | undefined;
	try {
		await act(() =>
			root.render(
				<div data-skin="float-glass">
					<ToastHost />
				</div>,
			),
		);
		const status = container.querySelector('[role="status"]');
		const pill = status?.querySelector(".ui-toast");
		expect.assert(pill);
		await act(() => {
			handle = toast("Saved");
		});
		const first = handle;
		expect.assert(first);
		await act(() => {
			vi.advanceTimersByTime(3000);
		});
		const undo = vi.fn();
		await act(() => {
			handle = toast("Removed", { label: "Undo", run: undo });
		});
		await act(() => {
			first.close();
			vi.advanceTimersByTime(1000);
		});
		expect(first.open).toBe(false);
		expect(handle?.open).toBe(true);
		expect(status?.querySelector(".ui-toast")).toBe(pill);
		expect(pill.textContent).toBe("RemovedUndo");
		await act(() => pill.querySelector("button")?.click());
		expect(undo).toHaveBeenCalledTimes(1);
		expect(pill.getAttribute("data-open")).toBe("false");
		await act(() => {
			handle = toast("Restored");
		});
		expect(pill.querySelector("button")).toBeNull();
		await act(() => {
			vi.advanceTimersByTime(3500);
		});
		expect(handle?.open).toBe(false);
		expect(pill.getAttribute("data-open")).toBe("false");
	} finally {
		await act(() => {
			handle?.close();
			root.unmount();
		});
		container.remove();
		vi.useRealTimers();
		vi.unstubAllGlobals();
	}
});
