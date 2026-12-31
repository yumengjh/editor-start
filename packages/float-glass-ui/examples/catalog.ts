import type { IconName } from "../src";

export const groups = [
	[
		"导航与反馈",
		[
			["TabBar", "标签栏", "grid", "点击标签，或用左右方向键切换相册。"],
			[
				"ToastHost",
				"全局提示",
				"bell",
				"连续触发提示，或点击「撤销」恢复照片。",
			],
			["Segments", "分段选择", "stack", "切换照片的显示比例。"],
			[
				"Toolbar",
				"工具栏",
				"keyboard",
				"用方向键在工具组间移动，试试置顶和缩放。",
			],
			[
				"ToolbarGroup",
				"工具组",
				"selectAll",
				"同一组按钮共享一层玻璃，试试改变标题大小。",
			],
			[
				"Islands",
				"顶部浮岛",
				"sidebar",
				"点击左侧返回键或右侧按钮，查看浮岛反馈。",
			],
			[
				"BottomBar",
				"底部操作栏",
				"outline",
				"输入搜索内容，再点击右侧的添加按钮。",
			],
			[
				"Screen",
				"页面容器",
				"file",
				"上下滚动列表，观察工具岛在内容上方的效果。",
			],
		],
	],
	[
		"菜单与弹窗",
		[
			[
				"MenuButton",
				"菜单按钮",
				"more",
				"点击更多按钮打开菜单，再点空白处收起。",
			],
			["Menu", "操作菜单", "list", "使用上下方向键选择操作，按 Esc 收起。"],
			[
				"SettingsMenu",
				"设置菜单",
				"settings",
				"进入「标题大小」选择字号，或返回上一级。",
			],
			["Popover", "气泡面板", "move", "从按钮展开面板，调整照片亮度。"],
			["ActionSheet", "底部面板", "up", "选择一个操作，或点取消收起面板。"],
			["Confirm", "确认弹窗", "select", "试试取消与确认两种操作。"],
			[
				"FormDialog",
				"表单弹窗",
				"write",
				"输入新标题并保存，输入空格可查看错误提示。",
			],
			["Sheet", "内容弹窗", "read", "查看照片信息，点击关闭按钮返回。"],
		],
	],
	[
		"输入与选择",
		[
			[
				"TextField",
				"单行输入",
				"write",
				"修改照片标题，清空内容可查看校验提示。",
			],
			[
				"TextArea",
				"多行输入",
				"read",
				"记录拍摄时的心情，试试换行与字数统计。",
			],
			["Select", "下拉选择", "stack", "选择相册，背景和拍摄地点会一起切换。"],
			["Checkbox", "复选框", "check", "勾选或取消勾选，控制照片上的地点信息。"],
			[
				"SearchField",
				"搜索框",
				"search",
				"输入「湖」或「山」过滤相册，点击清空恢复。",
			],
			[
				"FilterChips",
				"筛选标签",
				"selectAll",
				"可以同时选择多个标签，再次点击取消选择。",
			],
			["Switch", "开关", "settings", "控制照片下方的地点信息。"],
			["Slider", "滑块", "focus", "拖动滑块或使用方向键调整照片亮度。"],
			["Stepper", "步进器", "plus", "点击加减按钮调节标题字号。"],
		],
	],
	[
		"列表与内容",
		[
			["ListGroup", "分组列表", "stack", "点击列表中的相册切换背景。"],
			[
				"ListRow",
				"列表行",
				"outline",
				"点击行尾按钮置顶，行与按钮可独立操作。",
			],
			[
				"SwipeRow",
				"侧滑行",
				"next",
				"向左拖动展开操作，向右拖动置顶，也可以长按或右键。",
			],
			["EmptyState", "空状态", "image", "点击添加照片，再移除它以回到空状态。"],
			["Button", "按钮", "check", "点击保存查看加载状态，试试重置和删除操作。"],
			["IconButton", "图标按钮", "pin", "点击图钉，切换置顶状态。"],
			["TextButton", "文字按钮", "edit", "试试普通操作和危险操作的按压反馈。"],
			["Icon", "图标", "scribble", "选择一个图标，查看名称和放大效果。"],
		],
	],
] as const satisfies readonly (readonly [
	string,
	readonly (readonly [string, string, IconName, string])[],
])[];

type CatalogItem = (typeof groups)[number][1][number];
export type Demo = CatalogItem[0];
export const catalog: CatalogItem[] = groups.flatMap(
	([, items]): readonly CatalogItem[] => items,
);
export function findDemo(value: string | null) {
	return Math.max(
		0,
		catalog.findIndex(([name]) => name === value),
	);
}
