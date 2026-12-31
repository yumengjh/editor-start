import { act, createRef, type ReactNode, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { Checkbox, Select, TextArea, TextField } from "./index";

let mount: HTMLDivElement;
let root: Root;
beforeEach(() => {
	vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
	mount = document.createElement("div");
	document.body.append(mount);
	root = createRoot(mount);
});

afterEach(() => {
	act(() => root.unmount());
	mount.remove();
	vi.unstubAllGlobals();
});

function render(node: ReactNode) {
	act(() => root.render(node));
}

it("forwards native refs, form names, defaults, required, readOnly and disabled", () => {
	const title = createRef<HTMLInputElement>();
	const notes = createRef<HTMLTextAreaElement>();
	const category = createRef<HTMLSelectElement>();
	const pinned = createRef<HTMLInputElement>();
	render(
		<form>
			<TextField
				ref={title}
				label="Title"
				name="title"
				defaultValue="Italy"
				readOnly
			/>
			<TextArea
				ref={notes}
				label="Notes"
				name="notes"
				rows={4}
				defaultValue="Lake"
			/>
			<Select
				ref={category}
				label="Category"
				name="category"
				defaultValue="water"
			>
				<option value="city">City</option>
				<option value="water">Water</option>
			</Select>
			<Checkbox
				ref={pinned}
				label="Pinned"
				name="pinned"
				required
				defaultChecked
			/>
			<fieldset disabled>
				<TextField label="Hidden" name="disabled" defaultValue="Ignored" />
			</fieldset>
		</form>,
	);
	const form = mount.querySelector("form");
	expect.assert(form);
	expect(title.current?.readOnly).toBe(true);
	expect(notes.current?.rows).toBe(4);
	expect(category.current?.selectedIndex).toBe(1);
	expect(pinned.current?.checked).toBe(true);
	expect(Object.fromEntries(new FormData(form))).toEqual({
		title: "Italy",
		notes: "Lake",
		category: "water",
		pinned: "on",
	});
	const controls = [
		title.current,
		notes.current,
		category.current,
		pinned.current,
	];
	expect(new Set(controls.map((control) => control?.id)).size).toBe(4);
	for (const control of controls) {
		expect(control?.labels?.[0].htmlFor).toBe(control?.id);
	}
	act(() => pinned.current?.labels?.[0].click());
	expect(new FormData(form).has("pinned")).toBe(false);
	expect(form.checkValidity()).toBe(false);
	form.reset();
	expect(pinned.current?.checked).toBe(true);
});

it("links hint and error to the input while preserving consumer descriptions", () => {
	const field = (error?: string) => (
		<TextField
			label="Email"
			id="email"
			type="email"
			hint="Work address"
			aria-describedby="policy"
			error={error}
		/>
	);
	render(field("Already registered"));
	const input = mount.querySelector("input");
	expect.assert(input);
	const hint = mount.querySelector(".fgui-field-hint");
	const error = mount.querySelector('[role="alert"]');
	expect(input.id).toBe("email");
	expect(input.type).toBe("email");
	expect(input.getAttribute("aria-invalid")).toBe("true");
	expect(input.getAttribute("aria-describedby")?.split(" ")).toEqual([
		"policy",
		hint?.id,
		error?.id,
	]);
	render(field());
	expect(input.hasAttribute("aria-invalid")).toBe(false);
	expect(input.getAttribute("aria-describedby")?.split(" ")).toEqual([
		"policy",
		hint?.id,
	]);
	expect(mount.querySelector('[role="alert"]')).toBeNull();
});

it("passes native change events through controlled inputs, including multiple selections", () => {
	function Album() {
		const [tags, setTags] = useState(["lake"]);
		const [shared, setShared] = useState(false);
		return (
			<form>
				<Select
					label="Tags"
					name="tags"
					multiple
					value={tags}
					onChange={(e) =>
						setTags([...e.currentTarget.selectedOptions].map((o) => o.value))
					}
				>
					<option value="lake">Lake</option>
					<option value="park">Park</option>
				</Select>
				<Checkbox
					label="Share"
					name="share"
					checked={shared}
					onChange={(e) => setShared(e.currentTarget.checked)}
				/>
			</form>
		);
	}
	render(<Album />);
	const form = mount.querySelector("form");
	const select = mount.querySelector("select");
	expect.assert(form);
	expect.assert(select);
	act(() => {
		select.options[1].selected = true;
		select.dispatchEvent(new Event("change", { bubbles: true }));
	});
	act(() => mount.querySelector("input")?.click());
	expect(new FormData(form).getAll("tags")).toEqual(["lake", "park"]);
	expect(new FormData(form).has("share")).toBe(true);
});
