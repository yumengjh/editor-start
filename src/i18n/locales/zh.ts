export const zh = {
	app: {
		brand: "Folio",
		board: "画板",
		stickers: {
			label: "示例",
			fish: "小鱼",
			sleepy: "困了",
			heart: "爱心",
			star: "星星",
			coffee: "咖啡",
			sun: "太阳",
		},
		switchLocale: "EN",
		theme: {
			auto: "跟随系统",
			light: "浅色模式",
			dark: "深色模式",
			label: "主题：{{mode}}。点击切换主题。",
		},
		skin: {
			label: "外观",
			"float-glass": "外观：浮岛（点按换成默认）",
			default: "外观：默认（点按换成浮岛）",
		},
		backHome: "返回编辑器",
		loading: "正在加载编辑器…",
	},
	notFound: {
		title: "找不到这个页面",
		description: "页面可能已移动，或链接地址有误。",
	},
	seo: {
		home: {
			title: "编辑器",
			description:
				"Folio：极简、基于块的 Markdown 富文本编辑器，支持所见即所得、双栏对照、源码与预览模式。",
			keywords: "Markdown 编辑器, 富文本, 块编辑器, 所见即所得",
		},
	},
} as const;
