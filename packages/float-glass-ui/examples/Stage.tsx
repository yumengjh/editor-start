import { useEffect, useLayoutEffect, useRef, useState } from "react";
import * as UI from "../src";
import { catalog, type Demo, findDemo } from "./catalog";
import "./stage.css";

const albums = [
	{
		value: "lake",
		label: "湖泊",
		icon: "image",
		title: "布莱埃斯湖",
		place: "意大利 · 南蒂罗尔",
	},
	{
		value: "cabin",
		label: "山林",
		icon: "stack",
		title: "湖边的木屋",
		place: "意大利 · 多洛米蒂",
	},
	{
		value: "night",
		label: "星空",
		icon: "focus",
		title: "群山与银河",
		place: "意大利 · 阿尔卑斯山",
	},
] as const;

function Brightness({
	brightness,
	onChange,
}: {
	brightness: number;
	onChange(value: number): void;
}) {
	const [value, setValue] = useState(brightness);
	return (
		<UI.Slider
			label="照片亮度"
			value={value}
			min={35}
			max={120}
			formatValue={(n) => n + "%"}
			onChange={(n) => {
				setValue(n);
				onChange(n);
			}}
		/>
	);
}

function DemoContent({ demo, playing }: { demo: Demo; playing: boolean }) {
	const notice = useRef<ReturnType<typeof UI.toast> | null>(null);
	function notify(...args: Parameters<typeof UI.toast>) {
		notice.current = UI.toast(...args);
	}
	useLayoutEffect(() => () => notice.current?.close(), []);
	const [album, setAlbum] = useState<(typeof albums)[number]["value"]>("lake");
	const [pinned, setPinned] = useState(false);
	const [showPlace, setShowPlace] = useState(true);
	const [size, setSize] = useState(32);
	const [brightness, setBrightness] = useState(100);
	const [query, setQuery] = useState("");
	const [tags, setTags] = useState<string[]>(["lake"]);
	const [added, setAdded] = useState(false);
	const [removed, setRemoved] = useState(false);
	const [draft, setDraft] = useState("布莱埃斯湖");
	const [note, setNote] = useState("清晨的湖面像一面镜子。");
	const [busy, setBusy] = useState(false);
	useEffect(() => {
		if (!busy) return;
		const timer = window.setTimeout(() => {
			setBusy(false);
			setRemoved(false);
			notify("照片已保存");
		}, 1200);
		return () => window.clearTimeout(timer);
	}, [busy]);
	const [title, setTitle] = useState("");
	const [format, setFormat] = useState("铺满");
	const [icon, setIcon] = useState<UI.IconName>("image");
	const { show } = UI.useOverlays();
	const trigger = useRef<HTMLDivElement>(null);
	const current = albums.find((a) => a.value === album) ?? albums[0];
	const pin = () => {
		setPinned(!pinned);
		notify(pinned ? "已取消置顶" : "已置顶");
	};
	const remove = () => {
		setRemoved(true);
		notify("已移至最近删除", { label: "撤销", run: () => setRemoved(false) });
	};
	const menu: UI.MenuItem[][] = [
		[
			{
				label: pinned ? "取消置顶" : "置顶",
				icon: "pin",
				run: pin,
			},
			{ label: "保存照片", icon: "image", run: () => notify("已保存到相册") },
		],
		[{ label: "删除", icon: "trash", danger: true, run: remove }],
	];
	const pinButton = (
		<UI.IconButton
			icon="pin"
			label={pinned ? "取消置顶" : "置顶"}
			onClick={pin}
		/>
	);
	const zoom = (
		<UI.ToolbarGroup>
			<UI.IconButton
				icon="minus"
				label="缩小"
				disabled={size <= 18}
				onClick={() => setSize(size - 2)}
			/>
			<UI.IconButton
				icon="plus"
				label="放大"
				disabled={size >= 44}
				onClick={() => setSize(size + 2)}
			/>
		</UI.ToolbarGroup>
	);
	const search = (
		<UI.SearchField
			label="搜索相册"
			placeholder="搜索相册"
			clearLabel="清空"
			value={query}
			onChange={setQuery}
		/>
	);
	const ratios = [
		["铺满", "铺满"],
		["方形", "方形"],
		["竖幅", "竖幅"],
	] as const;
	const rows = albums
		.filter((a) => (a.title + a.label).includes(query.trim()))
		.map((a) => (
			<UI.ListRow
				key={a.value}
				label={a.title}
				icon={a.icon}
				description={a.place}
				current={album === a.value}
				onClick={() => setAlbum(a.value)}
			/>
		));
	const icons: UI.IconName[] = [
		"pin",
		"write",
		"image",
		"stack",
		"bell",
		"share",
		"search",
		"calendar",
	];

	// Demonstrate a change once. Any user interaction takes over immediately.
	useEffect(() => {
		const timers: number[] = [];
		if (
			demo === "TabBar" &&
			!window.matchMedia("(prefers-reduced-motion: reduce)").matches
		) {
			timers.push(
				window.setTimeout(() => setAlbum("cabin"), 1300),
				window.setTimeout(() => setAlbum("lake"), 2850),
			);
		}
		if (demo === "ToastHost") timers.push(window.setTimeout(remove, 300));
		const button = trigger.current?.querySelector("button");
		if (button)
			timers.push(
				window.setTimeout(
					() =>
						button.dispatchEvent(
							new MouseEvent("click", { bubbles: true, detail: 1 }),
						),
					240,
				),
			);
		const stop = () => timers.forEach((timer) => window.clearTimeout(timer));
		document.addEventListener("pointerdown", stop, true);
		document.addEventListener("keydown", stop, true);
		return () => {
			stop();
			document.removeEventListener("pointerdown", stop, true);
			document.removeEventListener("keydown", stop, true);
		};
	}, []);

	// Each step remounts with fresh state. Pausing playback cancels the pending cue.
	useEffect(() => {
		if (!playing) return;
		const sample = document.querySelector(".stage-sample");
		const click = (selector: string) =>
			sample?.querySelector<HTMLButtonElement>(selector)?.click();
		const cues: Partial<Record<Demo, () => void>> = {
			Segments: () => setFormat("方形"),
			Toolbar: () => setSize(40),
			ToolbarGroup: () => setSize(40),
			IconButton: pin,
			TextButton: () => notify("已完成"),
			Icon: () => setIcon("bell"),
			FilterChips: () => setTags(["lake", "cabin"]),
			Switch: () => setShowPlace(false),
			Stepper: () => setSize(36),
			Slider: () => setBrightness(55),
			Button: () => setBusy(true),
			TextField: () => setDraft("湖畔清晨"),
			TextArea: () => setNote("清晨的湖面像一面镜子。\n远处的山峰刚刚被照亮。"),
			Select: () => setAlbum("night"),
			Checkbox: () => setShowPlace(false),
			SearchField: () => setQuery("湖"),
			BottomBar: () => setQuery("旅行相册"),
			EmptyState: () => setAdded(true),
			MenuButton: () => click('[aria-haspopup="menu"]'),
			SettingsMenu: () =>
				document
					.querySelector<HTMLButtonElement>('[data-setting-id="size"]')
					?.click(),
			ListGroup: () => setAlbum("night"),
			ListRow: pin,
			SwipeRow: () =>
				sample
					?.querySelector(".ui-row")
					?.dispatchEvent(
						new MouseEvent("contextmenu", { bubbles: true, cancelable: true }),
					),
			Islands: pin,
			Screen: () =>
				sample?.querySelector(".ui-scroll")?.scrollTo({
					top: 200,
					behavior: window.matchMedia("(prefers-reduced-motion: reduce)")
						.matches
						? "instant"
						: "smooth",
				}),
		};
		const cue = cues[demo];
		if (!cue) return;
		const timer = window.setTimeout(cue, 1500);
		return () => window.clearTimeout(timer);
	}, [playing, demo]);

	function open(button: HTMLButtonElement) {
		const anchor = UI.from(button);
		const modal = { modal: true };
		switch (demo) {
			case "Popover":
				show(
					<UI.Popover anchor={anchor} label="亮度">
						<div className="stage-pop">
							<Brightness brightness={brightness} onChange={setBrightness} />
						</div>
					</UI.Popover>,
				);
				break;
			case "Menu":
				show(<UI.Menu anchor={anchor} label="照片操作" groups={menu} />);
				break;
			case "SettingsMenu":
				show(
					<UI.SettingsMenu
						anchor={anchor}
						label="设置"
						backLabel="返回"
						items={[
							{
								id: "size",
								label: "标题大小",
								value: size + " px",
								children: [24, 32, 40].map((n) => ({
									id: String(n),
									label: n + " px",
									checked: size === n,
									onSelect: () => setSize(n),
								})),
							},
							{
								id: "place",
								label: "显示地点",
								checked: showPlace,
								onSelect: () => setShowPlace(!showPlace),
							},
						]}
					/>,
				);
				break;
			case "ActionSheet":
				show(
					<UI.ActionSheet
						title={current.title}
						description={current.place}
						cancelLabel="取消"
						returnFocusTo={button}
						actions={menu.flat().map((action) => ({
							...action,
							id: action.label,
							onSelect: action.run,
						}))}
					/>,
					modal,
				);
				break;
			case "Sheet":
				show(
					<UI.Sheet title="照片信息">
						<div className="stage-info">
							<h3>{current.title}</h3>
							<p>{current.place}</p>
							<p>分类 · {current.label}</p>
						</div>
					</UI.Sheet>,
					modal,
				);
				break;
			case "Confirm":
				show(
					<UI.Confirm
						title="清空最近删除？"
						text="清空后将无法恢复这些照片。"
						action="清空"
						onAction={() => notify("已清空最近删除")}
					/>,
					modal,
				);
				break;
			case "FormDialog":
				show(
					<UI.FormDialog
						title="重命名照片"
						cancelLabel="取消"
						submitLabel="保存"
						errorLabel="保存失败"
						returnFocusTo={button}
						onSubmit={(data) => {
							const next = String(data.get("title")).trim();
							if (!next) throw new Error("标题不能为空");
							setTitle(next);
							notify("标题已保存");
						}}
					>
						<UI.TextField
							label="照片标题"
							required
							name="title"
							maxLength={24}
							defaultValue={title || current.title}
						/>
					</UI.FormDialog>,
					modal,
				);
				break;
		}
	}

	function example() {
		switch (demo) {
			case "TabBar":
				return (
					<UI.TabBar
						label="相册"
						items={albums}
						value={album}
						onChange={setAlbum}
					/>
				);
			case "ToastHost":
				return (
					<UI.ToolbarGroup>
						<UI.TextButton
							label="保存"
							icon="check"
							onClick={() => {
								setRemoved(false);
								notify("照片已保存");
							}}
						/>
						<UI.TextButton label="删除" icon="trash" danger onClick={remove} />
					</UI.ToolbarGroup>
				);
			case "Segments":
				return (
					<div className="ui-glass stage-pad">
						<UI.Segments
							label="显示比例"
							options={ratios}
							value={format}
							onChange={setFormat}
						/>
					</div>
				);
			case "Toolbar":
				return (
					<UI.Toolbar label="照片工具">
						{zoom}
						<UI.ToolbarGroup>
							{pinButton}
							<UI.MenuButton label="更多" icon="more" groups={menu} />
						</UI.ToolbarGroup>
					</UI.Toolbar>
				);
			case "ToolbarGroup":
				return zoom;
			case "IconButton":
				return <UI.ToolbarGroup>{pinButton}</UI.ToolbarGroup>;
			case "TextButton":
				return (
					<UI.ToolbarGroup>
						<UI.TextButton label="完成" onClick={() => notify("已完成")} />
						<UI.TextButton label="删除" danger onClick={remove} />
					</UI.ToolbarGroup>
				);
			case "Islands":
				return (
					<UI.Islands onBack={() => notify("已返回相册")}>
						{pinButton}
						<UI.MenuButton label="更多" icon="more" groups={menu} />
					</UI.Islands>
				);
			case "BottomBar":
				return (
					<UI.BottomBar>
						{search}
						<div className="ui-glass ui-round">
							<UI.IconButton
								label="添加"
								icon="plus"
								onClick={() => {
									notify(
										query.trim()
											? "已添加「" + query.trim() + "」"
											: "已添加相册",
									);
									setQuery("");
								}}
							/>
						</div>
					</UI.BottomBar>
				);
			case "Screen":
				return (
					<UI.Screen title="我的相册" note="按地点整理" actions={pinButton}>
						{["夏日旅行", "周末徒步", "摄影选集", "最近浏览"].map((label) => (
							<UI.ListGroup label={label} key={label}>
								{rows}
							</UI.ListGroup>
						))}
					</UI.Screen>
				);
			case "MenuButton":
				return (
					<UI.ToolbarGroup>
						<UI.MenuButton label="更多" icon="more" groups={menu} />
					</UI.ToolbarGroup>
				);
			case "Menu":
			case "SettingsMenu":
			case "Popover":
			case "Sheet":
			case "ActionSheet":
			case "Confirm":
			case "FormDialog":
				return (
					<div className="stage-trigger" ref={trigger}>
						<UI.ToolbarGroup>
							<UI.TextButton
								label={catalog[findDemo(demo)][1]}
								icon={demo === "FormDialog" ? "edit" : "more"}
								onClick={open}
							/>
						</UI.ToolbarGroup>
					</div>
				);
			case "Button":
				return (
					<div className="ui-glass stage-buttons">
						<UI.Button onClick={() => setRemoved(false)} disabled={busy}>
							重置
						</UI.Button>
						<UI.Button
							variant="danger"
							onClick={remove}
							disabled={busy || removed}
						>
							删除
						</UI.Button>
						<UI.Button
							variant="primary"
							loading={busy}
							loadingLabel="保存中"
							onClick={() => setBusy(true)}
						>
							保存
						</UI.Button>
					</div>
				);
			case "TextField":
				return (
					<div className="ui-glass stage-panel">
						<UI.TextField
							name="title"
							label="照片标题"
							value={draft}
							required
							maxLength={24}
							placeholder="输入照片标题"
							error={draft.trim() ? undefined : "请填写照片标题"}
							hint={draft.trim() ? "最多 24 个字符" : undefined}
							onChange={(e) => setDraft(e.currentTarget.value)}
						/>
					</div>
				);
			case "TextArea":
				return (
					<div className="ui-glass stage-panel">
						<UI.TextArea
							label="旅行笔记"
							name="note"
							value={note}
							maxLength={120}
							onChange={(e) => setNote(e.currentTarget.value)}
							hint={note.length + " / 120"}
						/>
					</div>
				);
			case "Select":
				return (
					<div className="ui-glass stage-panel">
						<UI.Select
							label="切换相册"
							name="album"
							value={album}
							onChange={(e) => {
								const next = albums.find(
									(a) => a.value === e.currentTarget.value,
								);
								if (next) setAlbum(next.value);
							}}
						>
							{albums.map((a) => (
								<option key={a.value} value={a.value} data-photo={a.value}>
									{a.label}
								</option>
							))}
						</UI.Select>
					</div>
				);
			case "Checkbox":
				return (
					<div className="ui-glass stage-pad">
						<UI.Checkbox
							label="显示拍摄地点"
							name="place"
							checked={showPlace}
							onChange={(e) => setShowPlace(e.currentTarget.checked)}
						/>
					</div>
				);
			case "SearchField":
				return (
					<div className="stage-search">
						{search}
						<div className="ui-card">
							{rows.length ? rows : <UI.EmptyState title="未找到相册" />}
						</div>
					</div>
				);
			case "FilterChips":
				return (
					<div className="ui-glass stage-pad">
						<UI.FilterChips
							label="筛选"
							options={albums}
							value={tags}
							onChange={setTags}
						/>
					</div>
				);
			case "Switch":
				return (
					<div className="ui-glass stage-pad">
						<UI.Switch
							label="显示地点"
							checked={showPlace}
							onChange={setShowPlace}
						/>
					</div>
				);
			case "Slider":
				return (
					<div className="ui-glass stage-panel">
						<UI.Slider
							label="照片亮度"
							value={brightness}
							min={35}
							max={120}
							formatValue={(n) => n + "%"}
							onChange={setBrightness}
						/>
					</div>
				);
			case "Stepper":
				return (
					<div className="ui-glass stage-pad">
						<UI.Stepper
							label="标题字号"
							value={size}
							min={18}
							max={44}
							step={2}
							decreaseLabel="缩小"
							increaseLabel="放大"
							formatValue={(n) => n + " px"}
							onChange={setSize}
						/>
					</div>
				);
			case "ListGroup":
				return (
					<div className="ui-glass stage-panel">
						<UI.ListGroup label="旅行相册">{rows}</UI.ListGroup>
					</div>
				);
			case "ListRow":
				return (
					<div className="ui-card stage-row">
						<UI.ListRow
							label={current.title}
							description={current.place}
							icon="image"
							trailing={pinButton}
							onClick={() => notify("已打开相册")}
						/>
					</div>
				);
			case "SwipeRow":
				return (
					<div className="ui-card stage-row">
						<UI.SwipeRow
							label="照片操作"
							onClick={() => notify("试试向左滑动")}
							lead={{ label: "置顶", short: "置顶", icon: "pin", run: pin }}
							actions={[
								{
									label: "删除",
									short: "删除",
									icon: "trash",
									danger: true,
									run: remove,
								},
							]}
						>
							<UI.Icon name="image" />
							<span className="ui-row-label">{current.title}</span>
						</UI.SwipeRow>
					</div>
				);
			case "EmptyState":
				return (
					<div className="ui-glass stage-panel">
						{added ? (
							<UI.ListRow
								label={current.title}
								icon="image"
								trailing={
									<UI.IconButton
										icon="trash"
										label="移除"
										onClick={() => setAdded(false)}
									/>
								}
							/>
						) : (
							<UI.EmptyState
								icon="image"
								title="相册还是空的"
								action={
									<UI.TextButton
										label="添加照片"
										icon="plus"
										onClick={() => setAdded(true)}
									/>
								}
							/>
						)}
					</div>
				);
			case "Icon":
				return (
					<div className="ui-glass stage-icons">
						<UI.Icon name={icon} size={44} />
						<code>{icon}</code>
						<div>
							{icons.map((i) => (
								<UI.IconButton
									key={i}
									label={i}
									icon={i}
									onClick={() => setIcon(i)}
								/>
							))}
						</div>
					</div>
				);
		}
	}
	return (
		<div className="stage" data-example={demo} data-format={format}>
			<div
				className="stage-photo"
				data-photo={album}
				key={album}
				style={{ filter: `brightness(${brightness}%)` }}
			/>
			{demo !== "Screen" && (
				<div className="stage-caption" key={current.title}>
					<h2 style={{ fontSize: size }}>
						{removed
							? "最近删除"
							: demo === "TextField"
								? draft.trim() || "未命名照片"
								: title || current.title}
					</h2>
					{showPlace && <p>{current.place}</p>}
				</div>
			)}
			<div className="stage-sample">{example()}</div>
			<UI.OverlayHost />
			<UI.ToastHost />
		</div>
	);
}

export function Stage() {
	const [step, setStep] = useState("");
	const [playing, setPlaying] = useState(false);
	useLayoutEffect(() => {
		const sync = () => {
			const { demo, replay } = document.documentElement.dataset;
			if (demo) setStep(demo + ":" + replay);
			setPlaying(document.documentElement.dataset.playing === "true");
		};
		sync();
		document.addEventListener("demochange", sync);
		return () => document.removeEventListener("demochange", sync);
	}, []);
	if (!step) return null;
	const demo = catalog[findDemo(step.split(":")[0])][0];
	return (
		<UI.UiProvider
			key={step}
			labels={{ cancel: "取消", close: "关闭", back: "返回" }}
		>
			<DemoContent demo={demo} playing={playing} />
		</UI.UiProvider>
	);
}
