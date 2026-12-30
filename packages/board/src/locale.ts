export type DeepPartial<T> = {
	[K in keyof T]?: T[K] extends object ? DeepPartial<T[K]> : T[K];
};

const zh = {
	board: "画板",
	done: "完成",
	undo: "撤销",
	redo: "重做",
	more: "更多",
	zoomIn: "放大",
	zoomOut: "缩小",
	zoomFit: "显示全部内容",
	zoomReset: "实际大小",
	tools: {
		label: "工具",
		draw: "绘图",
		sticky: "便笺",
		shape: "形状",
		text: "文本",
		image: "图片",
		pen: "钢笔",
		marker: "荧光笔",
		pencil: "铅笔",
		eraser: "橡皮擦",
		lasso: "套索",
		add: "添加",
		finish: "结束绘图",
	},
	shapes: {
		rounded: "圆角矩形",
		rect: "矩形",
		ellipse: "椭圆",
		triangle: "三角形",
		diamond: "菱形",
		parallelogram: "平行四边形",
		hexagon: "六边形",
		star: "五角星",
		bubble: "对话气泡",
		heart: "心形",
		cloud: "云朵",
		arrow: "箭头形状",
		line: "直线",
		lineArrow: "箭头",
		connector: "曲线箭头",
	},
	style: {
		color: "颜色",
		fill: "填充颜色",
		stroke: "描边",
		text: "文字",
		line: "线条",
		width: "粗细",
		size: "字号",
		smaller: "减小字号",
		larger: "增大字号",
		bold: "粗体",
		alignLeft: "左对齐",
		alignCenter: "居中",
		alignRight: "右对齐",
		solid: "实线",
		dashed: "虚线",
		straight: "直线",
		curved: "曲线",
		arrowStart: "起点箭头",
		arrowEnd: "终点箭头",
		none: "无",
		auto: "自动（随深浅色变化）",
		allColors: "全部颜色",
		custom: "自定颜色…",
	},
	actions: {
		edit: "编辑文字",
		duplicate: "复制一份",
		remove: "删除",
		copy: "拷贝",
		cut: "剪切",
		paste: "粘贴",
		selectAll: "全选",
		front: "移到最前",
		forward: "前移一层",
		backward: "后移一层",
		back: "移到最后",
		clear: "清空画板",
		exportPng: "导出为 PNG",
		exportSvg: "导出为 SVG",
	},
	background: {
		label: "背景",
		dots: "点阵",
		grid: "方格",
		lines: "横线",
		none: "空白",
	},
	block: {
		empty: "点按开始绘制",
		edit: "编辑画板",
		view: "查看画板",
		keywords: "画板 白板 手绘 涂鸦 流程图 无边记",
	},
	page: {
		title: "画笔",
		draw: "在文字上画",
		selected: "选中的内容",
		notKept: "图片没有传上去，先放在文档里了",
	},
	imageFailed: "图片添加失败",
	saveFailed: "画板没有保存成功，请先导出备份",
	exportFailed: "导出失败",
};

export type Messages = typeof zh;

const en: Messages = {
	board: "Board",
	done: "Done",
	undo: "Undo",
	redo: "Redo",
	more: "More",
	zoomIn: "Zoom in",
	zoomOut: "Zoom out",
	zoomFit: "Zoom to fit",
	zoomReset: "Actual size",
	tools: {
		label: "Tools",
		draw: "Draw",
		sticky: "Sticky note",
		shape: "Shapes",
		text: "Text",
		image: "Image",
		pen: "Pen",
		marker: "Marker",
		pencil: "Pencil",
		eraser: "Eraser",
		lasso: "Lasso",
		add: "Add",
		finish: "Finish drawing",
	},
	shapes: {
		rounded: "Rounded rectangle",
		rect: "Rectangle",
		ellipse: "Ellipse",
		triangle: "Triangle",
		diamond: "Diamond",
		parallelogram: "Parallelogram",
		hexagon: "Hexagon",
		star: "Star",
		bubble: "Speech bubble",
		heart: "Heart",
		cloud: "Cloud",
		arrow: "Block arrow",
		line: "Line",
		lineArrow: "Arrow",
		connector: "Curved arrow",
	},
	style: {
		color: "Color",
		fill: "Fill",
		stroke: "Outline",
		text: "Text",
		line: "Line",
		width: "Width",
		size: "Text size",
		smaller: "Smaller text",
		larger: "Larger text",
		bold: "Bold",
		alignLeft: "Align left",
		alignCenter: "Center",
		alignRight: "Align right",
		solid: "Solid",
		dashed: "Dashed",
		straight: "Straight",
		curved: "Curved",
		arrowStart: "Arrow at start",
		arrowEnd: "Arrow at end",
		none: "None",
		auto: "Automatic (follows light and dark)",
		allColors: "All colors",
		custom: "Custom color…",
	},
	actions: {
		edit: "Edit text",
		duplicate: "Duplicate",
		remove: "Delete",
		copy: "Copy",
		cut: "Cut",
		paste: "Paste",
		selectAll: "Select all",
		front: "Bring to front",
		forward: "Bring forward",
		backward: "Send backward",
		back: "Send to back",
		clear: "Clear board",
		exportPng: "Export as PNG",
		exportSvg: "Export as SVG",
	},
	background: {
		label: "Background",
		dots: "Dots",
		grid: "Grid",
		lines: "Lines",
		none: "Blank",
	},
	block: {
		empty: "Tap to start drawing",
		edit: "Edit board",
		view: "View board",
		keywords: "board whiteboard canvas draw sketch freeform diagram",
	},
	page: {
		title: "Pen",
		draw: "Draw over the text",
		selected: "Selected items",
		notKept:
			"The picture could not be uploaded. It is in the document for now.",
	},
	imageFailed: "The image could not be added",
	saveFailed: "The board could not be saved. Export a copy first.",
	exportFailed: "Export failed",
};

function merge<T extends object>(base: T, patch?: DeepPartial<T>): T {
	if (!patch) return base;
	const out = { ...base };
	for (const key of Object.keys(patch) as (keyof T)[]) {
		const value = patch[key] as unknown;
		if (value === undefined) continue;
		out[key] = (
			typeof value === "object" && value !== null
				? merge(base[key] as object, value)
				: value
		) as T[keyof T];
	}
	return out;
}

export function messagesFor(
	locale?: string,
	patch?: DeepPartial<Messages>,
): Messages {
	const language =
		locale ||
		(typeof document === "undefined" ? "" : document.documentElement.lang) ||
		(typeof navigator === "undefined" ? "" : navigator.language);
	return merge(/^zh\b/i.test(language) ? zh : en, patch);
}
