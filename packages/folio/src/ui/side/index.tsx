import { useEffect, useLayoutEffect, useSyncExternalStore } from "react";
import type { ToolbarItem } from "../../options";
import { whenIdle } from "../../store/schedule";
import { CustomButton } from "../CustomButton";
import { useEditor, useRuntime } from "../context";
import { useButtons } from "../plugins/useButtons";

/** The panel of a plugin beside the document, while there is one. */
export function SideControls() {
	const { side, extras } = useRuntime();
	const shown = useSyncExternalStore(
		side.subscribe,
		side.getShown,
		side.getShown,
	);
	const expected = extras.buttons.some((button) => button.in.corner);
	useEffect(() => {
		if (expected) return whenIdle(() => void side.load());
	}, [expected, side]);
	return shown ? (
		<shown.layer.Side key={shown.opened.id} shown={shown} />
	) : null;
}

/**
 * The buttons for the corners of the page, where there is no header to take
 * them: at the ends of the toolbar, or by themselves. `alone`: there is no
 * toolbar above the text, as on a phone.
 */
export function Corner({
	toolbar,
	alone: without,
}: {
	toolbar: readonly ToolbarItem[];
	alone: boolean;
}) {
	const { root } = useRuntime();
	// It may be put away, and the preview has none.
	const away = useEditor((s) => !s.settings.toolbar || s.mode === "preview");
	const alone = without || away;
	const buttons = useButtons().filter(
		(button) => button.in.corner && !toolbar.includes(button.key),
	);
	const left = buttons.filter((button) => button.in.corner === "start");
	const right = buttons.filter((button) => button.in.corner === true);
	const some = buttons.length > 0;
	useRoom("--fo-corner-start", left.length);
	useRoom("--fo-corner", right.length);
	useLayoutEffect(() => {
		const element = root.current;
		if (!element || !some || !alone) return;
		element.dataset.corner = "alone";
		return () => {
			delete element.dataset.corner;
		};
	}, [root, some, alone]);
	const draw = (all: typeof buttons, at?: "start") =>
		all.length ? (
			<div className="fo-corner" data-at={at}>
				{all.map((button) => (
					<CustomButton key={button.key} item={button} keepFocus />
				))}
			</div>
		) : null;
	return (
		<>
			{draw(left, "start")}
			{draw(right)}
		</>
	);
}

/** Tells the styles how many buttons there are at an end. */
function useRoom(name: string, count: number) {
	const { root } = useRuntime();
	useLayoutEffect(() => {
		const element = root.current;
		if (!element || !count) return;
		element.style.setProperty(name, String(count));
		return () => {
			element.style.removeProperty(name);
		};
	}, [root, name, count]);
}
