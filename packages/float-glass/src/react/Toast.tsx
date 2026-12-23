import { useEffect, useState } from "react";
import { inert } from "./inert";
import { createStore } from "./store";

interface Message {
	text: string;
	action?: { label: string; run(): void };
}
const message = createStore<Message | null>(null);

/** Say something for a moment, with one thing to do about it if need be. */
export function toast(text: string, action?: Message["action"]) {
	message.set({ text, action });
}

/** Draws the messages. Once, after the pages. */
export function ToastHost() {
	const now = message.use();
	const [shown, setShown] = useState(now);
	if (now && now !== shown) setShown(now);
	useEffect(() => {
		if (!now) return;
		// What can be taken back stays long enough to do so.
		const timer = window.setTimeout(
			() => message.set(null),
			now.action ? 6000 : 3500,
		);
		return () => window.clearTimeout(timer);
	}, [now]);
	return (
		// biome-ignore lint/a11y/useSemanticElements: not the result of a form
		<div className="ui-toast-place" role="status">
			<div className="ui-toast" data-open={now !== null} {...inert(!now)}>
				{shown?.text}
				{shown?.action ? (
					<button
						type="button"
						onClick={() => {
							shown.action?.run();
							message.set(null);
						}}
					>
						{shown.action.label}
					</button>
				) : null}
			</div>
		</div>
	);
}
