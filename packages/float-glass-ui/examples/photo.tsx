import * as Base from "@yumg/float-glass/react";
import { useLayoutEffect, useRef, useState } from "react";
import {
	Confirm,
	FormDialog,
	from,
	IconButton,
	MenuButton,
	type MenuItem,
	OverlayHost,
	SettingsMenu,
	Sheet,
	TextButton,
	ToastHost,
	Toolbar,
	ToolbarGroup,
	UiProvider,
	toast,
	useOverlays,
} from "../src";

export type Scene = "toolbar" | "menu" | "settings" | "confirm" | "form";
interface PhotoProps {
	original: boolean;
	scene: Scene;
}

function PhotoContent({ original, scene }: PhotoProps) {
	const { show, close } = useOverlays();
	const [title, setTitle] = useState("多洛米蒂山记");
	const [pinned, setPinned] = useState(false);
	const [deleted, setDeleted] = useState(false);
	const [size, setSize] = useState("标准");
	const [caption, setCaption] = useState(true);
	const bar = useRef<HTMLDivElement>(null);
	const sizes = ["紧凑", "标准", "大号"];

	function rename(trigger: HTMLElement) {
		function save(data: FormData) {
			const value = String(data.get("title")).trim();
			if (!value) throw new Error("请输入标题");
			setTitle(value);
		}
		const field = (
			<label>
				标题
				<input
					name="title"
					defaultValue={title}
					maxLength={30}
					required
					pattern=".*\S.*"
				/>
			</label>
		);
		show(
			original ? (
				<Base.Sheet title="重命名">
					<form
						className="ui-panel reference-form"
						onSubmit={(event) => {
							event.preventDefault();
							save(new FormData(event.currentTarget));
							close();
						}}
					>
						{field}
						<div className="ui-panel-row">
							<TextButton label="取消" onClick={() => close()} />
							<button className="ui-done" type="submit">
								保存
							</button>
						</div>
					</form>
				</Base.Sheet>
			) : (
				<FormDialog
					title="重命名"
					submitLabel="保存"
					cancelLabel="取消"
					errorLabel="保存失败"
					returnFocusTo={trigger}
					onSubmit={save}
				>
					{field}
				</FormDialog>
			),
			{ modal: true },
		);
	}

	function remove() {
		const Dialog = original ? Base.Confirm : Confirm;
		show(
			<Dialog
				title="删除这篇笔记？"
				text="删除后将无法恢复。"
				action="删除"
				onAction={() => setDeleted(true)}
			/>,
			{ modal: true },
		);
	}

	function settings(button: HTMLButtonElement) {
		const anchor = from(button);
		if (original) {
			show(
				<Base.Menu
					anchor={anchor}
					label="显示设置"
					groups={[
						[
							{
								label: `标题大小 · ${size}`,
								icon: "next",
								opens: true,
								run: () =>
									show(
										<Base.Menu
											anchor={anchor}
											label="标题大小"
											groups={[
												[
													{
														label: "返回",
														icon: "back",
														opens: true,
														run: () => settings(button),
													},
												],
												sizes.map((value) => ({
													label: value,
													checked: value === size,
													run: () => setSize(value),
												})),
											]}
										/>,
									),
							},
							{
								label: "显示地点",
								checked: caption,
								run: () => setCaption(!caption),
							},
						],
					]}
				/>,
			);
		} else {
			show(
				<SettingsMenu
					anchor={anchor}
					label="显示设置"
					backLabel="返回"
					items={[
						{
							id: "size",
							label: "标题大小",
							value: size,
							children: sizes.map((value) => ({
								id: value,
								label: value,
								checked: value === size,
								onSelect: () => setSize(value),
							})),
						},
						{
							id: "location",
							label: "显示地点",
							checked: caption,
							onSelect: () => setCaption(!caption),
						},
					]}
				/>,
			);
		}
	}

	function togglePin() {
		setPinned(!pinned);
		toast(pinned ? "已取消置顶" : "已置顶");
	}

	const pinLabel = pinned ? "取消置顶" : "置顶";
	const actions: MenuItem[][] = [
		[
			{
				label: "重命名",
				icon: "edit",
				opens: true,
				run: () =>
					rename(
						bar.current!.querySelector<HTMLButtonElement>(
							'[aria-label="更多"]',
						)!,
					),
			},
			{
				label: "复制标题",
				icon: "copy",
				run: async () => {
					try {
						await navigator.clipboard.writeText(title);
						toast("标题已复制");
					} catch {
						toast("浏览器未允许复制");
					}
				},
			},
			{ label: pinLabel, icon: "pin", run: togglePin },
		],
		[
			{
				label: "笔记信息",
				icon: "file",
				opens: true,
				run: () =>
					show(
						<Sheet title="笔记信息">
							<p>{title}</p>
							<p>地点 · 意大利，南蒂罗尔</p>
						</Sheet>,
						{ modal: true },
					),
			},
		],
		[{ label: "删除", danger: true, icon: "trash", opens: true, run: remove }],
	];

	useLayoutEffect(() => {
		// Open through each real trigger, including MenuButton's positioning logic.
		const trigger = (name: string) =>
			bar.current
				?.querySelector<HTMLButtonElement>(`[aria-label="${name}"]`)
				?.dispatchEvent(new MouseEvent("click", { bubbles: true, detail: 1 }));
		if (scene === "menu") trigger("更多");
		if (scene === "form") trigger("重命名");
		if (scene === "settings") trigger("显示设置");
		if (scene === "confirm") remove();
	}, []);

	const left = <IconButton icon="pin" label={pinLabel} onClick={togglePin} />;
	const right = (
		<>
			<IconButton icon="edit" label="重命名" onClick={rename} />
			<IconButton icon="settings" label="显示设置" onClick={settings} />
			{original ? (
				<Base.IconButton
					icon="more"
					label="更多"
					onClick={(button) =>
						show(
							<Base.Menu anchor={from(button)} label="更多" groups={actions} />,
						)
					}
				/>
			) : (
				<MenuButton label="更多" icon="more" groups={actions} />
			)}
		</>
	);
	return (
		<>
			<div className="photo">
				{deleted ? (
					<button
						type="button"
						className="ui-glass ui-btn ui-text"
						onClick={() => setDeleted(false)}
					>
						重新载入示例
					</button>
				) : (
					<>
						<div ref={bar} className="photo-bar">
							{original ? (
								<Base.Islands left={left}>{right}</Base.Islands>
							) : (
								<Toolbar label="笔记工具">
									<ToolbarGroup>{left}</ToolbarGroup>
									<ToolbarGroup>{right}</ToolbarGroup>
								</Toolbar>
							)}
						</div>
						<div className="caption" data-size={size}>
							<h2>{title}</h2>
							{caption && (
								<p>
									<svg viewBox="0 0 24 24" aria-hidden="true">
										<path d="M20 10c0 6-8 12-8 12S4 16 4 10a8 8 0 0 1 16 0Z" />
										<circle cx="12" cy="10" r="2.7" />
									</svg>
									意大利 · 南蒂罗尔
								</p>
							)}
						</div>
					</>
				)}
			</div>
			<OverlayHost />
			<ToastHost />
		</>
	);
}

export function Photo(props: PhotoProps) {
	return (
		<UiProvider labels={{ back: "返回", cancel: "取消", close: "关闭" }}>
			<PhotoContent {...props} />
		</UiProvider>
	);
}
