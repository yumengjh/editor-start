import { type RefObject, useLayoutEffect } from "react";
import { useRuntime } from "../context";
import { runShortcut } from "./extras";
import { AskedMenu } from "./menus";
import { FloatingPanel } from "./panels";

/**
 * Runs the plugins of one editor. It is mounted before the blocks, so that
 * `setup` is done when the first slot is drawn; `sibling` is there already, to
 * find the editor's root element by.
 */
export function PluginHost({
	sibling,
}: {
	sibling: RefObject<HTMLElement | null>;
}) {
	const {
		store,
		api,
		extras,
		options,
		mac,
		root,
		panels,
		menus,
		annotations,
		side,
		cover,
		room,
	} = useRuntime();
	const { plugins } = extras;
	const { readOnly } = options;

	useLayoutEffect(() => {
		root.current ??= sibling.current?.parentElement ?? null;
		const cleanups = plugins.map((plugin) => {
			const off = plugin.onChange
				? store.subscribeChanges((change) => plugin.onChange?.(change, api))
				: undefined;
			const clean = plugin.setup?.(api);
			return () => {
				off?.();
				clean?.();
				store.setHidden(plugin.name, []);
				annotations.clear(plugin.name);
				side.drop(plugin.name);
				cover.drop(plugin.name);
				room.set(plugin.name, null);
			};
		});
		return () => {
			menus.close();
			panels.close();
			for (const clean of cleanups.reverse()) clean();
		};
	}, [
		plugins,
		store,
		api,
		root,
		sibling,
		panels,
		menus,
		annotations,
		side,
		cover,
		room,
	]);

	useLayoutEffect(() => {
		const element = root.current;
		if (!element || readOnly || !extras.shortcuts.length) return;
		const onKeyDown = (event: KeyboardEvent) => {
			// In a panel the keys are its own, wherever it is.
			if (event.target instanceof Element && event.target.closest(".fo-side"))
				return;
			if (!runShortcut(extras, event, api, mac)) return;
			event.preventDefault();
			event.stopPropagation();
		};
		element.addEventListener("keydown", onKeyDown, true);
		return () => element.removeEventListener("keydown", onKeyDown, true);
	}, [extras, readOnly, api, mac, root]);

	return (
		<>
			<FloatingPanel />
			<AskedMenu />
		</>
	);
}
