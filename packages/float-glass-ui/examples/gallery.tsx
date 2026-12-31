import { useState } from "react";
import {
	ActionSheet,
	EmptyState,
	FilterChips,
	FormDialog,
	Icon,
	IconButton,
	ListGroup,
	ListRow,
	OverlayHost,
	SearchField,
	Slider,
	Stepper,
	Switch,
	TabBar,
	TextButton,
	ToastHost,
	UiProvider,
	useOverlays,
	toast,
} from "../src";
import "./gallery.css";

const tabs = [
	{ value: "all", label: "全部", icon: "list", panelId: "collection" },
	{ value: "pinned", label: "置顶", icon: "pin", panelId: "collection" },
	{ value: "settings", label: "外观", icon: "settings", panelId: "collection" },
] as const;
const filters = ["湖泊", "山林", "夜景"].map((value) => ({
	value,
	label: value,
}));
const entries = [
	{ id: "lake", title: "泛舟碧湖", place: "意大利 · 布莱埃斯湖", tag: "湖泊" },
	{
		id: "cabin",
		title: "雾中的小木屋",
		place: "意大利 · 南蒂罗尔",
		tag: "山林",
	},
	{
		id: "night",
		title: "在群山间等银河",
		place: "意大利 · 阿尔卑斯山",
		tag: "夜景",
	},
	{ id: "boats", title: "清晨的码头", place: "意大利 · 多洛米蒂", tag: "湖泊" },
	{ id: "valley", title: "穿过松林", place: "加拿大 · 落基山脉", tag: "山林" },
];

type Entry = (typeof entries)[number];

function Collection() {
	const { show } = useOverlays();
	const [tab, setTab] = useState<(typeof tabs)[number]["value"]>("all");
	const [notes, setNotes] = useState(entries);
	const [selected, setSelected] = useState(entries[0].id);
	const [pinned, setPinned] = useState(["night"]);
	const [query, setQuery] = useState("");
	const [tags, setTags] = useState<string[]>([]);
	const [size, setSize] = useState(34);
	const [brightness, setBrightness] = useState(100);
	const [location, setLocation] = useState(true);

	const current = notes.find((entry) => entry.id === selected) ?? notes[0];
	const visible = notes.filter(
		(entry) =>
			(tab !== "pinned" || pinned.includes(entry.id)) &&
			(!tags.length || tags.includes(entry.tag)) &&
			(entry.title + entry.place)
				.toLowerCase()
				.includes(query.trim().toLowerCase()),
	);

	function resetFilters() {
		setTags([]);
		setQuery("");
	}

	function rename(entry: Entry, button: HTMLButtonElement) {
		show(
			<FormDialog
				title="重命名手记"
				submitLabel="保存"
				cancelLabel="取消"
				errorLabel="保存失败"
				returnFocusTo={button}
				onSubmit={(data) => {
					const title = String(data.get("title") ?? "").trim();
					if (!title) throw new Error("请输入标题");
					setNotes((rows) =>
						rows.map((row) => (row.id === entry.id ? { ...row, title } : row)),
					);
				}}
			>
				<label>
					标题
					<input
						name="title"
						required
						defaultValue={entry.title}
						maxLength={24}
					/>
				</label>
			</FormDialog>,
			{ modal: true },
		);
	}

	function actions(entry: Entry, button: HTMLButtonElement) {
		const isPinned = pinned.includes(entry.id);
		show(
			<ActionSheet
				title={entry.title}
				description={entry.place}
				cancelLabel="取消"
				returnFocusTo={button}
				actions={[
					{
						id: "pin",
						label: isPinned ? "取消置顶" : "置顶手记",
						icon: "pin",
						onSelect: () => {
							setPinned((old) =>
								isPinned
									? old.filter((id) => id !== entry.id)
									: [entry.id, ...old],
							);
							toast(isPinned ? "已取消置顶" : "已加入置顶");
						},
					},
					{
						id: "rename",
						label: "重命名",
						icon: "edit",
						onSelect: () => rename(entry, button),
					},
					{
						id: "delete",
						label: "删除手记",
						icon: "trash",
						danger: true,
						onSelect: () => {
							setNotes((rows) => rows.filter((row) => row.id !== entry.id));
							toast("手记已删除", {
								label: "撤销",
								run: () => {
									setNotes((rows) => {
										const restored = [...rows];
										restored.splice(notes.indexOf(entry), 0, entry);
										return restored;
									});
								},
							});
						},
					},
				]}
			/>,
			{ modal: true },
		);
	}

	const empty = notes.length === 0;
	const noPins =
		tab === "pinned" && !notes.some((entry) => pinned.includes(entry.id));
	const label = tabs.find((item) => item.value === tab)?.label ?? "";
	return (
		<main className="demo-width gallery">
			<div className="gallery-scene" data-photo={current?.id ?? "lake"}>
				<div
					className="gallery-photo"
					style={{ filter: `brightness(${brightness}%)` }}
				/>
				{current && (
					<div className="gallery-caption">
						<h2 style={{ fontSize: size }}>{current.title}</h2>
						{location && <p>{current.place}</p>}
					</div>
				)}
				<div className="gallery-browser">
					<TabBar label="手记导航" items={tabs} value={tab} onChange={setTab} />
					<div id="collection" key={tab} role="tabpanel" aria-label={label}>
						{tab === "settings" ? (
							<div className="ui-glass gallery-settings">
								<ListGroup label="照片显示">
									<ListRow
										label="标题字号"
										trailing={
											<Stepper
												label="标题字号"
												decreaseLabel="缩小字号"
												increaseLabel="放大字号"
												value={size}
												min={20}
												max={48}
												step={2}
												onChange={setSize}
											/>
										}
									/>
									<ListRow
										label="显示地点"
										trailing={
											<Switch
												hideLabel
												label="显示地点"
												checked={location}
												onChange={setLocation}
											/>
										}
									/>
								</ListGroup>
								<Slider
									label="照片亮度"
									min={40}
									max={130}
									value={brightness}
									formatValue={(n) => n + "%"}
									onChange={setBrightness}
								/>
								<TextButton
									label="恢复默认"
									icon="restore"
									onClick={() => {
										setBrightness(100);
										setSize(34);
										setLocation(true);
									}}
								/>
							</div>
						) : (
							<>
								<SearchField
									label="搜索手记"
									placeholder="搜索手记或地点"
									clearLabel="清空搜索"
									value={query}
									onChange={setQuery}
								/>
								<div className="ui-glass gallery-results">
									<FilterChips
										label="景色"
										options={filters}
										value={tags}
										onChange={setTags}
									/>
									{visible.length ? (
										<ListGroup label={tab === "all" ? "旅行手记" : "置顶手记"}>
											{visible.map((entry) => (
												<ListRow
													current={entry.id === current?.id}
													key={entry.id}
													label={entry.title}
													description={entry.place}
													icon={
														<span data-photo={entry.id} className="thumb" />
													}
													onClick={() => setSelected(entry.id)}
													trailing={
														<IconButton
															icon="more"
															label={entry.title + "的操作"}
															onClick={(button) => actions(entry, button)}
														/>
													}
												/>
											))}
										</ListGroup>
									) : (
										<EmptyState
											title={
												empty
													? "还没有手记"
													: noPins
														? "暂无置顶手记"
														: "未找到手记"
											}
											icon={noPins ? "pin" : "search"}
											action={
												<TextButton
													label={
														empty
															? "重新载入示例"
															: noPins
																? "查看全部"
																: "清除筛选"
													}
													onClick={() => {
														if (empty) setNotes(entries);
														if (empty || noPins) setTab("all");
														resetFilters();
													}}
												/>
											}
										/>
									)}
								</div>
							</>
						)}
					</div>
				</div>
			</div>
			<div className="gallery-links">
				<span>点击手记切换照片，点行尾的「•••」打开操作面板</span>
				<a href="?note">
					笔记示例 <Icon name="next" size={16} />
				</a>
			</div>
			<OverlayHost />
			<ToastHost />
		</main>
	);
}

export function Gallery() {
	return (
		<UiProvider labels={{ back: "返回", cancel: "取消", close: "关闭" }}>
			<Collection />
		</UiProvider>
	);
}
