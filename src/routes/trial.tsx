import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useRef } from "react";
import "../../packages/folio/src/style.css";
import "../../packages/float-glass/src/style.css";

/*
 * Trying out how changes that an AI proposes are reviewed in the text: made-up
 * notes and asks, the real editor, nothing kept or sent. Chinese only, and
 * always in 浮岛. See docs/design/2026-12-25-review.md.
 *
 *   #meeting        one of the notes (src/components/trial/notes.ts)
 */
export const Route = createFileRoute("/trial")({
	head: () => ({
		meta: [
			{ title: "试用：审阅 AI 的改动 · Yueditor" },
			{
				name: "viewport",
				content: "width=device-width, initial-scale=1, viewport-fit=cover",
			},
		],
	}),
	component: TrialPage,
});

function TrialPage() {
	const host = useRef<HTMLDivElement>(null);
	useEffect(() => {
		let end = () => {};
		let cancelled = false;
		const root = document.documentElement;
		const look = root.dataset.skin;
		root.dataset.skin = "float-glass";
		void import("../components/trial/trial").then(({ startTrial }) => {
			if (!cancelled && host.current) end = startTrial(host.current);
		});
		return () => {
			cancelled = true;
			end();
			if (look === undefined) delete root.dataset.skin;
		};
	}, []);
	return <div ref={host} className="trial" lang="zh-CN" />;
}
