# 浮岛毛玻璃（Float Glass）：UI 设计规范

这是给写界面的 agent 和开发者的规范，从画板 `packages/board` 的源码里提取，可以单独复制到任何项目。代码块可直接使用，不依赖画板。

- **必须 / 禁止**：没有商量余地。确实做不到时停下来问，不要自己换一种做法。
- **默认**：没有理由就照做，有理由可以改，要说明。
- 规范没写到的情况，按第 1 节的原则推导，并优先用已有的组件拼，不发明新组件。

全文分两部分：**第一部分**是设计规范，写任何界面都必须遵守；**第二部分**是画板的全部功能与细节，重做类似功能或拿不准细节时查。

# 第一部分：设计规范

## 0. 这个风格叫什么

它没有唯一的官方名字。准确的描述是：**iOS / iPadOS 系统风格 + 毛玻璃材质（frosted glass，苹果叫 Material）+ 浮动工具栏 + 弹簧动效**，最接近的参照是苹果的无边记（Freeform）。本文给它起名“浮岛毛玻璃”，方便引用。

| 容易混淆的词 | 区别 |
| --- | --- |
| Glassmorphism | 网上常见的做法是彩色渐变背景加很透的卡片。这里背景是安静的浅灰或深灰，玻璃有 76% 不透明，先保证能看清 |
| Liquid Glass（iOS 26） | 会折射、有扫光。这里的玻璃默认不折射，只有模糊、提饱和度和一条细亮边；折射和扫光是可选的，见 16.2.1 |
| 扁平 / Material Design | 没有悬浮按钮的大色块、涟漪和大写按钮文字 |

向 AI 描述时可以说：

> iOS Freeform 风格：内容铺满，控件是悬浮在内容上的毛玻璃胶囊；圆润线性图标；系统蓝只表示“当前”和“主要操作”；弹层从触发它的按钮处带弹簧长出来。严格遵守 float-glass-ui.md。

## 1. 十条原则

1. **内容是主角，控件浮在上面。** 内容铺满整个区域，控件是几座小岛，不画占满整行的顶栏、侧栏。
2. **一座岛只装一组相关的事。** 撤销和重做一座，更多一座，工具一座。岛之间留空，不用线隔开。
3. **材质只有一种。** 所有浮着的东西用同一个 `.ui-glass`。玻璃上不再叠玻璃，里面的分组用半透明灰底。
4. **颜色留给内容。** 控件是黑白灰。蓝色只表示当前状态和主要操作，红色只表示删除类操作。
5. **一切从触发处长出来。** 弹层的缩放原点就是按钮中心，全屏页从被点的元素处展开。用户始终知道东西从哪来、回哪去。
6. **按下立刻有反应，松开带一点回弹。** 只回弹一次，幅度约 4.5%。
7. **出现可以活泼，消失必须干脆。** 进入约 380 ms 带弹簧，离开约 160 ms 不带。
8. **当前用不到的不显示。** 没有选中就没有选择条；进入绘图时工具岛换成笔盒，两者不同时出现。
9. **能撤销的就不确认。** 删除、清空直接执行，靠撤销找回。只有不可撤销的操作才弹确认。
10. **手指优先。** 每个操作都能用触摸完成；悬停效果只是锦上添花，不承载信息。

## 2. 令牌

必须通过变量取色，禁止在组件里另写颜色。换品牌色只改 `--ui-accent`（深浅两套）。

```css
.ui {
	--ui-paper: #fbfbfd; /* 内容底色 */
	--ui-ink: #1c1c1e; /* 文字、图标 */
	--ui-soft: #6c6c70; /* 次要文字 */
	--ui-accent: #007aff; /* 当前状态、主要操作 */
	--ui-danger: #ff3b30; /* 删除、清空 */
	--ui-glass: rgb(255 255 255 / 0.76);
	--ui-rim: rgb(255 255 255 / 0.9); /* 玻璃上沿的亮边 */
	--ui-edge: rgb(0 0 0 / 0.07); /* 玻璃外沿的细边 */
	--ui-fill: rgb(118 118 128 / 0.13); /* 悬停、打开、分组底 */
	--ui-press: rgb(118 118 128 / 0.2); /* 按下 */
	--ui-raised: #fff; /* 分段控件里浮起的一格 */
	--ui-line: rgb(60 60 67 / 0.16); /* 分隔线 */
	--ui-mark: rgb(60 60 67 / 0.17); /* 背景点阵 */
	--ui-shadow: 0 8px 30px rgb(20 25 45 / 0.13), 0 1px 4px rgb(20 25 45 / 0.07);
	--ui-blur: blur(22px) saturate(1.8); /* 关闭毛玻璃时换成 none，见 A7 */
	--ui-spring: cubic-bezier(0.34, 1.36, 0.5, 1); /* 不用 linear()，原因见 16.9 */
	--ui-font:
		-apple-system, BlinkMacSystemFont, "SF Pro Text", "PingFang SC",
		"Helvetica Neue", "Segoe UI", "Microsoft YaHei", "Noto Sans SC", sans-serif;
}
.ui[data-theme="dark"] {
	--ui-paper: #1c1c1e;
	--ui-ink: #fff;
	--ui-soft: #a1a1a8;
	--ui-accent: #0a84ff;
	--ui-danger: #ff453a;
	--ui-glass: rgb(50 50 54 / 0.76);
	--ui-rim: rgb(255 255 255 / 0.13);
	--ui-edge: rgb(0 0 0 / 0.4);
	--ui-fill: rgb(118 118 128 / 0.28);
	--ui-press: rgb(118 118 128 / 0.42);
	--ui-raised: #6a6a70;
	--ui-line: rgb(235 235 245 / 0.16);
	--ui-mark: rgb(235 235 245 / 0.15);
	--ui-shadow: 0 8px 30px rgb(0 0 0 / 0.42), 0 1px 4px rgb(0 0 0 / 0.3);
}
```

要跟随系统时，把深色那组变量在 `@media (prefers-color-scheme: dark)` 里对 `.ui[data-theme="auto"]` 再写一遍。

**深色不是反色。** 玻璃是比底色亮的灰，亮边变弱，阴影加重，蓝和红换成更亮的一档。

### 内容用的颜色

只用于内容和取色器，不用于控件。

| 用途 | 颜色 |
| --- | --- |
| 鲜明（线条、标签） | `#8e8e93` `#ff3b30` `#ff9500` `#ffcc00` `#34c759` `#00c7be` `#007aff` `#5856d6` `#af52de` `#ff2d55` `#a2845e` |
| 浅底（填充） | `#ffffff` `#e5e5ea` `#ffd9d6` `#ffe6c7` `#fff3c2` `#d8f5df` `#d9ebff` `#e3e2fb` `#f2e1fa` |
| 便笺 | `#ffe27a` `#ffd0a3` `#ffc4d6` `#dccbff` `#b9e0ff` `#c5eeb0` `#e7e7ea` |

内容卡片的配法：**浅底 + 同色系鲜明描边 2px + 深色文字**，例如 `#d9ebff` 配 `#007aff`。

### 字

| 用途 | 字号 / 字重 |
| --- | --- |
| 默认、菜单项 | 15px / 400，行高 1.35 |
| 主按钮（完成） | 16px / 600 |
| 面板里的说明、提示条 | 14px / 400 |
| 分段控件、数值 | 13px / 400–500 |

- 界面的文字只用系统字体，禁止引入网络字体。例外有两个，都要用到才下载，或随应用打包：emoji 可以换成统一的一套，做成用户能关的选项；用户写的**正文**可以选字体，默认仍是系统的，设备有的先用设备的。选字体的按钮和菜单里，除了字体的名字可以用它自己写，其余不变。
- 会变的数字必须用 `font-variant-numeric: tabular-nums`，避免抖动。
- 控件里不用粗体区分层级，靠位置和灰度。

### 圆角

规则：**胶囊按钮的圆角 = 高度 ÷ 2；容器圆角 ≈ 里面按钮的圆角 + 内边距。** 这样内外两条弧线同心。

| 元素 | 圆角 |
| --- | --- |
| 44px 按钮 / 选择条里 38px 高的按钮 | 22 / 19 |
| 工具岛（内边距 5，按钮圆角 25） | 30 |
| 选择条（内边距 3） | 23 |
| 默认的岛 | 26 |
| 弹层、菜单 | 22 |
| 菜单项 | 13 |
| 面板里的格子按钮 | 14 |
| 分段控件外框 / 每一格 | 11 / 9 |
| 嵌在文档里的卡片 | 14 |
| 便笺（要像纸，不像按钮） | 6 |

### 间距

离屏幕边 12px；底部工具岛 14px；弹层离触发按钮 12px；弹层离屏幕边至少 8px；面板内边距 14px、行距 12px。贴边的值都要加 `env(safe-area-inset-*)`。浏览器自己的栏隔在中间时，这个值可能是错的（iPhone 上的 Chrome 会报告整个屏幕的），网页要用 `@yumg/float-glass` 的 `fitSafeArea()` 改正，所以样式里只写 `--ui-safe-*`，不直接写 `env()`。

## 3. 布局

```text
┌──────────────────────────────────────────┐
│ (撤销 重做)                 (更多) [完成] │  离边 12
│                                          │
│              内容铺满整个区域              │
│          (选择条：跟着选中的东西)          │
│                                          │
│ (− 100% +)     ( 工 具 岛 )               │  离底 14–18
└──────────────────────────────────────────┘
```

| 位置 | 放什么 |
| --- | --- |
| 左上 | 撤销、重做，或返回 |
| 右上 | “更多”菜单；最右是唯一的蓝色主按钮 |
| 底部居中 | 主工具岛，3–6 个图标 |
| 左下 | 视图状态，例如缩放 |
| 选中内容附近 | 针对它的操作 |

- 屏幕上同时最多一个蓝色实心按钮。
- 容器窄于 720px 时去掉左下角的岛，手机上改用手势。用容器查询，不用视口宽度，这样嵌在页面里也正确。
- 默认背景是 `--ui-paper` 加点阵。点距随场景定，画板里随缩放变化。

## 4. 组件

```css
.ui {
	position: relative;
	container: ui / size;
	width: 100%;
	height: 100%;
	overflow: hidden;
	background: radial-gradient(circle, var(--ui-mark) 1.1px, transparent 1.6px)
		0 0 / 24px 24px var(--ui-paper);
	color: var(--ui-ink);
	font: 400 15px / 1.35 var(--ui-font);
	-webkit-font-smoothing: antialiased;
	-webkit-tap-highlight-color: transparent;
}
.ui * {
	box-sizing: border-box;
}
/* 所有浮着的东西都在这一层；空白处的点击穿透到内容。 */
.ui-layer {
	position: absolute;
	inset: 0;
	overflow: hidden;
	pointer-events: none;
	-webkit-user-select: none;
	user-select: none;
}
.ui-layer > * {
	pointer-events: auto;
}

/* 材质 */
.ui-glass {
	border-radius: 26px;
	background: var(--ui-glass);
	box-shadow:
		inset 0 0.5px 0 0.5px var(--ui-rim),
		0 0 0 0.5px var(--ui-edge),
		var(--ui-shadow);
	-webkit-backdrop-filter: blur(22px) saturate(1.8);
	backdrop-filter: blur(22px) saturate(1.8);
}

/* 按钮 */
.ui button {
	margin: 0;
	padding: 0;
	border: 0;
	background: none;
	color: inherit;
	font: inherit;
	cursor: pointer;
	touch-action: manipulation;
}
.ui button:disabled {
	opacity: 0.3;
	cursor: default;
}
.ui :is(button, input):focus-visible {
	outline: 2.5px solid var(--ui-accent);
	outline-offset: 1px;
}
.ui .ui-btn {
	display: grid;
	place-items: center;
	width: 44px;
	height: 44px;
	border-radius: 22px;
	transition:
		background 0.18s,
		scale 0.4s var(--ui-spring);
}
@media (hover: hover) {
	.ui .ui-btn:hover:not(:disabled) {
		background: var(--ui-fill);
	}
}
.ui .ui-btn[aria-expanded="true"] {
	background: var(--ui-fill);
	color: var(--ui-accent);
}
.ui .ui-btn:active:not(:disabled) {
	background: var(--ui-press);
	scale: 0.9;
}
.ui .ui-done {
	height: 44px;
	padding: 0 19px;
	border-radius: 22px;
	background: var(--ui-accent);
	box-shadow: var(--ui-shadow);
	color: #fff;
	font-weight: 600;
	font-size: 16px;
	transition:
		filter 0.18s,
		scale 0.4s var(--ui-spring);
}
.ui .ui-done:active {
	filter: brightness(0.9);
	scale: 0.95;
}

/* 岛 */
.ui-top-left,
.ui-top-right {
	position: absolute;
	top: calc(12px + env(safe-area-inset-top));
	display: flex;
	align-items: center;
}
.ui-top-left {
	left: calc(12px + env(safe-area-inset-left));
}
.ui-top-right {
	right: calc(12px + env(safe-area-inset-right));
	gap: 10px;
}
.ui-dock {
	position: absolute;
	bottom: calc(14px + env(safe-area-inset-bottom));
	left: 50%;
	display: flex;
	gap: 4px;
	padding: 5px;
	border-radius: 30px;
	translate: -50% 0;
	transition:
		translate 0.5s var(--ui-spring),
		scale 0.5s var(--ui-spring),
		opacity 0.2s,
		visibility 0.2s;
}
/* 换成另一座岛时：下沉、缩小、淡出，另一座同时反向进来。 */
.ui-dock[data-open="false"] {
	translate: -50% 30%;
	scale: 0.86;
	opacity: 0;
	visibility: hidden;
}
.ui .ui-dock .ui-btn {
	width: 50px;
	height: 48px;
	border-radius: 25px;
}
/* 选择条：用 translate 定位到选中的东西旁边。 */
.ui-bar {
	position: absolute;
	top: 0;
	left: 0;
	display: flex;
	align-items: center;
	gap: 1px;
	padding: 3px;
	border-radius: 23px;
	transform-origin: 50% 100%;
	transition:
		opacity 0.16s,
		scale 0.36s var(--ui-spring),
		visibility 0.16s;
}
.ui-bar[data-open="false"] {
	opacity: 0;
	scale: 0.9;
	visibility: hidden;
}
.ui .ui-bar .ui-btn {
	width: 40px;
	height: 38px;
	border-radius: 19px;
}
.ui-bar svg {
	width: 21px;
	height: 21px;
}
.ui-sep {
	width: 1px;
	height: 20px;
	margin: 0 4px;
	background: var(--ui-line);
}

/* 弹层 */
.ui-popover {
	position: absolute;
	max-width: calc(100% - 16px);
	max-height: calc(100% - 16px);
	overflow: auto;
	overscroll-behavior: contain;
	border-radius: 22px;
	scrollbar-width: none;
	transition:
		opacity 0.18s,
		scale 0.38s var(--ui-spring);
}
@starting-style {
	.ui-popover {
		opacity: 0;
		scale: 0.8;
	}
}
.ui-popover[data-closing] {
	opacity: 0;
	scale: 0.92;
	transition-timing-function: ease;
	transition-duration: 0.16s;
}

/* 菜单：文字在左，图标在右 */
.ui-menu {
	width: 238px;
	padding: 6px 0;
}
.ui-menu hr {
	height: 1px;
	margin: 6px 18px;
	border: 0;
	background: var(--ui-line);
}
.ui .ui-item {
	display: flex;
	align-items: center;
	justify-content: space-between;
	width: calc(100% - 12px);
	min-height: 40px;
	margin: 0 6px;
	padding: 0 12px;
	border-radius: 13px;
	text-align: start;
}
.ui-item svg {
	width: 20px;
	height: 20px;
}
@media (hover: hover) {
	.ui .ui-item:hover:not(:disabled) {
		background: var(--ui-fill);
	}
}
.ui .ui-item:is(:active:not(:disabled), :focus-visible) {
	background: var(--ui-press);
}
.ui .ui-danger {
	color: var(--ui-danger);
}

/* 面板与面板里的控件 */
.ui-panel {
	display: grid;
	gap: 12px;
	padding: 14px;
}
.ui-row {
	display: flex;
	align-items: center;
	justify-content: space-between;
	gap: 14px;
	color: var(--ui-soft);
	font-size: 14px;
}
.ui-segments {
	display: flex;
	padding: 2px;
	border-radius: 11px;
	background: var(--ui-fill);
}
.ui .ui-segment {
	display: grid;
	flex: 1;
	place-items: center;
	height: 32px;
	padding: 0 6px;
	border-radius: 9px;
	font-size: 13px;
	transition: background 0.2s;
}
.ui .ui-segment[aria-pressed="true"] {
	background: var(--ui-raised);
	box-shadow: 0 2px 7px rgb(0 0 0 / 0.13);
}
.ui .ui-toggle {
	display: grid;
	place-items: center;
	height: 36px;
	border-radius: 11px;
	background: var(--ui-fill);
	transition: background 0.2s;
}
.ui .ui-toggle[aria-pressed="true"] {
	background: var(--ui-accent);
	color: #fff;
}
/* --ui-share 是已滑过的比例，例如 40%，在 input 事件里更新。 */
.ui-slider {
	flex: 1;
	min-width: 120px;
	max-width: 190px;
	height: 28px;
	margin: 0;
	appearance: none;
	background: linear-gradient(
			to right,
			var(--ui-accent) var(--ui-share, 0%),
			var(--ui-press) var(--ui-share, 0%)
		)
		center / 100% 4px no-repeat;
	cursor: pointer;
	touch-action: none;
}
.ui-slider::-webkit-slider-thumb {
	width: 26px;
	height: 26px;
	appearance: none;
	border-radius: 50%;
	background: #fff;
	box-shadow: 0 0 0 0.5px rgb(0 0 0 / 0.1), 0 3px 9px rgb(0 0 0 / 0.2);
}
.ui-slider::-moz-range-thumb {
	width: 26px;
	height: 26px;
	border: 0;
	border-radius: 50%;
	background: #fff;
	box-shadow: 0 0 0 0.5px rgb(0 0 0 / 0.1), 0 3px 9px rgb(0 0 0 / 0.2);
}
.ui-swatches {
	display: grid;
	grid-template-columns: repeat(7, 28px);
	gap: 10px;
	justify-content: center;
}
.ui .ui-swatch {
	position: relative;
	aspect-ratio: 1;
	border-radius: 50%;
	background: var(--ui-color);
	box-shadow: inset 0 0 0 0.5px rgb(0 0 0 / 0.22);
	transition: scale 0.35s var(--ui-spring);
}
.ui .ui-swatch:active {
	scale: 0.86;
}
.ui .ui-swatch[aria-pressed="true"]::after {
	position: absolute;
	inset: -3.5px;
	border: 2px solid var(--ui-accent);
	border-radius: 50%;
	content: "";
}

/* 提示条：固定深色，深浅主题都一样 */
.ui-toast {
	position: absolute;
	top: calc(70px + env(safe-area-inset-top));
	left: 50%;
	max-width: calc(100% - 32px);
	padding: 10px 18px;
	border-radius: 20px;
	background: rgb(44 44 46 / 0.92);
	color: #fff;
	font-size: 14px;
	translate: -50% -12px;
	opacity: 0;
	transition:
		opacity 0.2s,
		translate 0.45s var(--ui-spring);
}
.ui-layer > .ui-toast {
	pointer-events: none;
}
.ui-toast[data-open="true"] {
	translate: -50% 0;
	opacity: 1;
}

@media (prefers-reduced-motion: reduce) {
	.ui * {
		transition-duration: 0.01ms !important;
	}
}
```

骨架：

```html
<div class="ui" data-theme="light">
	<!-- 内容放这里，铺满 -->
	<div class="ui-layer">
		<div class="ui-glass ui-top-left">
			<button type="button" class="ui-btn" aria-label="撤销" title="撤销"><!-- undo --></button>
			<button type="button" class="ui-btn" aria-label="重做" title="重做" disabled><!-- redo --></button>
		</div>
		<div class="ui-top-right">
			<div class="ui-glass">
				<button type="button" class="ui-btn" id="more" aria-label="更多" title="更多"><!-- more --></button>
			</div>
			<button type="button" class="ui-done">完成</button>
		</div>
		<div class="ui-glass ui-dock" role="toolbar" aria-label="工具">
			<button type="button" class="ui-btn" id="edit" aria-label="编辑" title="编辑"><!-- edit --></button>
			<button type="button" class="ui-btn" aria-label="图片" title="图片"><!-- image --></button>
			<button type="button" class="ui-btn" aria-label="删除" title="删除"><!-- trash --></button>
		</div>
		<div class="ui-toast" role="status"></div>
	</div>
</div>
```

### 状态怎么表示

每种控件只有一种“开着”的表示法，禁止混用。

| 控件 | 表示法 |
| --- | --- |
| 打开了弹层的按钮 | 灰底 + 蓝色图标 |
| 分段控件选中的一格 | 浮起的白块，文字不变色。只有这一种：表情面板的“表情 \| 贴纸”也用它，占满一行，两格一样宽 |
| 一句提示带一个动作（“另一台设备读到「第三章」 去那里”） | 一整条玻璃胶囊，都能点；动作用强调色，字重 600。在底部控件上方 12px，高 40px，手机 44px；约 8 秒后淡出，不抢焦点 |
| 一步一步调的数值（代码字号） | `−` 数值 `＋` 放在和分段控件一样的灰底里，高 36px，两个按钮各宽 44px；数值等宽数字，宽度固定，不因位数挪动；到头的按钮变淡、不能点；下面有样子可以马上看到 |
| 独立开关 | 蓝底白图标 |
| 颜色 | 外面一圈 2px 蓝环，与色块留 1.5px 空隙 |
| 按下 | 灰底加深，缩到 0.9（大按钮 0.95，色块 0.86，格子 0.88） |
| 禁用 | 不透明度 0.3，位置不变 |
| 失败、完成 | 顶部提示条，3.5 秒后消失。只有里面的按钮接收点击，点旁边落到下面的控件上 |
| 列表里某一项的特别之处（例如“冲突副本”） | 说明那一行末尾的小标签：灰底、灰字、12px、圆角 8px，不用颜色，不截断 |

### 笔盒

想要“实物感”的工具时：图形竖着插在岛里，露出上半截；选中的升起 26px，高出岛的上沿；颜色直接染在笔尖和笔身的色环上。一座岛最多用一次，其余工具仍用线性图标。

## 5. 弹层和菜单

> 第 16 节有补充，不一致时以第 16 节为准。

这是手感的核心，以下都必须做到。

**打开**
- 离触发按钮 12px，水平居中对齐按钮，超出屏幕就平移，离边至少 8px。
- 上下哪边空间大就往哪边开。右键或长按打开的，左上角在指针处，向下展开，放不下才向上。
- 缩放原点是**按钮中心**在弹层里的位置，不是弹层的中心。贴边被平移后也要重新算。
- 从 0.8 弹到 1，380 ms 弹簧；同时淡入 180 ms。
- 触发按钮变为灰底蓝图标，直到关闭。

**关闭**
- 点外面、按 `Esc`、再点一次触发按钮、选了菜单项，都会关闭。
- 在 `pointerdown` 时就关，不等 `click`。
- 缩到 0.92 并淡出，160 ms，不带弹簧。期间设 `inert`，不能再点。
- 同时只有一个弹层。打开新的，旧的立刻开始关闭。不做多级子菜单：要接着选的（移到哪里、哪一种提示框），在原位换成下一级，最上面一行带返回箭头。
- 唯一的例外是块手柄菜单的“在下方添加”：在菜单旁边弹出第二个，隔 4px，原来的菜单不动，那一行保持高亮；右边放不下就放左边，两边都不够就叠在上面、从那一行下面开始。用手指时点开、再点收起。停 0.1 秒打开，移到别的行 0.25 秒后才收起，鼠标斜着过去不会关。原来也是原位换：整个菜单换掉，看不出还在同一个块上，想改做别的还要先返回。它里面的下一级（哪一种提示框）仍然原位换，不出第三个。
- **在鼠标旁边打开的菜单，第一项和鼠标一样高**（块手柄菜单和它旁边的那个，2026-12-27）：放不下时只挪到刚好在屏幕内，不整个翻到另一侧。原来靠近底部会翻到手柄上方，第一项离鼠标三百多像素；第二个菜单和第一个顶端对齐，要斜着移。两个菜单左右并排、不互相盖住：再往鼠标靠就会挡住主菜单的其他项。

**选了之后关不关**

| 类型 | 行为 |
| --- | --- |
| 执行一个动作（菜单项、添加形状、选便笺颜色、选粗细） | 关闭，再执行 |
| 调整外观（颜色、滑块、开关、对齐） | 不关，立即看到效果，方便继续试 |

**菜单内容**
- `@yumg/float-glass` 的菜单：图标在左、文字在右，和 iOS 26 的备忘录一样（2026-12-31）；打勾的项，对勾就在图标的位置；一个菜单里只要有一项有图标或能打勾，所有项的文字都从同一条线开始。画板的菜单仍是文字在左、图标在右。按用途分组，组间一条细线，每组 1–4 项。
- 红色的删除类操作单独一组，放最后。
- 当前不能用的项变灰，不隐藏，位置保持稳定。
- 需要设置时，把分段控件放在菜单最上面。打开菜单时很少去动的，收成列表里的一项，写明现在的值，点开再选（鱼忘笔记的视图）。
- **项目超过十来个时**（2026-12-30，鱼忘笔记的“⋯”原来有二十多行）：最常用的放成图标格子，一排四个，图标 25px 在上、12px 的字在下，高 62px，没有灰底，按下或滑到时才有一块圆角 16 的高亮，不超过两排（灰底试过，每格都像一个按钮，比备忘录重）；开着的变成强调色。其余按用途收进两三个下一级，原位打开，第一行是返回箭头和这一级的名字。有格子的菜单和它的下一级都宽 264px，换的时候宽度不跳。
  - 格子的数量和位置固定：不能用的变灰。会出现又消失的（立即同步、提醒）放在下面的列表里，否则后面的格子会移位。
  - 图标下面一定有字。没有用标签页：标签页要先想它在哪一页，常用的反而多点一次。

```js
/** 在 layer 里从 anchor（按钮，或 {x, y}）打开 content。返回关闭函数。 */
let current = null;
export function openPopover(layer, anchor, content, label) {
	const again = current?.anchor === anchor;
	current?.close();
	if (again) return () => {};

	const button = anchor instanceof Element ? anchor : null;
	const before = document.activeElement;
	const el = document.createElement("div");
	el.className = "ui-glass ui-popover";
	el.setAttribute("role", "group");
	el.setAttribute("aria-label", label);
	el.append(content);
	layer.append(el);
	button?.setAttribute("aria-expanded", "true");

	const place = () => {
		const root = layer.getBoundingClientRect();
		const r = button?.getBoundingClientRect();
		const t = r
			? { x: r.left - root.left, y: r.top - root.top, w: r.width, h: r.height }
			: { x: anchor.x, y: anchor.y, w: 0, h: 0 };
		// offsetWidth 不受正在进行的缩放影响，getBoundingClientRect 会。
		const w = el.offsetWidth;
		const h = el.offsetHeight;
		const gap = button ? 12 : 4;
		const up = t.y - gap;
		const down = root.height - t.y - t.h - gap;
		const below = down >= up || (!button && down >= h + 8);
		const x = button ? t.x + t.w / 2 - w / 2 : t.x;
		const y = below ? t.y + t.h + gap : up - h;
		const left = Math.max(8, Math.min(x, root.width - w - 8));
		const top = Math.max(8, Math.min(y, root.height - h - 8));
		el.style.left = `${left}px`;
		el.style.top = `${top}px`;
		el.style.transformOrigin = `${t.x + t.w / 2 - left}px ${below ? 0 : h}px`;
	};
	const outside = (e) => {
		// 触发按钮自己会在随后的 click 里关掉它。
		if (!el.contains(e.target) && !button?.contains(e.target)) close();
	};
	const keys = (e) => {
		if (e.key === "Escape") {
			e.preventDefault();
			e.stopPropagation();
			close();
			return;
		}
		const step = { ArrowDown: 1, ArrowUp: -1 }[e.key];
		const items = [...el.querySelectorAll("[role=menuitem]:not(:disabled)")];
		if (!step || !items.length) return;
		e.preventDefault();
		const now = items.indexOf(document.activeElement);
		const next = now < 0 ? (step > 0 ? 0 : -1) : (now + step) % items.length;
		items.at(next).focus();
	};
	const close = () => {
		if (current?.el !== el) return;
		current = null;
		document.removeEventListener("pointerdown", outside, true);
		document.removeEventListener("keydown", keys, true);
		removeEventListener("resize", place);
		button?.removeAttribute("aria-expanded");
		if (el.contains(document.activeElement)) (button ?? before)?.focus?.();
		el.inert = true;
		el.dataset.closing = "";
		setTimeout(() => el.remove(), 260);
	};
	document.addEventListener("pointerdown", outside, true);
	document.addEventListener("keydown", keys, true);
	addEventListener("resize", place);
	current = { el, anchor, close };
	place();
	return close;
}

/** groups: { label, icon, run, danger?, disabled? }[][]；icon 是可信的 SVG。 */
export function openMenu(layer, anchor, groups, label) {
	const menu = document.createElement("div");
	menu.className = "ui-menu";
	menu.setAttribute("role", "menu");
	let close = () => {};
	for (const group of groups.filter((g) => g.length)) {
		if (menu.childElementCount) menu.append(document.createElement("hr"));
		for (const item of group) {
			const row = document.createElement("button");
			row.type = "button";
			row.className = `ui-item${item.danger ? " ui-danger" : ""}`;
			row.setAttribute("role", "menuitem");
			row.disabled = Boolean(item.disabled);
			const text = document.createElement("span");
			text.textContent = item.label;
			row.append(text);
			row.insertAdjacentHTML("beforeend", item.icon);
			row.addEventListener("click", () => {
				close();
				item.run();
			});
			menu.append(row);
		}
	}
	close = openPopover(layer, anchor, menu, label);
	return close;
}
```

用 React、Vue 时照同样的规则实现，或直接包一层这段代码。换用组件库的弹层时，位置、缩放原点、时长和关闭规则都要改成与上面一致。

## 6. 动效

> 第 16 节有补充，不一致时以第 16 节为准。

| 场景 | 时长 | 曲线 | 变化 |
| --- | --- | --- | --- |
| 按下与松开 | 400 ms | 弹簧 | scale 0.9 ↔ 1 |
| 悬停、底色 | 180 ms | ease | 背景色 |
| 弹层进入 / 离开 | 380 / 160 ms | 弹簧 / ease | 0.8 → 1 / 1 → 0.92 |
| 键盘工具条换一排按钮 | 380 ms | `--ui-push` | 整排横移一个宽度，见 16.1 |
| 选择条出现 | 360 ms | 弹簧 | 0.9 → 1，淡入 160 ms |
| 岛互换 | 500 ms | 弹簧 | 下沉 30%，缩到 0.86，淡出 200 ms |
| 提示条 | 450 ms | 弹簧 | 下移 12px |
| 全屏打开 / 关闭 | 320 / 200 ms | `cubic-bezier(0.2, 0.9, 0.25, 1)` | 从被点的元素处 0.9 → 1，圆角 28 → 0 |
| 新内容落下 | 420 ms | 弹簧 | 0.82 → 1 |
| 视图跳转 | 320 ms | ease-out | 位置和缩放 |

- 位移和缩放用弹簧，透明度和颜色禁止用弹簧，会闪。
- 只动 `scale`、`translate`、`opacity`、`filter` 和颜色，禁止动 `width`、`height`、`top`、`left`。
- 动画随时可以被打断，不许等播完才响应。
- 跟手的东西（拖动、滑块）没有过渡，必须 1:1 跟随。
- 系统开了“减少动态效果”时直接到终点，功能不变。
- 没有循环动画，没有入场时一个个排队出现的列表。

## 7. 图标

> 第 16 节有补充，不一致时以第 16 节为准。

| 项目 | 规定 |
| --- | --- |
| 画布 | `viewBox="0 0 24 24"`，图形在 4–20 之间，四周留 3–4 |
| 显示尺寸 | 工具按钮 24px，选择条 21px，菜单和面板 20px |
| 线条 | 1.7，`round` 端点和转角，不填充，`currentColor` |
| 加粗 | 只有对勾、粗体这类单薄的图形用 2.2 |
| 圆角 | 外框 2–3，小零件 1.2–1.5 |
| 圆点 | 实心，半径 1.2–1.7 |
| 视觉 | 正面、几何、留缺口；一个图标只讲一件事，最多两个部件。画完缩到 20px 看：两条线夹着小字会糊成一团 |
| 对齐 | 同一个菜单里所有图标一样大，左边对齐在一条线上，不论是内置的还是插件给的 |

```js
const icon = (body) =>
	`<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`;

export const icons = {
	undo: icon('<path d="M8.5 5 4.5 9l4 4"/><path d="M4.5 9H14a5.5 5.5 0 0 1 0 11h-3"/>'),
	redo: icon('<path d="m15.5 5 4 4-4 4"/><path d="M19.5 9H10a5.5 5.5 0 0 0 0 11h3"/>'),
	more: icon('<circle cx="12" cy="12" r="9"/><g fill="currentColor" stroke="none"><circle cx="8" cy="12" r="1.2"/><circle cx="12" cy="12" r="1.2"/><circle cx="16" cy="12" r="1.2"/></g>'),
	plus: icon('<path d="M12 6v12M6 12h12"/>'),
	check: icon('<path d="m5.5 12.5 4.2 4.3L18.5 7.5" stroke-width="2.2"/>'),
	edit: icon('<path d="M14.8 5.2 18.8 9.2 9 19l-5 1 1-5z"/>'),
	copy: icon('<rect x="8.5" y="8.5" width="11.5" height="11.5" rx="2.5"/><path d="M15.5 5.5A2 2 0 0 0 13.5 4H6a2 2 0 0 0-2 2v7.5a2 2 0 0 0 1.5 2"/>'),
	image: icon('<rect x="3" y="4.5" width="18" height="15" rx="3"/><circle cx="8.3" cy="9.5" r="1.6"/><path d="m3.5 17 4.3-4.2a1.5 1.5 0 0 1 2.1 0l2.6 2.6 2.3-2.2a1.5 1.5 0 0 1 2 0l4 3.7"/>'),
	share: icon('<path d="M12 14.5V4M8.3 7.5 12 3.8l3.7 3.7M8 10.5H6.5a2 2 0 0 0-2 2V18a2 2 0 0 0 2 2h11a2 2 0 0 0 2-2v-5.500a2 2 0 0 0-2-2H16"/>'),
	trash: icon('<path d="M4.5 6.5h15M9.5 6.5V5a1.2 1.2 0 0 1 1.2-1.2h2.6A1.2 1.2 0 0 1 14.5 5v1.5M6.3 6.5l.8 11.9A2 2 0 0 0 9.1 20.300h5.800a2 2 0 0 0 2-1.900l.8-11.900M10.2 10.2v6.3M13.8 10.2v6.3"/>'),
};
```

- 完整的一套见 A14。缺的图标按上表画，或用 Lucide 并把线宽设为 1.7。
- 禁止用 emoji 当图标，禁止混用实心和线性两套，禁止彩色图标（笔盒除外）。
- 要用户挑选“长什么样”的格子（例如形状）用实心灰色图形，因为那是内容预览，不是操作。
- 只有图标的按钮必须有 `aria-label` 和 `title`。

## 8. 手势与直接操作

| 操作 | 规定 |
| --- | --- |
| 判定为拖动 | 鼠标移动超过 3px，手指超过 8px |
| 长按 | 手指 500 ms 打开菜单，等同于右键 |
| 双指 | 缩放和平移，以两指中点为中心；第二根手指落下就取消刚开始的单指操作 |
| 惯性 | 松手速度低于 0.15 px/ms 不滑；每毫秒乘 0.996 |
| 吸附 | 离对齐线 6px（屏幕距离）以内吸住，显示 1px `#ffb300` 参考线；按住 `Alt` 不吸附 |
| 触控笔 | 用过笔之后，手指只移动视图，不画 |

**选中**：1.5px 蓝框，离内容 4px；四角是半径 6 的白色圆点加 1.5px 蓝边，四边是 5×16 的白色小胶囊。拖动过程中手柄和选择条都隐藏，只留框，松手再出现。

**选择条**：优先放在上方，离内容 34px；放不下就放下方，离 40px；左右离边至少 8px。

**一次操作 = 一步撤销。** 拖动、连续输入、在全屏里做的整次编辑都算一步。

**焦点**：点工具栏不抢走内容的焦点，键盘快捷键继续有效。`Esc` 每按一次退一层：关弹层 → 取消选中 → 退出模式 → 关全屏。

## 9. 文案

- 按钮用动词或名词，2–4 个字：“完成”“更多”“全选”。不写“点击这里”。
- 会再打开一步的，末尾加“…”：“自定颜色…”。
- 空状态是一个图标加一句能照做的话：“点按开始绘制”。不道歉，不解释。
- 出错时说发生了什么和怎么办：“画板没有保存成功，请先导出备份”。
- 用词跟随系统：拷贝、粘贴、撤销、重做。

## 10. 可访问性

- 主要按钮至少 44×44；选择条里的可以是 40×38，因为间距固定而且有同功能的菜单项。
- 工具岛 `role="toolbar"`，菜单 `role="menu"`，开关用 `aria-pressed`，提示条 `role="status"`。菜单里能打勾的项用 `role="menuitemcheckbox"` 和 `aria-checked`，没打勾时也要写，否则读屏软件说不出它现在是开还是关。
- 隐藏的岛必须设 `inert`，否则键盘会走进去。
- 焦点环只在 `:focus-visible` 时出现，不许去掉。
- **对比度的限制**：系统蓝上的白字约 4:1，系统红的字在白底上约 3.6:1，都低于 WCAG AA 对小字的 4.5:1。这是沿用苹果系统色的代价。必须达标的项目，把浅色主题的 `--ui-accent` 换成 `#0066d6`，`--ui-danger` 换成 `#d70015`。
- 玻璃在复杂图片上时，把 `--ui-glass` 的不透明度提到 0.88 以上。

## 11. 用在不是画板的项目里

下面是按原则推导的建议，画板里没有现成的对应，第一次用时请先做一页给人看过。

| 场景 | 做法 |
| --- | --- |
| 文章、文档页 | 内容照常滚动，返回和更多做成左上、右上的岛，不做整行顶栏 |
| 列表 | 列表本身不用玻璃：白色或 `--ui-fill` 底的分组卡片，圆角 14，行高至少 44，行间细线从文字左边开始 |
| 表单 | 输入框用 `--ui-fill` 底、圆角 11、高 44、无边框；聚焦时用蓝色焦点环 |
| 导航 | 3–5 个一级页面用底部的岛；更多的放进左上角按钮打开的弹层 |
| 确认框 | 只用于不可撤销的操作。居中的玻璃面板，圆角 22，最多两个按钮 |
| 说明面板 | 只读的一整页内容，例如快捷键列表。居中的玻璃面板，最宽 720px，离窗口边 12px，里面滚动；`Esc`、点旁边、右上角的叉都能关，关闭后焦点回到原处 |
| 仪表盘 | 数据卡片用实色底，不用玻璃；玻璃只给浮着的筛选条 |

**玻璃只给浮在内容上面的控件。** 内容卡片用了玻璃，层次就没了，滚动也会变卡。

## 12. 禁止清单

- 占满整行的工具栏，带边框的按钮，按钮旁边常驻的说明文字
- 紫色渐变、霓虹光、彩色阴影、渐变文字
- 玻璃叠玻璃；玻璃没有细边和阴影；不透明度低于 0.7
- 弹层从屏幕中央或自身中心弹出；弹层带小三角
- 一屏两个以上的蓝色实心按钮；用蓝色做装饰
- `transition: all`；超过 500 ms 的界面动画；回弹超过一次
- 用悬停才能看到的功能
- 可撤销的操作还弹确认框
- 直角和小圆角（4px 以下）的控件

## 13. 交付前检查

逐条核对，有一条不满足就不算完成。

- [ ] 组件里没有写死的颜色，深色和浅色都截图看过
- [ ] 375px 宽的手机、平板、桌面三种宽度都看过，没有重叠和溢出
- [ ] 每个弹层的缩放原点在触发按钮处，贴着屏幕四边时也对
- [ ] 点外面、`Esc`、再点按钮都能关闭弹层；关闭后焦点回到按钮
- [ ] 只用键盘能走完所有操作；隐藏的岛走不进去
- [ ] 每个图标按钮都有 `aria-label`
- [ ] 开启“减少动态效果”后功能完整
- [ ] 图标线宽、端点一致
- [ ] 屏幕上最多一个蓝色实心按钮
- [ ] 逐条对过第 12 节
- [ ] 动画按 16.8 逐帧看过

## 14. 让其他 agent 遵守

把本文件复制到目标项目（例如 `docs/float-glass-ui.md`），再把下面这段放进那个项目的 `CLAUDE.md` 或 `AGENTS.md`：

```markdown
## UI
所有界面必须遵守 `docs/float-glass-ui.md`（浮岛毛玻璃）。写或改任何界面之前先读完第一部分；做工具条、弹层、画布、手势、编辑类功能时，再读第二部分的对应小节。
- 令牌、组件样式、弹层脚本从文件里复制，不要凭印象重写数值。
- 与规范冲突，或规范没有覆盖时，先问我，不要自行发挥。
- 完成后逐条执行第 13 节的检查，并附上浅色、深色、375px 宽的截图。
```

## 15. 与画板源码的差别

数值取自画板源码（2026-12-23）。为了通用，有几处不同：

- 类名和变量的前缀从 `yb-` 改成 `ui-`；状态统一用 `data-open` 和 `aria-expanded="true"`。
- 弹层脚本是独立的一份，关闭后焦点回到触发按钮；画板里焦点回到画布。
- 弹层在窗口大小改变时会重新定位，画板里没有这一步。
- 笔盒还用在“在文字上画”里（`pageInk()`）：左边是撤销、重做的小岛，窄了放不下就换到笔盒上方，隔 30px，因为选中的笔会高出 22px。笔盒左边还有“− 100% ＋”，窄的时候只在放大后显示倍数。选中后的框、手柄和小条都和画板一样（第 14 节），小条离框上方 34px、下方 40px，让开连线的蓝点和旋转的手柄；上下都放不下时压在框里。
- 笔盒里对勾左边是 ＋（38px 圆，浅灰底），不能画的东西都在它的面板里：上面两格是文本、图片（46px 高），中间是便笺的颜色，下面是形状和连线。笔盒不到 460px 宽时 ＋ 叠在对勾上面，各 35px；不到 340px 时笔窄到 30px。写字时手机上的笔盒淡出，让位给键盘。

## 16. 补充：键盘、动画、颜色和图标的细节（2026-12-23）

做笔记 app“鱼忘”时，照前面的规范做出来仍然有弹跳、动画发闷、图标不统一的问题。这一节是补上的规定。**与前面不一致的地方，以这一节为准。**

### 16.1 键盘上方的浮岛

手机上写字时，工具条是贴在键盘上方的**一整条**胶囊，和 Apple 备忘录一样：左右离屏幕 12px，离键盘 10px，高 48px，圆角 24px。所有按钮在里面一起横滑，“＋”第一个，“收起键盘”最后一个。不要拆成几座岛，也不要加分隔线。

- 左右还有按钮时，那一侧 28px 内渐渐淡出；没有就不淡出。按钮宽 44px，不能再窄，手指点不准；大多数手机上放得下八个，右端露出下一个的一点或渐渐淡出，看得出还能滑（2026-12-30 从 48px 收窄，让第八个不用滑就点得到）。
- 一排只有几个按钮、要连着点时，平分这一排，仍用图标，最该按的那个用浅蓝底：例如接受建议的 ✓、一个词、换一个、✕。
- **按住工具条往下拖，收起键盘。** 满 28px 立刻收起，不等松手；拖动时工具条跟着下移最多 8px；横着滑只滚动按钮。这个手势要能关闭，按钮始终保留。

- **换一排按钮时整条横着滑过去**（2026-12-24）。光标进到表格、代码块这类内容时按钮全部不同，直接换掉看不出发生了什么。旧的一排滑出，新的一排首尾相接地滑进来，380ms，`--ui-push`，不用弹簧：超出终点时两排之间会露出空隙。各种内容有固定的左右顺序，越具体越靠右，回到正文往回滑；中间隔着几种也只滑一排的距离。胶囊本身不动，只有里面的按钮动。中途又换回来，从当前位置返回。
- **打开面板时键盘不动。** 面板从按钮里长出来，浮在工具条上方，盖住一部分正文。禁止先收起键盘、再用面板顶替它：关掉时键盘又要升回来，工具条必然跟着跳。
- 只有工具条上方不到 240px 时（手机横放），才允许面板顶替键盘。这时工具条停在原处，等键盘完全升到位再交接，不跟随中间的高度。
- 工具条和键盘一起升起、一起离开，不提前出现，也不多留。键盘是被系统按钮或手势收起的，也一样。
- 正在写字时点空白处，焦点、键盘、工具条都不动。
- 点工具条、面板、右上角菜单，都不能让键盘收起。
- 键盘升降时会短暂露出页面下面的底层，它的颜色必须和页面一样，深色主题也要对。

### 16.2 弹层怎么长出来

第 5 节的位置和关闭规则不变，动画改成下面的数值：

| 项目 | 规定 |
| --- | --- |
| 起点 | 触发按钮的**正中心**，不是弹层靠近按钮的那条边。弹层离按钮 12px，所以原点在弹层外面 |
| 起始大小 | 按钮宽 ÷ 弹层宽，最小 0.16，最大 0.5。看起来是按钮变成了弹层 |
| 打开 | 460ms，`--ui-glide`；淡入只用前 100ms，尽早看清内容 |
| 关闭 | 200ms，`cubic-bezier(0.4, 0, 0.7, 0.2)`，缩回按钮；等 30ms 再淡出 160ms，看得出回到了哪里 |
| 中途反向 | 从当前的大小接着走，不跳到头再开始。因此用 `transition` 切换状态，不用 `@keyframes` |
| 按钮 | 灰底、图标变主色；“＋”同时转 45° 成为“×”，表示再点一次就收回 |
| 内容 | 跟着弹层一起放大，不单独排队出现 |

- 会改动正文的面板（文字样式、表情）打开时，正在改的那一行必须看得见：被挡住就平滑上移，关闭后回到原处。用户中途自己滚动过，就不再移回去。
- 弹层最高到顶部浮岛下面，放不下就在里面滚动，不能盖住返回和更多。
- 点弹层外面只关闭它，不会同时点到下面的内容。
- 弹层开着时内容会变高变矮（换了一步、多了一句出错的说明）：靠近按钮的那条边不动，往另一边长。手机浏览器的键盘盖在页面上，弹层要让到键盘上面：量 `visualViewport`，不量 `innerHeight`。
- 一件事要分两步时，在同一个弹层里换内容，标题左边放返回；不再叠一个弹层。

```css
:root {
	/* 不用 linear()，原因见 16.9 */
	--ui-spring: cubic-bezier(0.34, 1.36, 0.5, 1);
	--ui-glide: cubic-bezier(0.34, 1.2, 0.42, 1);
}
/* 脚本算出 transform-origin 和 --from，强制布局一次，再加 data-open。 */
.ui-popover {
	transform: scale(var(--from, 0.2));
	opacity: 0;
	transition:
		transform 0.2s cubic-bezier(0.4, 0, 0.7, 0.2),
		opacity 0.16s 0.03s;
}
.ui-popover[data-open] {
	transform: none;
	opacity: 1;
	transition:
		transform 0.46s var(--ui-glide),
		opacity 0.1s;
}
```

### 16.2.1 菜单：和按钮是同一块玻璃（2026-12-31）

上面说的是面板。菜单（一列可以点的项）另有自己的动作，在触屏上做到接近 iOS 备忘录。先做了一个网页试样，用户在手机上看过才定下来。

| 项 | 规定 |
| --- | --- |
| 位置 | 触屏：盖住按钮所在的岛，靠屏幕哪一侧就和岛的哪一边对齐；顶部的向下，底部的向上。岛比菜单宽、按钮不在岛上，或用鼠标时，仍离按钮 12px：鼠标刚点过的地方不能换成别的东西 |
| 打开 | 440ms，`cubic-bezier(0.32, 1.18, 0.4, 1)`，从按钮的宽和高长出来；岛放大到 1.28 并在 130ms 内淡出。各项晚 50ms 淡入，200ms |
| 关闭 | 300ms，`cubic-bezier(0.35, 0.1, 0.2, 1)`，不回弹；先缩，100ms 后淡出，岛同时回来 |
| 按住滑选 | 按住按钮 200ms，或按住滑出 10px，菜单就打开；手指不松开滑到一项，松手就选。原地松手，菜单留着 |
| 高亮 | 一块会动的小玻璃，300ms 滑到下一项，`cubic-bezier(0.22, 1.12, 0.36, 1)`；里面一团柔光跟着手指，不漫出去。手指刚落下时直接在那一项亮起，不从别处滑来 |
| 停在分隔线、灰色的项上 | 亮着的还是上一项，松手选中它；滑出菜单就熄灭，松手什么都不选 |
| 拖到菜单外 | 玻璃像橡皮一样被拉长，越远越紧，松手弹回；手指回到菜单里时立即复位，否则会认错一行 |
| 放不下、要滚动的菜单 | 手指在里面是滚动，不是滑选；从按钮按住滑进来的仍然可以选 |
| 震动 | 每换一项通知应用一次，由应用决定要不要轻轻一震 |

- 只动 `transform` 和 `opacity`，全部交给系统播放。行和图标格子的圆角不同，用两块同位置的高亮交替出现，不拉伸圆角。
- 手势已经选了一项之后，浏览器还会补发一次点击，400ms 内忽略它，否则会点到菜单下面的东西；下一次按下就恢复。
- **液态玻璃**是可选的一层：边缘折射后面的内容，圆角 28，各项和高亮是胶囊形，格子圆角 18。Chrome、Edge 和 Windows 应用用 SVG 滤镜直接折射页面，工具栏和按钮也有，菜单模糊 5px、矮的岛 3px，太糊就看不出弯。WebKit（iPhone、Mac 应用）不画这种滤镜，网页又读不到自己的画面，要由应用给一张按下时的截图；没有图、来不及或没有 WebGL 2 就用毛玻璃，图晚到则 180ms 淡入。菜单下面那座岛从图里去掉，用旁边的画面补上，否则会透出按钮的影子。
- **自带的高亮**（没有用 `lightGlass()` 的页面）：浅色 `rgb(80 82 110 / 0.2)`、深色白 20%，没有边；指针下面的亮斑白 45%（深色 30%）。原来四周有一圈亮边，和玻璃自己的边成了两层，用户觉得奇怪，去掉了。

**手机工具栏的面板**（“＋”、文字样式这些）用同样的动作：打开 440ms、关闭 300ms，按住按钮滑进来就能选，高亮和震动一样。不同的地方：面板站在工具栏上面，不盖住按钮；往下拉不变形，免得压到工具栏；高亮比格子四边各大 5px，圆角 18。只有“＋”的面板有折射，后面的内容会动的面板保持毛玻璃。工具栏本身不折射：文字在它下面滚动，一帧只有 8ms，截一张图要 21–60ms。改成更透的玻璃，按下的工具放大到 1.12，底下是和菜单高亮一样的小玻璃。只加亮边试过，用户在手机上看不出变化。

**扫光**：一道光跟着鼠标或手指走，指针下面的那一项有自己的底色。工具栏和按钮上由 `lightGlass()` 加，光扫过整条，照到两边的好几个按钮；菜单里是菜单自带的滑动高亮，光在当前那一行上。`--ui-light-level`（k，默认 1）是扫光的强度，底色不跟着变。

| | 浅色 | 深色 |
| --- | --- | --- |
| 指针下面那一项的底色 | `rgb(70 74 104 / 0.14)` | 白 12% |
| 工具栏上的光，半径 170px：中心 | 纯白 | 白 10% + 13% × k |
| 　　　　　　　　　　　　离中心 36% 处，再淡出 | 白 45% × k | 白 10% × k |
| 菜单里那一项上的光 | 白 45% + 20% × k | 白 8% + 10% × k |

- **光在图标下面、玻璃上面**：触摸到哪条工具栏，就在它里面放一层（`z-index: -1`），离开后拿掉。图标的颜色和粗细完全不变。先前光盖在玻璃外面，用 `multiply`、`soft-light`、`overlay`、`color-dodge` 混合，图标总会被冲淡一点，强度调大后看不清；还要每一帧核对工具栏有没有移走，切换页面时光会留在原地，手机上曾经偏下 19px。放在里面，工具栏移动、鼓起、消失，光都跟着。
- **手指按下去是一次高亮**，和鼠标划过不同：手指下面 70ms 内亮起，松手后在原处 520ms 慢慢暗下去，那个按钮的底色一起。轻点也至少完整亮 170ms，工具栏的鼓起同样等到那时才收回。原来亮起要 160ms、松手就熄，轻点一下什么都看不见，只有一直按着才有光。用户拿 Apple 备忘录对照提出来的。
- **玻璃像果冻**，只在触屏上。按 Apple 在 WWDC25 讲的做：按下放大并回弹，跟着手指变形，光从指尖下亮起（没有映到旁边的玻璃上）。按下 240ms 鼓起：宽最多加 12px 且不超过 14%，高最多加 4px 且不超过 10%。只动整条，不单独放大被按的按钮。手指移动时整条往那边让，横向最多 5px、纵向 7px，越远越拉不动，同时顺着方向拉长、另一个方向收窄。松手 520ms 弹回：先缩过头 40%，再鼓出 16%，停下。放大、位移都由系统播放，每一段从当时看到的样子接上。会打开菜单的按钮不动，菜单要从它长出来。“减弱动态效果”打开时全都没有。
- **不要有波纹**：试过光按下时张开、松手后往外散，和被按的按钮单独放大到 1.14。按钮比它的底色大，边上露出一圈，已选中的蓝色按钮最明显；光又在往外扩。用户说像 antd 按钮点击时边缘的波纹，都去掉了。
- 手指左右滑动工具栏时，光一直跟着手指，松手才暗下去；按钮的底色先熄灭，因为这一下不是在点它。系统接管滑动后浏览器只发 `pointercancel`，之后的位置从 `touchmove` 来。
- **扫光只变亮，不把别处变暗**：白光在纯白的玻璃上看不见，所以浅色时工具栏和按钮的玻璃平时就带一点银灰（数值见下面“更透的玻璃”），一直是这个颜色。试过的都不行：只靠按钮的底色衬托，看起来像只有当前按钮在发光；整块压暗，“跟变色一样”；光的两边带一圈淡灰，用户说“两边不用变暗”；两侧加一点蓝和粉，用户说不要彩虹圈。
- 当前按钮的底色在光的上面，否则被光冲掉。
- 按钮的底色每一帧跟着它的按钮，位置和大小都一样，差 1px 就会在边上露出一圈：手机上点了列表，工具栏会滑动并换一组按钮，底色曾经停在原处、压到别的按钮上。按钮没了，底色也熄灭。
- 能左右滑动的工具栏，这一层留在看得见的那一段，不跟着内容滑走；滑动时当前按钮的底色先熄灭。
- **边不跟着指针亮**。依次试过里外两道、只有外圈一道、只有指针旁边一段，用户最后决定都去掉。玻璃自己那圈固定的细亮边不受影响。
- 那一项的底色 280ms 滑到下一个，`cubic-bezier(0.22, 1.12, 0.36, 1)`，第一次直接出现，不从别处飞来。各项宽度不同，宽高也做过渡，是“只动 transform 和 opacity”的例外：里面没有内容，不会引起别处重排。
- 用鼠标按下工具栏时整条鼓起，最多宽 10px 且不超过 1.1 倍，松手弹回；菜单不鼓，会打开菜单的按钮也不鼓，菜单要从它长出来。“减弱动态效果”打开时都不鼓。
- 走过的弯路：用户说的“高光不明显”指的是这道跟着走的光，先后被理解成菜单的高亮块、按钮的底色，调了几轮都没用。拿不准时先并排做几种小样让人选。

**更透的玻璃**（`data-liquid="on"`）电脑和手机都有，只靠样式。平时都是 76%、模糊 22px；打开后，`--ui-clear-level`（k，默认 1）决定多透，页面可以让用户调：

| | 不透明度：公式，k = 0.5 / 1 / 2 | 模糊，k = 0.5 / 1 / 2 |
| --- | --- | --- |
| 只有按钮的岛和工具栏，浅色，银灰 `rgb(220 223 233)` | 1 − 0.44k：78% / 56% / 12% | 4.5 / 4 / 3px |
| 同上，深色 `rgb(44 44 50)` | 0.94 − 0.44k：72% / 50% / 6% | 同上 |
| 有字要读的菜单和面板，浅色白 | 0.76 − 0.2k：66% / 56% / 36% | 15 / 13 / 9px |
| 同上，深色 | 0.76 − 0.18k：67% / 58% / 40% | 同上 |
| 画出来的折射菜单（`glass.ts`） | 0.9 − 0.2k：80% / 70% / 50% | 10px，不变 |

- k = 1 照试样 `prototypes/liquid-menu` 定（2027-01-01）：那里岛是白 56%、模糊 4px。搬进 app 时写成了 72%、9px，后面的图片和字几乎看不见，用户拿试样的截图对照看出来的。菜单当时就和试样一致，默认没有变。
- 菜单比按钮变得少：上面有字要读。岛的模糊最少留 3px，再清楚，工具的图标就和后面的字混在一起。
- 银灰从 `228 230 238` 加深到 `220 223 233`：更透以后，压在白纸上的颜色仍和原来一样（约 `rgb(235 237 243)`），扫光才看得见。加深后压在图片上会发灰，所以岛的后面再提亮 15%（`brightness(1.15)`，只在浅色），白纸不受影响。
- k 调到 2 时，浅色主题的深色图标压在深色图片上不容易看清，这是用户自己选的，不替他限制。
- 用 `bendGlass()` 的地方，模糊由它定（岛 3px、菜单 5px），k 只改不透明度。

菜单和面板的饱和度 2，岛 1.8。四周一圈亮边，浅色时下沿略深。浅色时外面再加一道细灰边：白边在白纸上看不见。试过菜单 66%，和毛玻璃几乎分不出来。做法是换掉 `--ui-glass`、`--ui-blur` 和阴影这几个变量，不逐个组件写。菜单的圆角（28）、胶囊形的项和格子的圆角（18）也跟着它走，不看有没有折射：原来只在有折射时才变，同一个菜单在手机和电脑上圆角不同，用户看出来了。

**深色的边照 Apple 备忘录量的**（12-31，用户嫌原来的太亮，给了样图）。样图是 3 倍的截图：玻璃 `rgb(24 24 24)`，均匀，里面没有光；边 1px，从外到内白约 15%、11%、7%；左上、右下两个角最亮（约 17%），右上、左下几乎没有。照做：边 1px、白 12%（我们的边往里淡得慢一点，15% 看着比样图亮），两道错开 1px 的内阴影，正好得到两角亮、两角没有。原来是边 1.5px、白 42%，加一圈白 17% 的内发光、下沿的暗部，外面还有半像素的黑描边把它衬得更亮，都去掉了。iPhone 和 Mac 菜单里画出来的折射边（`glass.ts`）同样从 50% 降到 12%，不再有内发光。浅色不变。

手指按着的按钮，里面的图标不接收触摸：面板打开时图标会重画，触摸要是落在图标上，后面的移动会发给已经不在页面上的那个，手指就断了。

### 16.3 两种弹簧，按路程选

| 曲线 | 回弹 | 用在 |
| --- | --- | --- |
| `--ui-spring` | 约 4.5% | 变化小的：按钮按下、开关、提示条 |
| `--ui-glide` | 约 1.2% | 变化大的：弹层从按钮大小长到全尺寸 |

回弹看的是**实际像素**，不是百分比：超出终点不要多于约 5px。同一条弹簧用在大面板上会晃得很明显。

### 16.4 页面之间怎么切换

- 一层层进入的页面（列表 → 笔记）从右侧推入，380ms，`cubic-bezier(0.32, 0.72, 0, 1)`；下面一页同时左移 28%。返回时反过来，340ms。
- **按钮触发的动画和手势的方向必须一致。** 能从左边缘滑回去，打开时就必须从右边进来，不能用缩放。
- 从被点的元素处放大（第 6 节），只用于打开一件独立的内容，例如全屏画板、看大图。
- 重的内容（编辑器、图表）等动画开始之后再加载，否则开头的几帧会丢，看起来像直接跳过去。

### 16.5 颜色

- 主色就是系统蓝：浅色 `#007aff`，深色 `#0a84ff`。禁止按 app 图标或品牌色自行换成别的颜色，要换先问。
- 开着的开关、选中的格子：`--ui-tint` 浅蓝底加蓝色图标或文字，`rgb(0 122 255 / 0.13)`，深色 `rgb(10 132 255 / 0.26)`。实心蓝只留给每屏唯一的主按钮。
- app 图标、空状态的插画也用同一个蓝色系。
- 用户给内容选的颜色（例如本子封面）不受限制，但默认的第一个是蓝色。

### 16.6 图标

第 7 节的规定不变，另外：

- **圆形按钮里不再画圆圈。** “更多”在玻璃圆钮里只用三个点（半径 1.75，圆心 5.6、12、18.4），不用带圈的那个。
- 外框圆角 3，待办的方框是边长的 0.3 倍。禁止直角外框，缺口两端也要圆。
- 同一排图标要一样重：细的笔画、小数字、圆点都要放大到和旁边的图标看起来一样深。
- “写一篇新的”用方框加笔，“编辑这一项”用单独的笔，两者不混用。
- “历史版本”是带指针的钟，外圈是一个往回转的箭头；“恢复”只留那个箭头，没有指针。看版本用前者，把东西找回来用后者。“只读”用眼睛，不用锁：锁留给要密码才能打开的东西。
- “同步”是两个首尾相接的弯箭头，“恢复”只有一个，两者不混用。
- 块引用用一条竖线加三行字，不用实心引号；分割线画成两个方块中间一条线，单独一条线看不出意思。
- 一套图标画完，放大到 72px 排在一起看一遍，再放到真实大小看一遍。

```js
const more = '<g fill="currentColor" stroke="none"><circle cx="5.6" cy="12" r="1.75"/><circle cx="12" cy="12" r="1.75"/><circle cx="18.4" cy="12" r="1.75"/></g>';
const back = '<path d="M14.5 5.5 8 12l6.5 6.5"/>';
const write = '<path d="M12 4.5H7.5a3 3 0 0 0-3 3v9a3 3 0 0 0 3 3h9a3 3 0 0 0 3-3V12"/><path d="m9.8 14.2.6-2.9 7.7-7.7a1.63 1.63 0 0 1 2.3 2.3l-7.7 7.7z"/>';
const settings = '<path d="M4 8h7.5M16.5 8H20M4 16h3.5M12.5 16H20"/><circle cx="14" cy="8" r="2.5"/><circle cx="10" cy="16" r="2.5"/>';
const stack = '<rect x="4" y="9.5" width="16" height="10.5" rx="3"/><path d="M5.8 6.6h12.4M8 3.8h8"/>';
const move = '<path d="M4 8a2 2 0 0 1 2-2h3l2 2h7a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2z"/><path d="M9 13.5h5.5M12.3 11.3l2.2 2.2-2.2 2.2"/>';
const todo = '<rect x="4" y="4" width="16" height="16" rx="4.5"/><path d="m8.3 12.3 2.6 2.6 4.8-5.3"/>';
const history = '<path d="M4.3 5v4.6h4.6"/><path d="M4.8 9.6A8 8 0 1 1 4 13"/><path d="M12 8.2V12l2.8 1.9"/>';
const read = '<path d="M3 12c1.9-3.8 5.1-5.8 9-5.8s7.1 2 9 5.8c-1.9 3.8-5.1 5.8-9 5.8S4.9 15.8 3 12z"/><circle cx="12" cy="12" r="2.6"/>';
const sync = '<path d="M19.6 10.4A8 8 0 0 0 5.4 7.5"/><path d="M4.9 3.6v4.3h4.3"/><path d="M4.4 13.6a8 8 0 0 0 14.2 2.9"/><path d="M19.1 20.4v-4.3h-4.3"/>';
const copy = '<rect x="8.5" y="8.5" width="11.5" height="11.5" rx="3"/><path d="M15.5 5.7A2 2 0 0 0 13.5 4H7a3 3 0 0 0-3 3v6.5a2 2 0 0 0 1.7 2"/>';
const quote = '<path d="M4.5 5v14M9 7h11M9 12h11M9 17h6.5"/>';
const divider = '<rect x="6" y="3.5" width="12" height="4.7" rx="1.6"/><path d="M3.5 12h17"/><rect x="6" y="15.8" width="12" height="4.7" rx="1.6"/>';
const table = '<rect x="3" y="4.5" width="18" height="15" rx="3"/><path d="M3 9.5h18M3 14.5h18M12 9.5v10"/>';
const selectBlock = '<path d="M4 8.5V6a2 2 0 0 1 2-2h2.5M15.5 4H18a2 2 0 0 1 2 2v2.5M20 15.5V18a2 2 0 0 1-2 2h-2.5M8.5 20H6a2 2 0 0 1-2-2v-2.5M8.5 10h7M8.5 14h4.5"/>';
const hideKeyboard = '<rect x="3" y="3.5" width="18" height="11.5" rx="3"/><g fill="currentColor" stroke="none"><circle cx="7.2" cy="7.4" r=".95"/><circle cx="12" cy="7.4" r=".95"/><circle cx="16.8" cy="7.4" r=".95"/></g><path d="M8.5 11.3h7M9.5 18.3l2.5 2.5 2.5-2.5"/>';
```

### 16.7 关闭毛玻璃

提供一个设置，关闭后所有浮着的东西变成实色、不再模糊，形状、阴影和动画不变。系统打开“降低透明度”时自动这样。做法是只换两个变量：`--ui-glass` 换成实色（浅 `#fff`，深 `#323236`），模糊换成 `none`；组件里不直接写 `blur()`。

### 16.8 动画的验收

静态截图看不出弹跳。凡是动画，交付前录屏，每 30–50ms 取一帧，逐帧看：

- [ ] 不该动的东西（工具条、键盘、正文）每一帧位置都相同
- [ ] 第一帧就在触发按钮处，没有从屏幕边或中央冒出来
- [ ] 开头几帧没有丢，没有闪白或露出别的底色
- [ ] 关闭时回到按钮；开到一半再点，从当前位置返回
- [ ] 工具条和键盘同时到位，前后相差不超过 100ms
- [ ] 连续快点几次，结果仍然正确
- [ ] 高刷新率的手机上按 16.9 测过帧率

### 16.9 高刷新率屏幕（120Hz）

录屏和模拟器都看不出帧率，要在真机上测。iPhone 13 Pro 上，菜单开关的实测：

| 做法 | 每段动画的帧率 |
| --- | --- |
| 用普通贝塞尔曲线，并在 `Info.plist` 放开 120Hz | 81–106 |
| 再加上触摸时申请最高刷新率 | 113–120 |

- **弹簧不用 `linear()`。** Safari 和 iOS 的网页视图不会把它交给系统播放，而是在网页自己的线程上算，页面一忙就掉帧。用 `cubic-bezier()`，第二个数大于 1 就有回弹。画板和 app 都用这两条曲线。
- 只对 `transform`、`scale`、`opacity` 做动画。宽高、位置、模糊程度的变化每一帧都要重新排版或重画。
- iOS app 要在 `Info.plist` 写 `CADisableMinimumFrameDurationOnPhone` = `true`，否则 iPhone 上第三方 app 不能超过 60 帧。
- iOS app 在手指按下到松开后 1 秒内，用 `CADisplayLink` 申请 80–120 帧；其余时间暂停，不多耗电。
- 跟着手指走的动作（例如边缘滑动返回）由脚本逐帧更新，仍受网页视图自身的刷新上限限制。
- 测法：Xcode 的 Instruments，“Animation Hitches” 模板，看屏幕换帧的间隔。8.3ms 是 120 帧，16.7ms 是 60 帧。

### 16.10 中英文混排

- 汉字和旁边的英文、数字之间要有一点空隙，用 CSS `text-autospace: normal` 写在根元素上，标题、列表、按钮都一致。禁止往文字里插空格来凑。
- 代码、等宽文字和输入框设 `text-autospace: no-autospace`，否则列对不齐。
- 旧浏览器不支持时照原样显示，布局不能依赖这点空隙。

### 16.11 触屏上先选中，再编辑

- 图片、附件、分割线这类没有文字的内容，**点一下就选中整块**，底部工具条换成对它的操作（移动、复制、删除）。不要求用户先找到把手或长按。
- 里面能改的文字（例如附件的文件名）要等选中之后再点一次才编辑，并在选中时给一条虚线提示；下载这类按钮随时可点。
- 还没有内容的占位块也要能选中、能删除。
- **以后新增的块都按这条做**，包括画板、播放器、嵌入网页这类被控件占满的块：第一下选中，再点才操作内容。编辑器对自定义块默认如此；只有点了就要生效的块（勾选、计数）才用 `tap: "content"`，并在控件旁留出能点中的空白。
- 新块上线前在手机上检查四件事：点得中、删得掉、移得动、里面的内容还能用。
- 很细的内容（分割线）可点高度不小于 32px，靠加大留白，不是加粗线条。
- **能调大小的块（图片、贴纸）单独选中时，四角是它自己的手柄**：看起来 16px，可按 44px，拖动时只留框和百分比。扩大选区的圆点这时不能出现：两种圆点叠在同一个角上，想放大图片的人拖到的会是选区。
- 同一个块再点一下是打开内容。图片打开后全屏、黑底，不跟主题：从原来的位置放大出来，往下拖回到原处。单指左右滑是下一张，双指和双击是缩放，点一下只留图片。
- 块上的工具条在 360px 宽的手机上要全部放得下：放不下的收进其中一个按钮，点开后换掉整条的内容，左边是返回。

### 16.12 窄屏上不要把两件事叠在一起

并排放得下的列表和内容（版本历史、附件列表），到了手机上是两页，不是上下两块。版本历史起先是下面一块面板盖着上面的对比：390 × 674 里，按钮、搜索、筛选占去三分之一，只看得见两个版本，上面那一块还常常是空的。

- 第一页只有列表：标题和数量，按天分组的卡片，每行最多两行字。底部一行是搜索和一个主按钮；不到 8 项一屏就看得完，不放搜索。
- 筛选和多选收进“⋯”。筛选开着时，标题下面有一个 `--ui-tint` 的标签写明在看什么，点它取消：看不见的筛选会让人以为东西丢了。
- 第二页留给内容：顶部是返回、一个两行的小岛（名称；在看什么、第几处）、“⋯”；底部一个切换和一个主按钮。很少用的选项放进底部面板，不做成常驻的栏。
- 要打字的面板放在**上面**，键盘不会盖住它；只是选择的面板从底部出来。底部的搜索框随键盘上移。
- 例外：改正文里某一样东西的面板（公式、图表的源码）贴着键盘，和屏幕一样宽。上面要留给正在改的东西，它跟着输入变，面板里不再另画一份。电脑上面板浮在它旁边，跟着它走。东西太高就缩到面板旁边放得下，不能有一头被盖住。
- 边写边检查的面板，停手约 1 秒才说哪里错了；写到一半本来就不完整。说的那句话可以点，光标跳到出错的地方。
- 判断用自己的宽度，不到 720px 就分成两页；触屏上高度不到 480px 也是，手机横过来宽是够了，高度不够分。键盘升起只改高度，不能因此换摆法。
- 菜单开着时，点别处只关菜单，不能同时点开它下面的那一行。

## 17. 补充：桌面上的编辑器（2026-12-24）

把桌面的文档编辑器做成浮岛时定下的规定，数值在 `packages/float-glass/src/editor.css`。别的“一整页内容加很多工具”的桌面应用也照这样做。

- **没有横贯页面的栏。** 正文铺满，从岛的后面滚过；岛与岛之间的空白，点下去就是点正文。
- 顶部最多三座岛，高 44px，离边 12px：左边是大纲、撤销、重做和标题，中间切换视图，右边是文件、历史、设置。用得最多的格式工具是底部居中的一座，高 48px，离底 14px，和手机的键盘工具栏是同一个位置、同一个样子。
- 格式工具也可以放在顶部（`toolbarPlacement: "top"`），高 44px，演示站和鱼忘的电脑版都是这样：习惯了桌面软件的人先往上面找。有顶栏时是第二行，隔 8px；页面没有顶栏、只在角上有一两个按钮时（例如分栏的笔记 app），和按钮在同一行。菜单向下展开，查找框让到下一行。评论框这样的小输入框仍然放在最下面。
- 底部那座从左到右：插入、文字类型、字号和字重、字的格式、段落和列表、插入内容、格式刷和清除。组与组之间空 10px，不画分隔线。同一个按钮不在两处出现，撤销和重做已经在顶部，就不放进底部。
- **文字类型和字号也是图标**（2027-01-01），宽 40px，和旁边一样重，没有箭头：
  - 类型是现在这一块的图标：T、H1、H2、H3、引用、提示框、代码。换了类型，新图标从下面 7px 处弹上来，320ms；“减弱动态效果”时不弹。列表、待办，或选中了几种，显示不带数字的 H。
  - 字号只写数字，圆体 15px、粗 600，不写 px。没有字号可说时（没选中文字）是“Aa”。插件给字号起了名字（“四号”）时显示名字。
  - 类型菜单里每一行就是它在正文里的样子：标题 24、20、17px 粗体，代码用等宽字体。右边的 Markdown 符号和对勾照旧。
  - 字号菜单是一排四个的数字，最上面一行是“默认字号”，正在用的是实心主色。有名字的字号放不进格子，仍是一列。
  - **字重**紧跟在字号右边，图标是从细到粗的三根竖线，同样宽 40px、没有箭头。菜单五行：“默认字重”和细、常规、中等、粗，每行用那种粗细写，正在用的右边打勾。不在图标里显示现在的粗细：20px 里三种粗细分不清，停留时的提示写着。
  - 鼠标停留的提示和读屏软件念全：“转换为  二级标题”“字号  26px”。
  - 原来写“二级标题 ⌄”“26px ⌄”：一排线条图标里只有这两个是字，笔画细、又宽，用户觉得突兀。做了四种能点的小样，用户选了这一种。没选的：两个合成一个按钮，点开一块面板（最省地方，但字号没有自己的按钮）；T、H1、H2、H3 平铺（最快，但多占 40px，后面的工具被挤出去）；一把左右拖的标尺（引用、代码放不进去，容易误拖）。比原来窄约 90px，后面能多露出两个工具。
- 菜单从自己的按钮里长出来（16.2），顶部的向下，底部的向上。跟着选区出现的小工具条和 `/` 菜单不属于任何按钮，只做很小的放大加淡入。
- **正文、光标和跳转都要让开岛。** 滚动容器用 `scroll-padding` 写明上下被盖住多少；大纲跳转后，标题在顶部的岛下面 12px 左右。
- 鼠标用的菜单行高 36px、字 14px；触屏是 44px、15px。触屏上能搜索的长列表（例如代码的语言）宽 180px，露出四行半：再高就占去手机的半屏，看不到正在改的东西。
- 保存状态和字数是左下角一座小岛，只说这两件事，其余的悬停才看得到。选中文字时，字数变成“已选 56 / 1,234 字”。
- **换到另一块时，拖动手柄滑过去**：200ms，`cubic-bezier(0.32, 0.72, 0, 1)`，不回弹；中途又换块，从当前位置接着走。每块其实各有一个手柄，新的从旧的位置出发，旧的同时隐藏。只移动图标，不移动按钮：按钮跟着走，就会挡住鼠标正要去的块，点也点不准。块与块之间的空隙不属于任何一块，所以手柄晚 80ms 才开始淡出，经过空隙时不闪。
- **块左边的拖动手柄对准内容的中间**：有文字的块对准第一行的中线，按这一行真实的高度算，放大的字和标题也一样；图片、表格、代码、画板这类没有文字的块在整块的垂直中间，块比窗口高时，停在看得见的部分里。
- **拖动手柄要一眼看得见**（2026-12-27）：图标 20px，六个圆点各 2.5px，颜色用 `--ui-soft`、不再调淡，按钮 24×24px，悬停时换成 `--ui-ink` 加浅底。原来图标 16px、圆点约 1.5px 又是八成透明度，用户说看不清。加宽只往左，离正文仍是 8px。
- **又有种类又有颜色的样式**（手绘的圈和线，2026-12-31）和字色一样是一个图标加小箭头，不写字：图标画着上次选的那种，点了直接用，箭头打开色板。色板一种一行、一色一列，每格 36px、间距 4px、圆角 11px，里面是用这个样式画的一个字，不是色点；已有的那种加 2px 强调色内框，按下缩到 0.9。选中文字的小工具条里也有它，色板朝上开，不挡选中的字，箭头也朝上；小工具条不放链接。
- 输入链接这类临时的输入框，点旁边或按 `Esc` 就关闭，不改动原来的内容；打开时，它要作用的那段文字保持选中的底色。
- 窗口变窄时，先收起不影响操作的，再让按钮横滑，不换行、不缩小。鼠标只有上下滚的滚轮，指针在岛上时，滚轮要变成横滑，否则右边的按钮点不到：

| 编辑器宽度 | 变化 |
| --- | --- |
| 不到 1400px | 左下角只留保存状态 |
| 不到 1280px | 左下角的岛只在保存出错时出现 |
| 不到 1180px | 旁边放不下大纲，大纲和它的按钮都不显示。没有效果的按钮不能亮着摆在那里 |
| 不到 720px | 顶部只留视图和右边一组，放不下就横滑，边缘淡出 |

## 18. 补充：宽屏上几页并排（2026-12-24）

手机上一页盖一页的应用（分类 → 列表 → 内容），在平板和电脑上把分类和列表并排摆开，内容打开时占满窗口。每一页还是原来那一页，有自己的岛，不为宽屏另做一套界面。实现见鱼忘的 `src/app/Columns.tsx`。

2026-12-28 改：第一版是分类、列表、内容三栏，可以收起前两栏。写东西时左边占掉太多，内容改成占满窗口，别的内容从左上角的按钮里换。

| 窗口宽度 | 摆法 |
| --- | --- |
| 700px 以上 | 分类 264px，列表占其余；内容盖住整个窗口 |
| 更窄，或屏幕短边不到 600px | 一页。手机横过来也是一页：高度不够，并排只会更挤 |

- 看**屏幕**的短边，不看窗口的高度：键盘升起时窗口会变矮，不能因此换摆法。
- 栏与栏之间只有一条 0.5px 的线，不用阴影，不用不同的底色。
- 每一栏的岛只在自己那一栏里：搜索框和写笔记在列表栏，宽度不超过那一栏。一栏里没有上一页时，不显示返回。
- **打开的那一行用 `aria-current` 标出来**：`--ui-tint` 叠在列表底色上；画廊里是一圈 2.5px 的主色。指针经过只加一层 `--ui-fill`，不能比“打开的”更显眼，也不能盖住它。
- 打开内容和手机上一样，从右边推入，盖住整个窗口（16.4），分类和列表作为一页左移 28%。在内容里换成另一篇时直接换，不推入：它不是更深的一层。
- 正文居中，默认不超过 46rem：一行太长读起来累。要铺满由用户在设置里选。
- **目录和别的内容分开放**（2027-01-01 改）：目录停在正文右边，没有底色和边框，宽 244px；可以收成一列短横，指针移过去像波浪一样变长，旁边出一张玻璃卡片。别的内容停在正文左边：内容宽 1056px 以上时有，宽 256px，每行 34px，从左上角的按钮长出来、缩回去，只有再点按钮才关，选了不关，下次还在。正文够宽时不动，不够才往旁边让（380ms，`--ui-push`，只动 `transform`，正文只重排一次）。换了一篇，它直接在那里，不再长一次。
- **窄窗口和手机上两样都在一个抽屉里**：从左边或右边滑出来（用户选，按钮跟着放到那一侧），宽 318px，离屏幕边 8px，圆角 30px，玻璃，**不加遮罩**；上面用分段选择切换两页，记住上次选的，两页的标签位置不变；每行 44px，选了一项就关。打开 500ms 带一点回弹，关上 280ms 不回弹，手指往回滑时跟着走。不做从屏幕边缘滑出来：那是系统的返回手势。
- 2026-12-28 到 2027-01-01 之间，两样在左上角的一个弹层里；再早的一版抽屉带遮罩、底色是实的，和别的弹层都不一样，没有被接受。实现见编辑器的 `packages/outline`。
- **目录的一行**：正在看的一节用主色字，左边一小段主色的标记，换一节时滑过去；打开时就在眼前。有下级的一行左边是箭头，展开时转 90°，点它折叠，点文字跳过去，两个各自能点到；正在看的一节被折叠时，标出上一级。大标题写半粗，它的下级不缩进。触屏上长的写两行：手指没有悬停提示。别的内容的列表里，打开的那一行仍用 `--ui-tint` 底。
- 快捷键 `⌘\` / `Ctrl+\` 打开和收起，按键的位置判断（`code`），中文键盘上它打出来是「、」。
- 确认框在整个窗口居中，不在栏里居中：它要先回答，别的栏也不能点。

---

# 第二部分：画板的全部功能与细节

这一部分记录 `packages/board` 实际做了什么，数值与源码一致（2026-12-23）。用途有两个：重做类似功能时照着实现；在别的项目里拿不准某个细节时，看画板是怎么处理的。

单位说明：**px** 是屏幕像素，**单位**是画布坐标，缩放 100% 时两者相等。`z` 是缩放比例。

## A1. 界面上有什么

| 区域 | 内容 | 什么时候出现 |
| --- | --- | --- |
| 左上岛 | 撤销、重做，不能用时变灰 | 只读时不出现 |
| 右上岛 | “更多” | 始终 |
| 右上蓝色按钮 | “完成” | 传了 `onDone`，或全屏打开时 |
| 底部工具岛 | 绘图、便笺、形状、文本、图片 | 只读、绘图时不出现；可用 `tools` 选择和排序，一个都没有时整座岛隐藏 |
| 底部笔盒 | 5 支笔、6 个颜色、对勾 | 只在绘图时，替换工具岛 |
| 左下岛 | 缩小、当前比例、放大；点比例回到 100% | 画板宽于 720px |
| 选择条 | 随选中内容变化，见 A5 | 有选中，且没有在拖动、缩放画布或编辑文字 |
| 弹层 | 面板、菜单 | 点开时 |
| 提示条 | 错误信息 | 失败时，3.5 秒 |

- 工具岛的每个按钮：绘图直接进入钢笔；便笺、形状打开面板；文本在画面中间新建并开始输入；图片打开系统选图，可多选。
- 点界面上的按钮不会让画板失去焦点，快捷键继续有效。
- 改变语言、主题、只读、工具等配置时，界面原地重建，画布内容和视图位置不变。

## A2. 视图：移动与缩放

| 项目 | 值 |
| --- | --- |
| 缩放范围 | 10%–800% |
| 按钮、快捷键缩放 | 每次 ×1.25 或 ÷1.25，以画面中心为中心，320 ms 动画 |
| `Ctrl/⌘` + 滚轮、触控板捏合 | 以指针为中心，比例乘 `exp(-Δ × 0.008)`，每次 Δ 限制在 ±60 |
| 双指捏合 | 以两指中点为中心，可同时平移 |
| 滚轮 | 平移；`⇧` + 滚轮横向平移；按行滚动的鼠标每行 16px，按页的每页 400px |
| 按住空格拖动、中键拖动 | 平移，光标为抓手 |
| 单指在空白处拖动 | 平移（选择模式） |
| 惯性 | 手指和笔有，鼠标没有；停住超过 60 ms 再松手不滑 |
| 显示全部 | 上方留 64px、下方留 96px 给工具条，左右留 48px 或宽度的 6%（取小），最多放大到 200% |
| 第一次显示 | 同上，但最多 100%；空画板的原点在正中，100% |
| Safari 桌面捏合 | 单独处理 `gesturestart` / `gesturechange` |

- 任何一次按下都会立刻停止惯性和镜头动画。
- 弹层里滚动不会带动画布。画布滚动不会带动外面的页面。
- 画板大小变化时在同一帧重画，不闪白。

### 背景

- 点阵（默认）、方格、横线、空白，在“更多”菜单顶部切换。它保存在画板里，切换可以撤销。
- 间距 24 单位，跟随缩放；屏幕上小于 17px 就加倍，大于 46px 就减半，所以永远不会太密或太疏。
- 背景不进入导出的图片。

## A3. 绘图

### 五支工具

| 工具 | 默认 | 可选粗细 | 画法 |
| --- | --- | --- | --- |
| 钢笔 | 自动色，4 | 2 4 7 12 20 | 实心轮廓，半宽 = 粗细 ÷ 2 ×（0.4 + 0.9 × 压力） |
| 荧光笔 | `#ffcc00`，24 | 12 18 24 34 48 | 等宽、平头，不透明度 0.45，浅色下正片叠底，字不会被盖住；深色下改为普通叠加 |
| 铅笔 | 自动色，4 | 2 4 7 12 20 | 半宽系数 0.6 + 0.6 × 压力，带颗粒纹理，不透明度 0.85 |
| 橡皮擦 | 半径 9px | — | 擦整条笔迹；不擦形状、便笺、文本、图片、连线 |
| 套索 | 圈选 | — | 蓝色点线圈（线宽 2，间隔 6），内部填 7% 的蓝 |

- 每支笔分别记住自己的颜色和粗细。刷新后恢复默认，不保存。
- 笔尖和笔身色环显示当前颜色。没选中的笔露出一截，悬停再升 7px，选中升起 26px。
- 再点一次选中的笔，弹出 5 种粗细；预览是斜 35° 的短线，荧光笔按一半粗细显示。选了就关。
- 旁边的常用色：自动、`#007aff`、`#34c759`、`#ffcc00`、`#ff3b30`，加一个打开全部颜色的彩色圆点；当前颜色不在常用色里时，圆点带选中圈。
- 选橡皮擦或套索时，颜色区变淡并且不能点。
- 点对勾、按 `V` 或 `Esc` 结束绘图。换工具会清除选中。

### 手感

- **压感**：触控笔用真实压力，每个点向新值靠近 50%。鼠标和手指没有压力，用速度模拟：越快越细，目标值 `0.7 − 速度 × 0.13`，限制在 0.36–0.72，每个点靠近 12%，起始 0.55。
- **平滑**：每个新点只走到实际位置的 60%，去掉手抖；抬笔时补上最后一点，笔画不会短一截。
- 使用浏览器合并掉的中间点（`getCoalescedEvents`），画得快也不会变成折线。
- 只点一下会留下一个圆点。
- 急转弯处分段绘制并互相重叠，转角保持圆润，不会出现尖刺和破洞。
- 正在画的笔迹与存下来的用同一精度，抬笔时纹理和粗细不跳变。
- 橡皮擦经过的笔迹先变成 25% 不透明，抬起时才真正删除；一次擦除是一步撤销。光标是一个灰色圆圈。

### 笔和手指

- 用过一次触控笔后，在绘图模式下手指只移动画布，不会误画。
- 笔尖按着屏幕时，新落下的手指和手掌全部忽略。
- 第二根手指落下时，放弃第一根手指刚开始的笔画，转为捏合。

### 套索

- 圈住一个元素 60% 以上的点才算选中。便笺和形状看四个角加中心，笔迹看每个点，连线看 13 个取样点。
- 原地点一下，选中点到的那个元素。
- 圈选后可以直接在选框里拖动，不用换工具。

## A4. 元素

### 新建

- 元素出现在画面正中。那里已经有东西就向右下挪 20 单位，直到空出来。
- 大小随缩放调整，在屏幕上始终顺手：尺寸除以缩放比例，比例按 25%–200% 限制。
- 出现时从 0.82 弹到 1，420 ms；随即选中，可以直接打字。

| 元素 | 100% 时的默认样子 |
| --- | --- |
| 便笺 | 190 × 190，字号 20，圆角 6，7 种颜色，左上对齐，四周内边距 16 或宽度的 9%（取小） |
| 形状 | 圆角矩形、矩形、平行四边形、箭头、气泡为 180 × 110，其余 150 × 150；填充 `#d9ebff`，描边 `#007aff` 2，字号 17，文字居中 |
| 直线、箭头 | 长 180，自动色，粗 2.5 |
| 曲线箭头 | 180 × 90，自动色，粗 2.5 |
| 文本 | 字号 20，宽度跟随文字 |
| 图片 | 长边最多 320，原图更小就用原尺寸 |

### 便笺

- 阴影由 7 层很淡的圆角矩形叠成（各 1.8% 黑），导出 SVG 时也一样，不依赖滤镜。
- 便笺大小不变：字放不下时字号每次缩到 93%，最小 6。
- 深色主题下便笺仍是亮色纸，文字用深色。

### 形状

12 种形状，每种都规定了能写字的区域，文字不会伸出轮廓。

| 形状 | 轮廓 | 文字区域（占宽高的比例：左、上、宽、高） |
| --- | --- | --- |
| 圆角矩形 | 圆角 = 短边 × 0.18 | 整个 |
| 矩形 | 直角 | 整个 |
| 椭圆 | — | 0.13 0.13 0.74 0.74 |
| 三角形 | 顶点在上方正中 | 0.24 0.44 0.52 0.52 |
| 菱形 | 四边中点相连 | 0.20 0.20 0.60 0.60 |
| 平行四边形 | 斜切 = min(宽 × 0.22, 高 × 0.5) | 0.16 0 0.68 1 |
| 六边形 | 左右切角 = min(宽 × 0.25, 高 × 0.5) | 0.12 0 0.76 1 |
| 五角星 | 内圈半径 0.42，拉伸填满外框 | 0.27 0.33 0.46 0.40 |
| 对话气泡 | 尾巴高 18%，在左下 | 0 0 1 0.82 |
| 心形 | 贝塞尔曲线 | 0.15 0.14 0.70 0.50 |
| 云朵 | 贝塞尔曲线 | 0.12 0.26 0.76 0.62 |
| 箭头 | 箭头长 = min(宽 × 0.5, 高 × 0.7)，箭杆占中间一半高 | 0.02 0.25 0.78 0.50 |

文字区域再向内缩 min(10, 宽 × 6%, 高 × 6%)。描边 0.5–16，也可以没有；填充也可以没有。虚线的长短随粗细变化：线段 `粗细 × 2 + 4`，间隔 `粗细 × 1.5 + 4`。

### 文本与文字规则

- 文本有两种宽度：跟随内容；拖左右边之后固定宽度、自动换行。
- 拖文本的四角改字号，拖左右边改换行宽度，高度自动。
- 不设文字颜色时自动选：底色亮度高于 0.62 用 `#1c1c1e`，否则用白色；没有底色时用自动色。
- 行高 1.3。中文逐字换行，标点不出现在行首或行尾，英文按单词换行，太长的单词在中间断开，行尾空格不占宽度。
- 编辑时的文本框与画布上的文字重合，进入和退出编辑时文字不跳动、不重新换行。
- 旋转过的文本在变高时保持上边缘不动。

### 图片

- 来源：选图、拖进画板（放在松手的位置）、粘贴（放在中间）。一次多张时每张错开 24。
- 圆角 min(10, 宽 × 4%, 高 × 4%)。文件名去掉扩展名后作为替代文字。
- 默认存在画板里：长边超过 1800 像素或文件超过 200 KB 时缩小并转成 WebP（质量 0.85）；GIF 和 SVG 不动；转完反而更大也不动。
- 给了 `uploadImage` 就把原文件交给它，只存返回的地址。
- 加载中显示灰色圆角块，失败时在灰块上画叉。多张里有一张失败，其余照常加入。

### 连线

- 直线或曲线，两端都可以有箭头，实线或虚线。箭头大小 `7 + 粗细 × 2.6`。
- 端点吸附在元素四条边的中点，与边缘留 6 单位的空隙，之后跟着元素移动、缩放、旋转。
- 吸附范围 18px，目标元素显示蓝框，吸附点显示半径 6 的蓝点。不能连到笔迹或另一条线，一条线的两端不能连同一个元素。
- 曲线从边的正对方向出来，弯曲程度是距离的 45%，限制在 24–240。
- 选中元素后，四边外 20px 处有蓝点，从那里拖出就是一条曲线箭头，松手后自动选中。
- 选中连线时只有两个端点手柄；拖端点时按住 `⇧`，角度按 15° 一格。
- 删除被连着的元素，线留下，端点停在原来的位置。复制时，两端都在选中范围内的保持连接，否则变成自由端点。
- 移动一条线时，只有没吸附的端点会动。

## A5. 选择与编辑

### 怎么选

| 操作 | 结果 |
| --- | --- |
| 点元素 | 选中最上面的一个 |
| `⇧` + 点 | 加选或减选 |
| 鼠标、笔在空白处拖 | 选框，碰到就算：笔迹要有点落在框里，连线要有取样点落在框里；`⇧` 在原有基础上加 |
| 套索 | 见 A3 |
| `Ctrl/⌘ + A` | 全选 |
| 点空白处 | 取消 |
| 触屏点已选中的便笺、形状、文本 | 开始编辑文字 |

点选有容差：鼠标和笔 6px，手指 14px。形状按真实轮廓判断，不是外框，中间没有填充也能点中。选框用 10% 的蓝填充，60% 的蓝描边，圆角 4。

### 选中之后看到什么

- 单选：蓝框贴着元素并随它旋转。多选：每个元素淡蓝框（45%），外面一个总框。
- 手柄：四角白圆点；形状和便笺另有四边的胶囊（宽、高太小时自动隐藏），文本只有左右两边；右下角外 16px 是白底的旋转手柄；四边外 20px 是连线蓝点（笔迹没有）。
- 拖动、缩放、旋转过程中只留框，松手后手柄和选择条回来。
- 手柄的可点范围比看起来大：悬停 9px，鼠标按下 10px，手指 20px。
- 悬停在手柄上时，光标方向跟着元素旋转。

### 选择条的内容

| 选中 | 从左到右 |
| --- | --- |
| 便笺 | 颜色、文字 |
| 形状 | 填充、描边、文字 |
| 连线 | 颜色、线条 |
| 笔迹 | 颜色、粗细 |
| 文本 | 文字 |
| 图片 | 没有样式项 |
| 类型不同 | 都能写字的有“文字”，否则没有样式项 |

后面固定是分隔线、复制一份、删除、更多。填充是实心圆点，描边是圆环，“无”是白底红斜杠，一眼就能分清。多选时面板显示第一个元素的值，修改应用到所有选中的同类元素。

### 面板

| 面板 | 内容 |
| --- | --- |
| 颜色 | 色块，最后一个彩色圆点展开 12 × 10 色格（一行灰阶加九行色相），再加系统取色器；取色器关闭时才应用，不会产生一串撤销 |
| 描边 | 颜色（可选无）、粗细滑块 0.5–16、实线或虚线 |
| 线条 | 粗细滑块 0.5–16、实线或虚线、直线或曲线、起点箭头、终点箭头 |
| 笔迹粗细 | 滑块 1–30，荧光笔 1–60 |
| 文字 | 字号加减（每次 ×1.18 或 ÷1.18，6–400）、粗体、左中右对齐、颜色 |
| 便笺 | 4 列纸片，点了就放 |
| 形状 | 5 列，12 种形状加直线、箭头、曲线箭头 |

滑块拖动时轨道实时变化，松手才应用，算一步撤销。面板打开时改了样式，选择条会更新，面板留在原处不动。

### 移动、缩放、旋转

- **移动**：`⇧` 只走横或竖；吸附到可见元素的边和中线（最多取最上层的 200 个），显示橙黄色参考线；`Alt/⌥` 临时关闭吸附。只有笔迹时不吸附。
- **缩放**：对面的角或边固定不动，旋转过的也一样。形状、便笺可以自由变形，`⇧` 保持比例；图片、笔迹、多选始终等比。最小 12px。多选缩放时字号一起变，最小到 5%。
- **旋转**：绕选中内容的中心；离 45° 的倍数 3° 以内自动吸住；`⇧` 按 15° 一格。

### 菜单

长按只在选择模式下有效，绘图时长按就是在画。

**元素**（右键、长按、选择条的更多）：编辑文字（单选且能写字时）｜拷贝、剪切、复制一份｜移到最前、前移一层、后移一层、移到最后｜删除。

**空白处**（右键、长按）：粘贴（没有拷贝过就变灰；粘在点的位置）、全选、显示全部内容。

**右上角更多**：背景四选一｜显示全部内容、全选｜导出为 PNG、导出为 SVG｜清空画板。空画板时，全选、导出和清空变灰。只读时只有显示全部内容和导出。清空不询问，撤销可以找回。

在没选中的元素上打开菜单，会先选中它。只读时右键和长按没有菜单。

### 编辑文字

- 开始：双击便笺、形状、文本；选中后直接打字、按 `Enter`、从菜单选编辑文字；触屏点两次。双击空白处新建文本（鼠标和笔）。
- 双击的判定：400 ms 以内、16px 以内、同一个元素。
- 结束：点别处、`Esc`、`Ctrl/⌘ + Enter`。切换到别的应用再回来，编辑不会中断。
- 没写字的新文本自动消失，不留撤销记录；把旧文本删空，等于删除它。
- 手机键盘弹出时，画布自动移动，让正在写的文字露在键盘上方。
- 字号小于 16px 时，文本框用 16px 再缩小显示，防止 iOS 放大页面。
- 输入法组字期间不响应 `Esc` 和 `Enter`；用输入法直接对选中的便笺打字也有效。

### 复制与粘贴

- 拷贝同时写入两种内容：画板自己的格式，可以粘贴到另一个画板；纯文本，可以粘贴到别的应用。
- 粘贴画板内容：原位置还看得见，就错开 24；看不见，就放到画面中间。粘贴后选中新的一份。
- 粘贴外部图片会添加图片。粘贴外部文字会新建文本，超过 420 宽就换行，最多 2 万字。
- 从别的画板粘贴时重新分配编号，内容先经过检查。
- 菜单里的粘贴只认同一页面里拷贝过的画板内容；外部内容用快捷键粘贴。

### 撤销

- 最多 200 步。一次拖动、一次书写、一次擦除、一次文字编辑、一次样式修改各算一步。方向键每按一次算一步。
- 正在输入文字时也能点撤销：先结束输入，再撤掉刚写的内容。
- 操作中途被打断（第二根手指落下、`Esc`、系统取消），恢复到开始之前，不留记录。
- 选中状态、视图位置、当前工具不进撤销。

## A6. 快捷键

只在画板有焦点时有效。Mac 用 `⌘`，其他系统用 `Ctrl`。

| 键 | 作用 |
| --- | --- |
| `V` | 选择 |
| `P` `M` `B` | 钢笔、荧光笔、铅笔 |
| `E` `L` | 橡皮擦、套索 |
| `T` `N` | 新建文本、黄色便笺 |
| `空格` + 拖动 | 移动画布 |
| `Ctrl/⌘ + Z` / `⇧ Z` / `Y` | 撤销 / 重做 / 重做 |
| `Ctrl/⌘ + A` | 全选 |
| `Ctrl/⌘ + C` `X` `V` | 拷贝、剪切、粘贴 |
| `Ctrl/⌘ + D` | 复制一份，错开 24 |
| `Delete` `Backspace` | 删除 |
| 方向键 / `⇧` + 方向键 | 移动 1 / 10 单位 |
| `Ctrl/⌘ + ]` / `[` | 前移、后移一层；加 `⇧` 移到最前、最后 |
| `Ctrl/⌘ + +` / `-` / `0` | 放大、缩小、100% |
| `⇧ + 1` | 显示全部。不用 `Ctrl/⌘ + 1`，浏览器用它切换标签页 |
| `Enter` | 编辑选中的文字 |
| `Esc` | 依次：关闭弹层、放弃进行中的操作、取消选中、结束绘图；全屏时最后关闭画板 |
| 菜单里 `↑` `↓` | 在可用的项之间循环 |

选中一个能写字的元素时，字母直接变成输入，不切换工具。没提供的工具，它的快捷键也不起作用。只读时只有空格、缩放、`⇧ + 1` 和 `Esc` 有效。

## A7. 全屏打开与放进文档

**全屏**（`openBoard`）
- 用模态 `<dialog>` 盖住页面，焦点留在里面，页面停止滚动。
- 从 `from` 指定的元素处展开，320 ms；关闭时原路收回，200 ms。
- “完成”、`Esc`、手机返回手势都是同一件事：结束文字编辑 → `onDone` → 收起 → `onClose` → 焦点回到原处。
- `destroy()` 立即关闭，不触发 `onDone`。

**放进 app 时**
- 画板盖住全屏，但 app 不知道它开着，系统的返回键会直接退出下面的页面。打开时用 `onOpen(close)` 往返回栈里压一层，返回就调用 `close`；自己关闭时（`onClose`）把这一层取走。
- 返回键只离开画板，等同“完成”，内容已保存，不弹确认。
- 毛玻璃开关、底色和安全区由 app 给：覆盖 `--yb-glass`、`--yb-blur`、`--yb-paper`、`--yb-safe-top/right/bottom/left`。
- 应用里的网页视图没有下载。导出的图片交给 `saveFile(file)`，由 app 打开系统的分享面板。
- 切到后台时画板先把内容交给文档，app 必须**当场**写盘，不能再等防抖。
- 键盘弹出和收起会改变画布大小，而改大小会清空画布：必须在同一帧整张重画，否则内容会消失到下一次操作。
- Chrome 104 以下没有 `translate` 属性，99 以下没有 `ctx.roundRect()`：定位要有 `transform` 的退路，圆角要自己画，否则工具条错位、画图出错。

**编辑器里的块**（`boardBlock`）
- `/` 菜单里搜“画板 白板 手绘 涂鸦 流程图 无边记”或 board、whiteboard、canvas、draw、sketch、freeform、diagram 都能找到。
- 空的块是点阵底、蓝色图标加“点按开始绘制”，最矮 150px。有内容时显示静态图，最高 36rem，1px 灰边、圆角 14，悬停时边框变蓝。
- 点一下全屏打开，关闭时整次编辑写回文档，是文档里的一步撤销；没有改动就不写。
- 画板打开期间页面被切到后台，会先写回一次，避免丢失。
- 鼠标移上去就开始下载画板代码，点开时不用等；下载失败，再点会重试。
- 文档只读时画板也只读；只读的空块不能点。
- 静态图里的自动色跟随正文颜色，便笺和形状里的文字计入纯文本。
- Markdown 里是一行 JSON 的 `block:board` 代码块；导出的 HTML 是内联 SVG，不需要样式表。

## A8. 数据、保存与导出

**数据**
- 普通 JSON：`{ version: 1, background, elements }`，数组顺序就是从下到上的层次。元素不可变，每次修改产生新对象。
- 元素类型：`ink` `shape` `sticky` `text` `image` `line`。字段见 A9。
- 颜色 `"auto"`：浅色主题下是 `#1c1c1e`，深色主题下是白。
- 笔迹按差值压缩成文本，每点约 5 个字符，压力分 60 级。存之前去掉多余的点（偏差 0.2px 以内，间隔不超过 9px）。坐标精度随书写时的缩放提高，从 1/8 到 1/256 单位，放大后写的小字不变形。
- 读入时逐项检查：只留认识的字段，限制数值范围，颜色只收十六进制、`auto`、`none`，图片地址只收 `http(s)`、`blob`、相对地址和图片类型的 `data:`，编号重复的丢掉。读不懂的跳过，不报错。

**保存**
- `storageKey` 开启自动保存：IndexedDB 数据库 `yueboard`，仓库 `boards`。改动后 400 ms 写入，页面切到后台或卸载时立即写。
- 已保存的内容优先于 `data`。但在读完之前用户已经动过，就不再覆盖。
- 保存失败时提示“画板没有保存成功，请先导出备份”，并调用 `onError`。

**导出**
- PNG：默认 2 倍，四周留 24，底色跟随主题，可以透明。长边最多 8000 像素，总数最多 1600 万，超过就自动降低倍数。先等图片加载，最多 15 秒。
- SVG：按内容裁剪，默认透明底，图片地址原样保留，文字仍是文字。不需要浏览器也能生成。
- 从菜单导出的文件名是“画板.png”“画板.svg”。
- 来自不允许跨域读取的网站的图片，PNG 里显示为灰块。

## A9. 对外接口

**入口**：`createBoard(目标, 配置)`、`openBoard(配置)`、`boardBlock(配置)`、`boardToSvg`、`readBoard`、`emptyBoard`、`newId`、`packPoints`、`unpackPoints`、`SHAPE_KINDS`、`BOARD_TOOLS`。另有 React 和 Vue 的 `<YueBoard />`、只生成 SVG 的 `/render`、CDN 用的 `window.YueBoard`。

### 配置项

| 配置 | 说明 | 默认 |
| --- | --- | --- |
| `data` | 初始内容，`getData()` 返回的格式 | 空画板 |
| `locale` | `"zh"` 或 `"en"` | 页面的 `<html lang>`，没有时用浏览器语言；中文以外都用英文 |
| `messages` | 覆盖任意文案（部分对象即可） | — |
| `theme` | `"light"` `"dark"` `"auto"`（跟随系统） | `"auto"` |
| `readOnly` | 只能移动、缩放和导出 | `false` |
| `tools` | 底部工具条提供哪些工具、按什么顺序：`draw` `sticky` `shape` `text` `image` | 全部 |
| `background` | 画板没有自己选过背景时用哪种：`dots` `grid` `lines` `none` | `"dots"` |
| `storageKey` | 自动存到浏览器的 IndexedDB，见 A8 | — |
| `uploadImage(file)` | 存放图片，返回地址，见 A4 | 压缩后存进画板 |
| `onChange(change, board)` | 每次改完后调用。`change` 是 `{ revision, origin }`，`origin` 为 `edit` `undo` `redo` `set` | — |
| `onDone(board)` | 传了就在右上角显示“完成”按钮，点击时调用 | — |
| `onReady(board)` | 可以使用了；有 `storageKey` 时在读完保存的内容之后 | — |
| `onError(error)` | 图片添加、保存或导出失败，界面上已经提示过用户 | — |
| `className` | 根元素的类名 | — |

除 `data` 和 `storageKey` 外，都可以用 `board.update({ … })` 在运行中修改。

`openBoard` 另有：

| 选项 | 说明 |
| --- | --- |
| `from` | 从这个元素的位置展开，例如缩略图 |
| `onDone(board)` | 按“完成”、`Esc` 或手机返回手势时调用，随后关闭 |
| `onClose()` | 关闭后调用，不论怎样关闭 |

`boardBlock` 的选项：

| 选项 | 说明 | 默认 |
| --- | --- | --- |
| `type` | 块的类型名，也是 Markdown 里 `block:` 后面的名字 | `"board"` |
| `label` | `/` 菜单里的名字：文字，或编辑器文案的键名 | 按 `locale` 取“画板”或“Board” |
| `locale` `messages` `tools` `background` `uploadImage` `onError` | 与画板的同名配置项相同。编辑器不会把自己的语言和上传函数传过来，需要在这里给 | 语言跟随页面的 `<html lang>` |

### 实例方法

| 方法 | 说明 |
| --- | --- |
| `getData()` / `setData(data)` | 读取 / 替换整个画板。`setData` 会清空撤销历史，传 `null` 得到空画板 |
| `isEmpty()` | 画板上是否什么都没有 |
| `insert(elements)` | 在最上层加入元素，算一步撤销，返回它们的 id |
| `getSelection()` / `setSelection(ids)` | 选中的元素 id |
| `getTool()` / `setTool(tool)` | 当前工具：`select` `pen` `marker` `pencil` `eraser` `lasso` |
| `setPen(tool, { color, size })` | 某支笔接下来的颜色和粗细 |
| `undo()` / `redo()` | 撤销 / 重做，最多 200 步 |
| `zoomToFit()` / `getZoom()` / `setZoom(zoom)` | 显示全部内容 / 读取、设置缩放，范围 0.1–8 |
| `toSvg(options?)` / `toPng(options?)` | 导出，见 A8 |
| `update(options)` | 修改配置 |
| `focus()` / `destroy()` | 聚焦 / 卸载 |
| `root` / `revision` | 根元素 / 改动计数，刚载入为 0 |

### 导出选项

| 选项 | 适用 | 说明 | 默认 |
| --- | --- | --- | --- |
| `padding` | 两者 | 内容四周的留白 | `24` |
| `background` | 两者 | 底色 | SVG 透明；PNG 为当前主题的纸色 |
| `scale` | PNG | 每个单位多少像素。很大的画板会自动降低，长边不超过 8000 像素，总数不超过 1600 万 | `2` |
| `ink` | SVG | “自动”颜色显示成什么，可以是 `currentColor` 或 CSS 变量 | 当前主题的黑或白 |
| `className` / `title` | SVG | `<svg>` 的类名 / 无障碍名称 | — |

### 数据字段

```ts
interface BoardData {
	version: 1;
	background?: "dots" | "grid" | "lines" | "none";
	elements: BoardElement[]; // 从下层到上层
}
```

除连线外，每个元素都有 `id`、`x`、`y`、`w`、`h`，以及可选的 `rotation`（顺时针角度，绕中心）。颜色是 `#rgb`、`#rrggbb`、`#rrggbbaa` 或 `"auto"`（浅色主题下黑，深色主题下白）；形状的 `fill`、`stroke` 还可以是 `"none"`。

| `type` | 其他字段 |
| --- | --- |
| `ink` | `tool`（`pen` `marker` `pencil`）、`color`、`size`、`nw`、`nh`、`points`。`points` 是压缩过的点，`nw` × `nh` 是笔迹在点的单位下的大小，显示时缩放到 `w` × `h`，`size` 用同样的单位 |
| `shape` | `kind`、`fill`、`stroke`、`strokeWidth`、`dash?`，加文字字段 |
| `sticky` | `fill`，加文字字段 |
| `text` | 文字字段，`wrap?`（宽度固定、自动换行；否则宽度跟随文字） |
| `image` | `src`、`alt?` |
| `line` | 没有位置和大小，用 `a`、`b` 两个端点；`route`（`straight` `curved`）、`color`、`strokeWidth`、`dash?`、`arrowStart?`、`arrowEnd?` |

- **文字字段**：`text`、`fontSize`、`bold?`、`align?`（`left` `center` `right`）、`textColor?`（不写时按底色自动选深浅）。
- **形状 `kind`**：`rounded` `rect` `ellipse` `triangle` `diamond` `parallelogram` `hexagon` `star` `bubble` `heart` `cloud` `arrow`，也可以从 `SHAPE_KINDS` 读取。
- **连线端点**：`{ x, y }`；连着元素时加 `to`（元素 id）和 `side`（0 上、1 右、2 下、3 左），位置以元素为准。
- **笔迹的点**：用 `packPoints([{ x, y, p }])` 和 `unpackPoints(text)` 转换，坐标会取整，`p` 是 0–1 的压力。

```ts
import { newId } from "@yumg/yueboard";

const a = newId();
const b = newId();
const text = { fontSize: 17, fill: "#d9ebff", stroke: "#007aff", strokeWidth: 2 };
board.insert([
	{ id: a, type: "shape", kind: "rounded", x: 0, y: 0, w: 160, h: 80, text: "开始", ...text },
	{ id: b, type: "shape", kind: "ellipse", x: 280, y: 0, w: 160, h: 80, text: "结束", ...text },
	{
		id: newId(),
		type: "line",
		a: { x: 0, y: 0, to: a, side: 1 },
		b: { x: 0, y: 0, to: b, side: 3 },
		route: "curved",
		color: "auto",
		strokeWidth: 2.5,
		arrowEnd: true,
	},
]);
```

### 其他

- 语言：`zh` 开头用中文，其余用英文；没指定时看 `<html lang>`，再看浏览器。任何一条文案都能单独覆盖。
- 主题：浅色、深色、跟随系统；系统切换时立即更新。
- React 组件换回调函数不会重建画板；`storageKey` 变化才重建。
- 演示页 `/board` 的参数：`lang=en`、`doc=empty`、`doc=sample`、`readOnly=1`、`theme=light|dark|auto`。

## A10. 性能

- 两层画布：内容一层，正在画的笔迹、选框、手柄一层。写字时不重画内容。
- 每帧最多画一次；只画看得见的元素。元素的路径、文字排版、图片都有缓存。
- 可见元素超过 500 个时，移动中先整体平移已画好的画面，每 120 ms 和停下时重画。
- 像素密度最多按 3 倍计算。
- 实测（Mac，1280 × 800，2 倍屏）：500 条笔迹移动时帧间隔中位数 16.7 ms；3000 条中位数 16.7 ms，P95 53 ms。

## A11. 可访问性与适配

- 根元素 `role="application"` 并带名称；工具条、菜单、分段控件、开关、提示条都有对应的角色和状态；图标按钮都有名称和悬停提示。
- 收起的工具条和正在关闭的弹层设为 `inert`，键盘进不去。
- 画布上的内容本身对读屏软件不可见。这是限制。
- 适配刘海屏安全区；380px 以下笔盒收紧；弹层不超出画板，内容过长时在内部滚动。
- “减少动态效果”下：没有弹簧、惯性、镜头动画和落下动画，功能不变。

## A12. 有意没做，和已知的不足

- 没做：擦掉笔画的一段、编组、锁定、折线连线、标尺、手绘形状识别、多人协作、画板列表。
- 画布上的蓝色选框固定是 `#007aff`，换主题变量或深色主题都不变。
- 触屏双击空白处不会新建文本，用工具岛的“文本”。
- 打开弹层时焦点不会自动移进去，键盘用户要自己按 `Tab`。
- iPhone、iPad、Apple Pencil、Safari、Firefox 和真实输入法还没有在真机上测过。

## A13. 全部文案

可以直接当作同类界面的用词表。键名就是 `messages` 里的路径。

| 键 | 中文 | 英文 |
| --- | --- | --- |
| `board` | 画板 | Board |
| `done` | 完成 | Done |
| `undo` | 撤销 | Undo |
| `redo` | 重做 | Redo |
| `more` | 更多 | More |
| `zoomIn` | 放大 | Zoom in |
| `zoomOut` | 缩小 | Zoom out |
| `zoomFit` | 显示全部内容 | Zoom to fit |
| `zoomReset` | 实际大小 | Actual size |
| `tools.label` | 工具 | Tools |
| `tools.draw` | 绘图 | Draw |
| `tools.sticky` | 便笺 | Sticky note |
| `tools.shape` | 形状 | Shapes |
| `tools.text` | 文本 | Text |
| `tools.image` | 图片 | Image |
| `tools.pen` | 钢笔 | Pen |
| `tools.marker` | 荧光笔 | Marker |
| `tools.pencil` | 铅笔 | Pencil |
| `tools.eraser` | 橡皮擦 | Eraser |
| `tools.lasso` | 套索 | Lasso |
| `tools.finish` | 结束绘图 | Finish drawing |
| `shapes.rounded` | 圆角矩形 | Rounded rectangle |
| `shapes.rect` | 矩形 | Rectangle |
| `shapes.ellipse` | 椭圆 | Ellipse |
| `shapes.triangle` | 三角形 | Triangle |
| `shapes.diamond` | 菱形 | Diamond |
| `shapes.parallelogram` | 平行四边形 | Parallelogram |
| `shapes.hexagon` | 六边形 | Hexagon |
| `shapes.star` | 五角星 | Star |
| `shapes.bubble` | 对话气泡 | Speech bubble |
| `shapes.heart` | 心形 | Heart |
| `shapes.cloud` | 云朵 | Cloud |
| `shapes.arrow` | 箭头形状 | Block arrow |
| `shapes.line` | 直线 | Line |
| `shapes.lineArrow` | 箭头 | Arrow |
| `shapes.connector` | 曲线箭头 | Curved arrow |
| `style.color` | 颜色 | Color |
| `style.fill` | 填充颜色 | Fill |
| `style.stroke` | 描边 | Outline |
| `style.text` | 文字 | Text |
| `style.line` | 线条 | Line |
| `style.width` | 粗细 | Width |
| `style.size` | 字号 | Text size |
| `style.smaller` | 减小字号 | Smaller text |
| `style.larger` | 增大字号 | Larger text |
| `style.bold` | 粗体 | Bold |
| `style.alignLeft` | 左对齐 | Align left |
| `style.alignCenter` | 居中 | Center |
| `style.alignRight` | 右对齐 | Align right |
| `style.solid` | 实线 | Solid |
| `style.dashed` | 虚线 | Dashed |
| `style.straight` | 直线 | Straight |
| `style.curved` | 曲线 | Curved |
| `style.arrowStart` | 起点箭头 | Arrow at start |
| `style.arrowEnd` | 终点箭头 | Arrow at end |
| `style.none` | 无 | None |
| `style.auto` | 自动（随深浅色变化） | Automatic (follows light and dark) |
| `style.allColors` | 全部颜色 | All colors |
| `style.custom` | 自定颜色… | Custom color… |
| `actions.edit` | 编辑文字 | Edit text |
| `actions.duplicate` | 复制一份 | Duplicate |
| `actions.remove` | 删除 | Delete |
| `actions.copy` | 拷贝 | Copy |
| `actions.cut` | 剪切 | Cut |
| `actions.paste` | 粘贴 | Paste |
| `actions.selectAll` | 全选 | Select all |
| `actions.front` | 移到最前 | Bring to front |
| `actions.forward` | 前移一层 | Bring forward |
| `actions.backward` | 后移一层 | Send backward |
| `actions.back` | 移到最后 | Send to back |
| `actions.clear` | 清空画板 | Clear board |
| `actions.exportPng` | 导出为 PNG | Export as PNG |
| `actions.exportSvg` | 导出为 SVG | Export as SVG |
| `background.label` | 背景 | Background |
| `background.dots` | 点阵 | Dots |
| `background.grid` | 方格 | Grid |
| `background.lines` | 横线 | Lines |
| `background.none` | 空白 | Blank |
| `block.empty` | 点按开始绘制 | Tap to start drawing |
| `block.edit` | 编辑画板 | Edit board |
| `block.view` | 查看画板 | View board |
| `block.keywords` | 画板 白板 手绘 涂鸦 流程图 无边记 | board whiteboard canvas draw sketch freeform diagram |
| `imageFailed` | 图片添加失败 | The image could not be added |
| `saveFailed` | 画板没有保存成功，请先导出备份 | The board could not be saved. Export a copy first. |
| `exportFailed` | 导出失败 | Export failed |

## A14. 全部图标和笔盒图形

从 `packages/board/src/ui/icons.ts` 生成。`icons` 是线性图标，第二个参数 20 表示用在菜单和面板里；`lineIcons` 是形状面板里的三种线；`penArt` 是笔盒里的五支笔，笔尖颜色由 CSS 变量 `--ui-tip` 决定。形状面板的 12 个图标不是单独画的，直接用形状的轮廓填 `--ui-soft`。

```ts
const icon = (body: string, size = 24) =>
	`<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`;

export const icons = {
	undo: icon(
		'<path d="M8.5 5 4.5 9l4 4"/><path d="M4.5 9H14a5.5 5.5 0 0 1 0 11h-3"/>',
	),
	redo: icon(
		'<path d="m15.5 5 4 4-4 4"/><path d="M19.5 9H10a5.5 5.5 0 0 0 0 11h3"/>',
	),
	more: icon(
		'<circle cx="12" cy="12" r="9"/><g fill="currentColor" stroke="none"><circle cx="8" cy="12" r="1.2"/><circle cx="12" cy="12" r="1.2"/><circle cx="16" cy="12" r="1.2"/></g>',
	),
	dots: icon(
		'<g fill="currentColor" stroke="none"><circle cx="6" cy="12" r="1.7"/><circle cx="12" cy="12" r="1.7"/><circle cx="18" cy="12" r="1.7"/></g>',
	),
	plus: icon('<path d="M12 6v12M6 12h12"/>', 20),
	minus: icon('<path d="M6 12h12"/>', 20),
	check: icon('<path d="m5.5 12.5 4.2 4.300L18.5 7.5" stroke-width="2.2"/>'),
	draw: icon(
		'<path d="M14.8 5.2 18.8 9.2 9 19l-5 1 1-5z"/><path d="m12.7 7.3 4 4"/><path d="M13.5 20c2-1.6 3.3.6 4.7.2.8-.2 1.3-.7 1.8-1.2"/>',
	),
	sticky: icon(
		'<path d="M5.5 4h13A1.5 1.5 0 0 1 20 5.500V14l-6 6H5.500A1.5 1.5 0 0 1 4 18.500v-13A1.5 1.5 0 0 1 5.5 4z"/><path d="M20 14h-4.500a1.5 1.5 0 0 0-1.5 1.500V20"/><path d="M8 8.500h8M8 12h4.5"/>',
	),
	shape: icon(
		'<rect x="3.5" y="3.5" width="11" height="11" rx="2"/><path d="M17.2 9.700a5.7 5.7 0 1 1-7.5 7.5"/>',
	),
	text: icon(
		'<path d="M4 7.500V6a2 2 0 0 1 2-2h1.500M16.5 4H18a2 2 0 0 1 2 2v1.500M20 16.500V18a2 2 0 0 1-2 2h-1.500M7.5 20H6a2 2 0 0 1-2-2v-1.5"/><path d="M8 9V8h8v1M12 8v8M10.5 16h3"/>',
	),
	image: icon(
		'<rect x="3" y="4.5" width="18" height="15" rx="3"/><circle cx="8.3" cy="9.5" r="1.6"/><path d="m3.5 17 4.3-4.200a1.5 1.5 0 0 1 2.1 0l2.6 2.6 2.3-2.200a1.5 1.5 0 0 1 2 0l4 3.7"/>',
	),
	duplicate: icon(
		'<rect x="8.5" y="8.5" width="11.5" height="11.5" rx="2.5"/><path d="M15.5 5.500A2 2 0 0 0 13.5 4H6a2 2 0 0 0-2 2v7.500a2 2 0 0 0 1.5 2"/><path d="M14.2 11.700v5M11.7 14.200h5"/>',
	),
	trash: icon(
		'<path d="M4.5 6.500h15M9.5 6.500V5a1.2 1.2 0 0 1 1.2-1.200h2.600A1.2 1.2 0 0 1 14.5 5v1.500M6.3 6.500l.8 11.900A2 2 0 0 0 9.1 20.300h5.800a2 2 0 0 0 2-1.900l.8-11.900M10.2 10.200v6.300M13.8 10.200v6.3"/>',
	),
	type: icon(
		'<path d="M3.5 18 8 6.5 12.5 18M5 14.300h6"/><path d="M20.5 11.500V18M20.5 14.700a3 3 0 1 1-6 0 3 3 0 0 1 6 0z"/>',
	),
	line: icon('<path d="M5 19 19 5"/>'),
	stroke: icon(
		'<path d="M4 6.500h16" stroke-width="1.2"/><path d="M4 11.500h16" stroke-width="2.2"/><path d="M4 17.500h16" stroke-width="3.6"/>',
	),
	alignLeft: icon('<path d="M4 6.500h16M4 12h10M4 17.500h13"/>', 20),
	alignCenter: icon('<path d="M4 6.500h16M7 12h10M5.5 17.500h13"/>', 20),
	alignRight: icon('<path d="M4 6.500h16M10 12h10M7 17.500h13"/>', 20),
	bold: icon(
		'<path d="M7.5 5h5a3.5 3.5 0 0 1 0 7h-5zM7.5 12h6a3.5 3.5 0 0 1 0 7h-6z" stroke-width="2.2"/>',
		20,
	),
	solid: icon('<path d="M4 12h16" stroke-width="2"/>', 20),
	dashed: icon(
		'<path d="M4 12h3.500M10.3 12h3.500M16.6 12H20" stroke-width="2"/>',
		20,
	),
	straight: icon('<path d="M5 18 19 6"/>', 20),
	curved: icon('<path d="M4 18c8 0 8-12 16-12"/>', 20),
	arrowStart: icon('<path d="M20 12H4.500M10 6.5 4.5 12l5.5 5.5"/>', 20),
	arrowEnd: icon('<path d="M4 12h15.500M14 6.500l5.5 5.5-5.5 5.5"/>', 20),
	fit: icon(
		'<path d="M4 9V6a2 2 0 0 1 2-2h3M15 4h3a2 2 0 0 1 2 2v3M20 15v3a2 2 0 0 1-2 2h-3M9 20H6a2 2 0 0 1-2-2v-3"/><rect x="8.5" y="8.5" width="7" height="7" rx="1.2"/>',
		20,
	),
	export: icon(
		'<path d="M12 14.500V4M8.3 7.5 12 3.800l3.7 3.700M8 10.500H6.500a2 2 0 0 0-2 2V18a2 2 0 0 0 2 2h11a2 2 0 0 0 2-2v-5.500a2 2 0 0 0-2-2H16"/>',
		20,
	),
	selectAll: icon(
		'<rect x="4" y="4" width="16" height="16" rx="3" stroke-dasharray="2.5 3"/><path d="m8.5 12.3 2.4 2.4 4.6-5"/>',
		20,
	),
	edit: icon('<path d="M14.8 5.2 18.8 9.2 9 19l-5 1 1-5z"/>', 20),
	copy: icon(
		'<rect x="8.5" y="8.5" width="11.5" height="11.5" rx="2.5"/><path d="M15.5 5.500A2 2 0 0 0 13.5 4H6a2 2 0 0 0-2 2v7.500a2 2 0 0 0 1.5 2"/>',
		20,
	),
	cut: icon(
		'<circle cx="6.5" cy="17.5" r="2.5"/><circle cx="17.5" cy="17.5" r="2.5"/><path d="M8 15.5 17 4M16 15.5 7 4"/>',
		20,
	),
	paste: icon(
		'<rect x="5" y="5" width="14" height="15.5" rx="2.5"/><path d="M9 6.500V5a1.5 1.5 0 0 1 1.5-1.500h3A1.5 1.5 0 0 1 15 5v1.500z"/>',
		20,
	),
	front: icon('<path d="M12 15V4.500M8 8.300l4-4 4 4M5 19.500h14"/>', 20),
	forward: icon('<path d="M12 18V6.500M8 10.300l4-4 4 4"/>', 20),
	backward: icon('<path d="M12 6v11.500M8 13.700l4 4 4-4"/>', 20),
	back: icon('<path d="M12 9v10.500M8 15.700l4 4 4-4M5 4.500h14"/>', 20),
	trashSmall: icon(
		'<path d="M4.5 6.500h15M9.5 6.500V5a1.2 1.2 0 0 1 1.2-1.200h2.600A1.2 1.2 0 0 1 14.5 5v1.500M6.3 6.500l.8 11.900A2 2 0 0 0 9.1 20.300h5.800a2 2 0 0 0 2-1.900l.8-11.9"/>',
		20,
	),
	board: icon(
		'<rect x="3" y="4.5" width="18" height="15" rx="3"/><path d="M7 15.500c1.5-5 3.2-6.5 4.2-5.7 1.3 1-1.3 4.2.3 4.9 1.7.7 2.3-3 5.5-3.2"/>',
	),
};

const lineIcon = (body) =>
	`<svg width="34" height="34" viewBox="0 0 34 34" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`;
export const lineIcons = {
	line: lineIcon('<path d="M6 28 28 6"/>'),
	lineArrow: lineIcon('<path d="M6 28 27 7M16 6.500h11.500V18"/>'),
	connector: lineIcon('<path d="M5 26c12 0 8-17 22-17M20.5 3 27.5 9l-7 6"/>'),
};

/**
 * The tools in the drawing tray, standing up like pens in a case. `--ui-tip`
 * is the color they draw with.
 */
const TIP = 'style="fill:var(--ui-tip)"';
const barrel = (x, y, w) =>
	`<path fill="#fbfbfd" d="M${x} ${y}h${w}v${96 - y}h${-w}z"/><path fill="#000" opacity=".05" d="M${x} ${y}h${w * 0.2}v${96 - y}h${-w * 0.2}z"/><path fill="#000" opacity=".1" d="M${x + w * 0.74} ${y}h${w * 0.26}v${96 - y}h${-w * 0.26}z"/><path fill="#fff" d="M${x + w * 0.26} ${y}h${w * 0.14}v${96 - y}h${-w * 0.14}z"/>`;
const tool = (body) =>
	`<svg width="36" height="96" viewBox="0 0 36 96" aria-hidden="true">${body}</svg>`;
const band = (x, w) =>
	`<path ${TIP} d="M${x} 44h${w}v7h${-w}z"/><path fill="#000" opacity=".12" d="M${x + w * 0.74} 44h${w * 0.26}v7h${-w * 0.26}z"/>`;

export const penArt = {
	pen: tool(
		`<path ${TIP} d="M18 3.500c.8 0 1.3.5 1.6 1.300L24 20H12l4.4-15.200c.3-.8.8-1.3 1.6-1.300z"/><path fill="#c7c7cc" d="M11.5 20h13l1.5 8H10z"/><path fill="#000" opacity=".12" d="M21 20h3.500l1.5 8h-4z"/>${barrel(9, 28, 18)}${band(9, 18)}`,
	),
	marker: tool(
		`<path ${TIP} d="M13 18v-8.500a2 2 0 0 1 1.1-1.800l6.8-3.300A1.5 1.5 0 0 1 23 5.700V18z"/><path fill="#d6d6db" d="M12 18h12l3.5 11h-19z"/><path fill="#000" opacity=".12" d="M20.5 18H24l3.5 11h-5.500z"/>${barrel(7.5, 29, 21)}${band(7.5, 21)}`,
	),
	pencil: tool(
		`<path fill="#efcf9f" d="M18 4 27 31H9z"/><path fill="#000" opacity=".08" d="M18 4 27 31h-6z"/><path ${TIP} d="M18 3.500c.6 0 1 .3 1.2.9l2.3 7.100h-7l2.3-7.100c.2-.6.6-.9 1.2-.9z"/>${barrel(9, 30, 18)}<path fill="#fbfbfd" d="M9 31q3-5 6 0 3-5 6 0 3-5 6 0v2H9z"/>${band(9, 18)}`,
	),
	eraser: tool(
		`<path fill="#ff9da6" d="M10 26V13a7 7 0 0 1 7-7h2a7 7 0 0 1 7 7v13z"/><path fill="#000" opacity=".08" d="M21.5 6.500A7 7 0 0 1 26 13v13h-4.500z"/><path fill="#c7c7cc" d="M9 25h18v7H9z"/><path fill="#000" opacity=".1" d="M9 27.500h18v1.500H9z"/>${barrel(9, 32, 18)}`,
	),
	lasso: tool(
		`<path fill="#8e8e93" d="M18 4c.7 0 1.2.4 1.5 1.200L24 20H12l4.5-14.800C16.8 4.4 17.3 4 18 4z"/><path fill="#c7c7cc" d="M11.5 20h13l1.5 8H10z"/>${barrel(9, 28, 18)}<ellipse cx="18" cy="46" rx="5.5" ry="7" fill="none" stroke="#007aff" stroke-width="1.7" stroke-dasharray="2.6 2.2"/>`,
	),
};
```
