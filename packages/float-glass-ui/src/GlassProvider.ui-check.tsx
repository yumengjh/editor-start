import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { Button } from "./button/Button";
import { GlassProvider } from "./GlassProvider";

it("renders a themed app with a single optional global toast host", () => {
	const html = renderToStaticMarkup(
		<GlassProvider
			theme="dark"
			glass={false}
			style={{ "--ui-accent": "purple" }}
		>
			<GlassProvider toastHost={false}>
				<Button loading loadingLabel="Saving">
					Save
				</Button>
			</GlassProvider>
		</GlassProvider>,
	);
	const root = document.createElement("div");
	root.innerHTML = html;
	expect(root.querySelectorAll('[role="status"]')).toHaveLength(1);
	expect(root.firstElementChild?.getAttribute("data-theme")).toBe("dark");
	expect(root.firstElementChild?.getAttribute("data-glass")).toBe("off");
	expect(root.firstElementChild?.getAttribute("style")).toContain(
		"--ui-accent:purple",
	);
	const button = root.querySelector("button");
	expect(button?.type).toBe("button");
	expect(button?.disabled).toBe(true);
	expect(button?.getAttribute("aria-busy")).toBe("true");
	expect(button?.textContent).toBe("Saving");
});

it("retains a supplied button icon while updating the pending label", () => {
	const root = document.createElement("div");
	const render = (loading: boolean) => {
		root.innerHTML = renderToStaticMarkup(
			<Button icon="pin" loading={loading} loadingLabel="Saving">
				Save
			</Button>,
		);
		return root.querySelector("svg")?.outerHTML;
	};
	const icon = render(false);
	expect(icon).toBeTruthy();
	expect(render(true)).toBe(icon);
	expect(root.textContent).toBe("Saving");
});
