import { act } from "react";
import { createRoot } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import { EmptyState, ListGroup, ListRow } from "./index";

it("labels the group, its hint and the empty state", () => {
	const doc = new DOMParser().parseFromString(
		renderToStaticMarkup(
			<ListGroup label="Drafts" hint="Saved locally">
				<EmptyState
					title="No drafts"
					description="Create your first draft"
					icon="edit"
					action={<button type="button">Create</button>}
				/>
			</ListGroup>,
		),
		"text/html",
	);
	const [group, empty] = doc.querySelectorAll("section");
	expect(
		doc.getElementById(group.getAttribute("aria-labelledby") ?? "")
			?.textContent,
	).toBe("Drafts");
	expect(
		doc.getElementById(group.getAttribute("aria-describedby") ?? "")
			?.textContent,
	).toBe("Saved locally");
	expect(
		doc.getElementById(empty.getAttribute("aria-labelledby") ?? "")
			?.textContent,
	).toBe("No drafts");
	expect(empty.querySelector("button")?.textContent).toBe("Create");
});

it("keeps trailing controls independent and passes the clicked row button", () => {
	vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
	const mount = document.createElement("div");
	const root = createRoot(mount);
	const open = vi.fn();
	const toggle = vi.fn();
	try {
		act(() =>
			root.render(
				<ListGroup label="Settings">
					<ListRow
						label="Theme"
						value="System"
						description="Appearance"
						onClick={open}
						trailing={
							<button type="button" onClick={toggle}>
								Reset
							</button>
						}
					/>
					<ListRow label="Unavailable" onClick={open} disabled />
					<ListRow
						label="Notifications"
						trailing={<input type="checkbox" aria-label="Notifications" />}
					/>
				</ListGroup>,
			),
		);
		const [theme, reset, disabled] = mount.querySelectorAll("button");
		const checkbox = mount.querySelector("input");
		if (!checkbox) throw new Error("Missing notification checkbox");
		expect(theme.contains(reset)).toBe(false);
		expect(checkbox.closest("button")).toBeNull();
		act(() => {
			reset.click();
			disabled.click();
			checkbox.click();
		});
		expect(open).not.toHaveBeenCalled();
		expect(toggle).toHaveBeenCalledOnce();
		expect(checkbox.checked).toBe(true);
		act(() => theme.click());
		expect(open).toHaveBeenCalledExactlyOnceWith(theme);
	} finally {
		act(() => root.unmount());
		vi.unstubAllGlobals();
	}
});
