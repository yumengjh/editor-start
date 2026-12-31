import { CodeExample } from "./CodeExample";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Icon } from "../src";
import { catalog, groups, findDemo } from "./catalog";
import "./showcase.css";

export function Showcase({
	theme,
	glass,
	initial,
}: {
	theme: string;
	glass: boolean;
	initial: string | null;
}) {
	const [index, setIndex] = useState(() => findDemo(initial));
	const [code, setCode] = useState(() =>
		new URLSearchParams(location.search).has("code"),
	);
	const [playing, setPlaying] = useState(false);
	const [replay, setReplay] = useState(0);
	const [search, setSearch] = useState("");
	const frame = useRef<HTMLIFrameElement>(null);
	const list = useRef<HTMLDivElement>(null);
	const [name, title, , hint] = catalog[index];
	const query = search.trim().toLowerCase();

	// The frame owns the viewport for fixed overlays and native dialogs.
	function sync() {
		const doc = frame.current?.contentDocument;
		if (!doc) return;
		const data = doc.documentElement.dataset;
		data.theme = theme;
		data.glass = glass ? "on" : "off";
		// Keep the current frame alive while reading code, without triggering
		// other demos or their timed actions behind the code view.
		if (!code) data.demo = name;
		data.playing = String(playing);
		if (!code) data.replay = String(replay);
		doc.dispatchEvent(new Event("demochange"));
	}
	useLayoutEffect(sync);
	useLayoutEffect(() => {
		const scroller = list.current;
		const active = scroller?.querySelector<HTMLElement>(
			'[aria-current="true"]',
		);
		if (!active || !scroller) return;
		const offset = active.offsetTop - scroller.scrollTop;
		if (offset < 0 || offset + active.offsetHeight > scroller.clientHeight) {
			scroller.scrollTop = active.offsetTop - scroller.clientHeight / 2;
		}
	}, [index, search]);
	useEffect(() => {
		const url = new URL(location.href);
		url.searchParams.set("demo", name);
		if (code) url.searchParams.set("code", "1");
		else url.searchParams.delete("code");
		history.replaceState(null, "", url);
	}, [name, code]);
	useEffect(() => {
		if (!playing) return;
		const timer = window.setTimeout(() => {
			if (index === catalog.length - 1) setPlaying(false);
			else setIndex(index + 1);
		}, 4500);
		return () => window.clearTimeout(timer);
	}, [playing, index, replay]);

	function select(next: number) {
		setPlaying(false);
		setIndex((next + catalog.length) % catalog.length);
		setReplay((old) => old + 1);
	}

	function onReady() {
		sync();
		const doc = frame.current?.contentDocument;
		const pause = () => setPlaying(false);
		doc?.addEventListener("pointerdown", pause, true);
		doc?.addEventListener("keydown", pause, true);
	}
	return (
		<main className="demo-width showcase">
			<aside className="catalog">
				<label className="catalog-search">
					<Icon name="search" size={18} />
					<input
						type="search"
						aria-label="搜索组件"
						placeholder="搜索组件"
						value={search}
						onChange={(e) => setSearch(e.target.value)}
					/>
				</label>
				<div ref={list} className="catalog-tree">
					{groups.map(([group, items]) => {
						const results = items.filter(([id, label]) =>
							(id + label).toLowerCase().includes(query),
						);
						return results.length ? (
							<section key={group}>
								<h2>{group}</h2>
								{results.map(([id, label, icon]) => (
									<button
										type="button"
										key={id}
										aria-current={id === name}
										onClick={() => select(findDemo(id))}
									>
										<Icon name={icon} size={19} />
										{label}
									</button>
								))}
							</section>
						) : null;
					})}
					{!catalog.some(([id, label]) =>
						(id + label).toLowerCase().includes(query),
					) && <p>未找到组件</p>}
				</div>
			</aside>
			<section className="player" aria-label="组件演示">
				<div className="player-head">
					<h2>
						{title}
						<code>{name}</code>
					</h2>
					<select
						className="catalog-select"
						data-fgui-dropdown=""
						aria-label="选择组件"
						value={name}
						onChange={(e) => select(findDemo(e.target.value))}
					>
						{groups.map(([group, items]) => (
							<optgroup key={group} label={group}>
								{items.map(([id, label]) => (
									<option key={id} value={id}>
										{label}
									</option>
								))}
							</optgroup>
						))}
					</select>
					<div className="playback">
						<button
							type="button"
							className="code-toggle"
							aria-pressed={code}
							aria-label={code ? "返回预览" : "查看代码"}
							title={code ? "返回预览" : "查看代码"}
							onClick={() => {
								setPlaying(false);
								setCode(!code);
							}}
						>
							<svg
								width="20"
								height="20"
								viewBox="0 0 24 24"
								aria-hidden="true"
								fill="none"
								stroke="currentColor"
								strokeWidth="1.8"
								strokeLinecap="round"
								strokeLinejoin="round"
							>
								<path d="M7 6 1.5 12 7 18M17 6l5.5 6-5.5 6M14 4l-4 16" />
							</svg>
							<span>{code ? "预览" : "代码"}</span>
						</button>
						<button
							type="button"
							className="restart"
							title="重新演示"
							aria-label="重新演示"
							onClick={() => {
								setCode(false);
								select(index);
							}}
						>
							<Icon name="restore" size={20} />
						</button>
						<button
							type="button"
							className="play"
							aria-label={playing ? "暂停播放" : "依次播放"}
							onClick={() => {
								if (!playing) {
									setCode(false);
									if (index === catalog.length - 1) setIndex(0);
									setReplay((r) => r + 1);
									setSearch("");
								}
								setPlaying(!playing);
							}}
						>
							<svg
								width="16"
								height="16"
								viewBox="0 0 16 16"
								fill="currentColor"
								aria-hidden="true"
							>
								<path
									d={
										playing
											? "M3 2h4v12H3zm6 0h4v12H9z"
											: "M4 2Q4 1 5 1.6L14 7.2Q15 8 14 8.8L5 14.4Q4 15 4 14Z"
									}
								/>
							</svg>
							<span>{playing ? "暂停播放" : "依次播放"}</span>
						</button>
					</div>
				</div>
				<iframe
					hidden={code}
					title="交互示例"
					src="?stage"
					ref={frame}
					onLoad={onReady}
				/>
				{code && <CodeExample key={name} name={name} />}
				<div className="player-foot">
					<p>
						{code
							? "React · TSX　安装组件包和基础包后，可直接用于 App.tsx。"
							: hint}
					</p>
					<div className="pager">
						<button
							type="button"
							aria-label="上一个"
							onClick={() => select(index - 1)}
						>
							<Icon name="back" size={20} />
						</button>
						<span>
							{index + 1} / {catalog.length}
						</span>
						<button
							type="button"
							aria-label="下一个"
							onClick={() => select(index + 1)}
						>
							<Icon name="next" size={20} />
						</button>
					</div>
				</div>
			</section>
		</main>
	);
}
