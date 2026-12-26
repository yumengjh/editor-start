import { useEffect, useLayoutEffect, useSyncExternalStore } from "react";
import type { ToolbarItem } from "../../options";
import { whenIdle } from "../../store/schedule";
import { CustomButton } from "../CustomButton";
import { useRuntime } from "../context";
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
 * The buttons for the corner of the page, where there is no header to take
 * them: at the right end of the toolbar, or by themselves.
 */
export function Corner({ toolbar }: { toolbar: readonly ToolbarItem[] }) {
	const { root } = useRuntime();
	const buttons = useButtons().filter(
		(button) => button.in.corner && !toolbar.includes(button.key),
	);
	const count = buttons.length;
	useLayoutEffect(() => {
		const element = root.current;
		if (!element || !count) return;
		element.style.setProperty("--fo-corner", String(count));
		return () => {
			element.style.removeProperty("--fo-corner");
		};
	}, [root, count]);
	return count ? (
		<div className="fo-corner">
			{buttons.map((button) => (
				<CustomButton key={button.key} item={button} keepFocus />
			))}
		</div>
	) : null;
}
