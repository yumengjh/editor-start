import { useState } from "react";
import {
	Confirm,
	FormDialog,
	from,
	IconButton,
	MenuButton,
	OverlayHost,
	SettingsMenu,
	Sheet,
	TextButton,
	Toolbar,
	ToolbarGroup,
	UiProvider,
	useOverlays,
} from "../src";
import "../style.css";
import "./example.css";

const themes = { auto: "跟随系统", light: "浅色", dark: "深色" } as const;
type Theme = keyof typeof themes;

function DocumentExample() {
	const [history, setHistory] = useState({
		titles: ["海边的步行路线"],
		current: 0,
	});
	const [theme, setTheme] = useState<Theme>("auto");
	const [glass, setGlass] = useState(true);
	const { show } = useOverlays();
	const title = history.titles[history.current];

	function rename(trigger: HTMLButtonElement) {
		show(
			<FormDialog
				title="重命名"
				submitLabel="保存"
				cancelLabel="取消"
				errorLabel="保存失败"
				returnFocusTo={trigger}
				onSubmit={async (data) => {
					const next = String(data.get("title") ?? "").trim();
					if (!next) throw new Error("请输入笔记名称");
					// Simulate a local save so the pending state can be tried in the example.
					await new Promise((resolve) => setTimeout(resolve, 250));
					setHistory((old) =>
						next === old.titles[old.current]
							? old
							: {
									titles: [...old.titles.slice(0, old.current + 1), next],
									current: old.current + 1,
								},
					);
				}}
			>
				<label>
					笔记名称
					<input name="title" defaultValue={title} required />
				</label>
			</FormDialog>,
			{ modal: true },
		);
	}

	function settings(trigger: HTMLButtonElement) {
		show(
			<SettingsMenu
				anchor={from(trigger)}
				label="更多"
				backLabel="返回"
				items={[
					{
						id: "theme",
						label: "主题",
						value: themes[theme],
						children: (Object.keys(themes) as Theme[]).map((key) => ({
							id: key,
							label: themes[key],
							checked: theme === key,
							onSelect: () => setTheme(key),
						})),
					},
					{
						id: "glass",
						label: "毛玻璃",
						checked: glass,
						onSelect: () => setGlass(!glass),
					},
				]}
			/>,
		);
	}

	return (
		<div
			className="example-page"
			data-skin="float-glass"
			data-theme={theme}
			data-glass={glass ? undefined : "off"}
		>
			<header>
				<Toolbar label="笔记工具">
					<ToolbarGroup label="编辑历史">
						<TextButton
							label="撤销"
							disabled={history.current === 0}
							onClick={() =>
								setHistory((old) => ({ ...old, current: old.current - 1 }))
							}
						/>
						<TextButton
							label="重做"
							disabled={history.current + 1 === history.titles.length}
							onClick={() =>
								setHistory((old) => ({ ...old, current: old.current + 1 }))
							}
						/>
					</ToolbarGroup>
					<ToolbarGroup label="笔记操作">
						<IconButton icon="edit" label="重命名" onClick={rename} />
						<MenuButton
							icon="file"
							label="文件"
							groups={[
								[
									{
										label: "笔记信息",
										icon: "read",
										opens: true,
										run: () =>
											show(
												<Sheet title="笔记信息">
													<p>{title}</p>
													<p>本次会话共 {history.titles.length} 个版本</p>
												</Sheet>,
												{ modal: true },
											),
									},
									{
										label: "清除历史",
										icon: "trash",
										danger: true,
										disabled: history.titles.length < 2,
										opens: true,
										run: () =>
											show(
												<Confirm
													title="清除编辑历史？"
													text="保留当前名称，以前的版本将无法恢复。"
													action="清除"
													onAction={() =>
														setHistory({ titles: [title], current: 0 })
													}
												/>,
												{ modal: true },
											),
									},
								],
							]}
						/>
						<IconButton icon="more" label="更多" onClick={settings} />
					</ToolbarGroup>
				</Toolbar>
			</header>
			<main>
				<p className="example-section">步行笔记</p>
				<h1>{title}</h1>
				<p>从旧码头向东走。经过第一座灯塔后，沿木栈道下到海滩。</p>
				<section aria-label="路线">
					<h2>沿途停靠</h2>
					<ol>
						<li>旧码头</li>
						<li>白色灯塔</li>
						<li>东侧海滩</li>
					</ol>
				</section>
			</main>
			<OverlayHost />
		</div>
	);
}

export function NotesExample() {
	return (
		<UiProvider labels={{ back: "返回", close: "关闭", cancel: "取消" }}>
			<DocumentExample />
		</UiProvider>
	);
}
