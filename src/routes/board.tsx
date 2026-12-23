import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useRef } from "react";
import type { Board } from "../../packages/board/src/options";
import "../../packages/board/src/style.css";
import { boardSample } from "../components/boardSample";

/*
 * The board on its own (@yumg/yueboard), kept in this browser.
 *
 *   ?lang=en        language
 *   ?doc=empty      an empty board that is not saved, for tests
 *   ?doc=sample     the sample, not saved
 *   ?readOnly=1     look only
 *   ?theme=dark     light | dark | auto
 *
 * `window.__board` is the board's handle.
 */
declare global {
	interface Window {
		__board?: Board;
	}
}

export const Route = createFileRoute("/board")({
	head: () => ({
		meta: [
			{ title: "画板 · Yueboard" },
			// The tools reach into the corners of phone screens.
			{
				name: "viewport",
				content: "width=device-width, initial-scale=1, viewport-fit=cover",
			},
		],
	}),
	component: BoardPage,
});

function BoardPage() {
	const host = useRef<HTMLDivElement>(null);
	useEffect(() => {
		let board: Board | undefined;
		let cancelled = false;
		const params = new URLSearchParams(window.location.search);
		const doc = params.get("doc");
		const theme = params.get("theme") ?? window.localStorage.getItem("theme");
		const locale = params.get("lang") === "en" ? "en" : "zh";
		void import("../../packages/board/src/index").then(({ createBoard }) => {
			if (cancelled || !host.current) return;
			board = createBoard(host.current, {
				locale,
				theme: theme === "light" || theme === "dark" ? theme : "auto",
				data: doc === "empty" ? null : boardSample(locale),
				storageKey: doc ? undefined : "yueboard",
				readOnly: params.get("readOnly") === "1",
				onReady: (ready) => {
					window.__board = ready;
				},
			});
		});
		return () => {
			cancelled = true;
			board?.destroy();
			window.__board = undefined;
		};
	}, []);
	return <div ref={host} style={{ height: "100dvh" }} />;
}
