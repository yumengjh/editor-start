import { bendGlass } from "@yumg/float-glass/bend";
import { liquidGlass } from "@yumg/float-glass/glass";
import { lightGlass } from "@yumg/float-glass/light";
import { slidingPanels } from "@yumg/float-glass/panels";
import {
	from,
	Icon,
	IconButton,
	Islands,
	Menu,
	type MenuItem,
	OverlayHost,
	UiProvider,
	useOverlays,
} from "@yumg/float-glass/react";
import { createRoot } from "react-dom/client";

/* The menus of the package as an app shows them, for float-glass-menu.spec.ts. */

declare global {
	interface Window {
		/** What was chosen, and how many steps were felt. */
		seen: { ran: string[]; steps: number };
		/** From the test: a picture of the page, as an app takes one. */
		shot?(): Promise<string>;
		/** What the editor does with a panel of its toolbar. */
		panels: ReturnType<typeof slidingPanels>;
		bendGlass: typeof bendGlass;
		lightGlass: typeof lightGlass;
	}
}
window.seen = { ran: [], steps: 0 };

const item = (label: string, more?: Partial<MenuItem>): MenuItem => ({
	label,
	icon: "file",
	run: () => void window.seen.ran.push(label),
	...more,
});

function Page() {
	const { show } = useOverlays();
	const long = location.hash.includes("long");
	const more = (button: HTMLElement) => {
		const anchor = from(button);
		const next = () =>
			show(
				<Menu
					anchor={anchor}
					label="Export"
					onBack={() => open()}
					groups={[[item("PDF"), item("Word")]]}
				/>,
			);
		const open = () =>
			show(
				<Menu
					anchor={anchor}
					label="More"
					tiles={["Find", "Pin", "Lock", "Copy"].map((label) =>
						item(label, { icon: "search" }),
					)}
					groups={[
						[item("Export…", { opens: true, run: next }), item("Lines")],
						[item("Grey", { disabled: true }), item("Remind me")],
						...(long
							? [Array.from({ length: 20 }, (_, i) => item(`Row ${i}`))]
							: []),
						[item("Delete", { danger: true, icon: "trash" })],
					]}
				/>,
			);
		open();
	};
	return (
		<>
			<main>
				<div className="picture" />
				{Array.from({ length: 14 }, (_, i) => (
					// biome-ignore lint/suspicious/noArrayIndexKey: they never move
					<p key={i}>The road is narrow, so wait at the side for others.</p>
				))}
				<button
					type="button"
					id="row"
					onClick={(e) => more(e.currentTarget)}
				>
					A row <Icon name="more" />
				</button>
			</main>
			<Islands onBack={() => {}}>
				<IconButton icon="share" label="Share" onClick={() => {}} />
				<IconButton menu icon="more" label="More" onClick={more} />
			</Islands>
		</>
	);
}

const glass = location.hash.includes("liquid")
	? liquidGlass(async () => {
			const shot = await window.shot?.();
			return shot
				? (await fetch(`data:image/jpeg;base64,${shot}`)).blob()
				: null;
		})
	: undefined;

window.panels = slidingPanels({ glass });
window.bendGlass = bendGlass;
window.lightGlass = lightGlass;

const root = document.getElementById("root");
if (root)
	createRoot(root).render(
		<UiProvider glass={glass} onStep={() => void window.seen.steps++}>
			<Page />
			<OverlayHost />
		</UiProvider>,
	);
