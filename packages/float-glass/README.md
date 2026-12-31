# @yumg/float-glass 浮岛

从笔记应用[鱼忘](https://github.com/yumengjh/yuwang)抽出来的一套界面：内容铺满，控件是浮在上面的毛玻璃小岛；细线条图标；面板从按钮里长出来，再缩回去。有浅色和深色，手机和桌面都能用。

可以给 [`@yumg/yueditor`](../folio/README.md) 换外观，也可以单独拿来做应用界面。设计上的规定（为什么、数值、禁止事项）见 [float-glass-ui.md](../../docs/design/float-glass-ui.md)。

| 文件 | 内容 | 大致用途 |
| --- | --- | --- |
| `style.css` | `tokens`、`ui`、`editor` 三个合在一起 | 一般只用它 |
| `tokens.css` | 变量 `--ui-*` | 只想用同一套颜色和动画 |
| `ui.css` | 控件，类名都以 `ui-` 开头 | 不用 React 的页面 |
| `editor.css` | 编辑器和画板的外观，要先有 `tokens.css` | 只给编辑器换外观 |
| `reader.css` | 只读文档的外观（`.folio-view` 和预览），要先有 `tokens.css`；`editor.css` 里已经包括，直接引 `src` 里的也一样 | 只有文档、没有编辑器的页面，例如 [Rust 渲染的网页](../render-rs/README.md) |
| `@yumg/float-glass` | `floatGlass`（编辑器的 `skin`）、`icons`、`iconSvg()` | |
| `@yumg/float-glass/react` | React 组件，需要 React 18.2 以上 | |

没有别的依赖，样式不会自动导入。

## 给编辑器换外观

```ts
import { createEditor } from "@yumg/yueditor";
import { floatGlass } from "@yumg/float-glass";
import "@yumg/yueditor/style.css";
import "@yumg/float-glass/style.css";

createEditor(el, { skin: floatGlass });
```

- 样式只作用于 `skin` 选了它的编辑器，同一页上别的编辑器不受影响。运行中可以切换。
- 顶栏和工具栏的按钮顺序由外观决定，自己传了 `header`、`toolbar` 就以自己的为准。顶栏里每个 `"spacer"` 开始一座新的岛。要在默认的后面加按钮：`header: [...floatGlass.defaults.header, 我的按钮]`。 编辑器不宽于 980px、右边那座岛放不下时，里面的按钮可以滑；插件放在右上角的按钮（`corner`）留在最右边。
- 文字从小岛后面滚过。页面自己也有浮在编辑器上面的按钮时，在编辑器外层写 `--ui-room-top`、`--ui-room-bottom`，说明上下被盖住多高，正文和光标会让开。
- 画板块（`@yumg/yueboard`）全屏打开时用同一套颜色和毛玻璃设置。

## 用在页面上

```html
<html data-skin="float-glass" data-theme="auto">
```

| 属性 | 值 |
| --- | --- |
| `data-skin="float-glass"` | 打开这套外观，写在 `<html>` 或任何一个元素上 |
| `data-theme` | `light`、`dark`，其他值或不写都是跟随系统 |
| `data-glass="off"` | 不用毛玻璃，换成实色。系统打开“降低透明度”时自动这样 |

改颜色时，选择器要和包里的一样，这样页面里的编辑器才会一起变：

```css
[data-skin="float-glass"] {
	--ui-accent: #7c3aed;
}
```

字体、动画曲线和安全区（`--ui-font` `--ui-emoji` `--ui-strong` `--ui-spring` `--ui-safe-top` …）只写在最外面的元素上，在那里改即可。全部变量和说明见 `src/tokens.css`。

### 安全区

页面写了 `viewport-fit=cover` 时，iPhone 上的 Chrome 会把整个屏幕的刘海和底部横条报告给网页，虽然它自己的地址栏和工具栏已经隔在中间，结果顶部和底部的岛都离边太远。网页（不是 app）在启动时调用一次：

```ts
import { fitSafeArea } from "@yumg/float-glass";

fitSafeArea(); // 返回一个函数，调用后停止
```

页面没有伸到屏幕顶边、却报告了顶部安全区时，它把 `--safe-area-inset-top` 和 `--safe-area-inset-bottom` 设为 `0px`，窗口变化时重新判断。外观、编辑器和画板都先看这几个变量，没有才用 `env()`。Safari、全屏打开和加到主屏幕的网页不受影响。

### 工具栏放在上面

`floatGlass` 的格式工具默认是底部居中的一座岛。编辑器的 `toolbarPlacement: "top"` 把它放到顶部：有顶栏时是第二行；没有顶栏时在第一行，和页面自己的按钮并排、上下居中（按钮是 50px 的 `.ui-round`、离顶 12px，工具高 44px，所以离顶 15px；试过也离顶 12px，看起来高出一截），用 `--ui-tools-left`、`--ui-tools-right`（默认 `12px`）给它们留出位置，用 `--ui-room-top` 说明正文要让开多少。插件放在角上的按钮（`in: { corner: true }` 是右上角，`corner: "start"` 是左上角，从 `--ui-tools-left` 算起）在没有顶栏时是单独的一座小岛，高 50px、里面的按钮 44px，和 `.ui-round` 一样大，手机上也在，也从 `--ui-tools-right` 算起，图标和工具一样大（23px），工具在两边的岛之间，放不下就横着滑；没有工具栏时（手机、预览、在显示设置里关掉）正文从这一排下面开始，也可以用 `--ui-room-top` 自己定；停靠在右边的面板从 `--ui-room-top` 以下开始放内容；页面自己的按钮跟着让开时（编辑器的 `onSide`），用 `--ui-side-top` 把它的顶行放到同一条线上。工具在底部时，审阅的操作条在它上面。

### 手机键盘工具栏的动画

光标从一种内容移到另一种（正文、列表、表格、代码块……）时，工具栏换一整排按钮。旧的一排横着滑出去，新的一排紧跟着滑进来，像同一条长工具栏在滚动：越具体的内容越靠右，回到正文就往回滑。时长 380ms，用 `--ui-push`；中途又换回来时从当前位置返回。写在 `.fo-dock-items` 的 `transition` 上，自己的样式里改成 `transition: none` 就直接换掉。

### React

```tsx
import { Confirm, from, IconButton, Menu, OverlayHost, Screen, ToastHost, toast, UiProvider, useOverlays } from "@yumg/float-glass/react";

function Notes() {
	const { show } = useOverlays();
	const more = (button: HTMLButtonElement) =>
		show(
			<Menu
				anchor={from(button)}
				label="更多"
				groups={[
					[{ label: "分享", icon: "share", run: share }],
					[{ label: "删除", icon: "trash", danger: true, run: () => (remove(), toast("已删除", { label: "撤销", run: restore })) }],
				]}
			/>,
		);
	return (
		<Screen title="笔记" actions={<IconButton icon="more" label="更多" onClick={more} />}>
			…
		</Screen>
	);
}

<UiProvider labels={{ back: "返回", cancel: "取消", close: "关闭" }}>
	<Notes />
	<OverlayHost />
	<ToastHost />
</UiProvider>;
```

| 组件 | 用来做什么 |
| --- | --- |
| `UiProvider` | 包在应用外面。`labels` 是组件自己会说的三个词，默认英文；`edgeSwipeBack` 表示从左边缘滑动会返回，列表行会让开那一条 |
| `Screen` `Islands` `BottomBar` | 页面和浮在上面的岛：左上返回、右上操作、底部一排。`Screen` 加 `bare` 就不画大标题，只留给读屏软件 |
| `IconButton` `TextButton` `Icon` | 圆形图标按钮、带文字的按钮、图标 |
| `Menu` `Popover` `Confirm` | 交给 `show()` 打开。位置由 `from(按钮)` 或 `at(x, y)` 决定；确认框用 `show(<Confirm … />, { modal: true })`。菜单里能打勾的项写 `checked`，没打勾时写 `false`，读屏软件才知道它是开关。`tiles` 是最上面一排四个的图标格子，放最常用的，字不超过四个；`onBack` 给原位换上来的下一级加一行返回 |
| `Sheet` | 在窗口中间显示一段要读的内容，例如快捷键列表：会滚动，按 `Esc`、点旁边或点叉关闭，焦点回到原处。用 `show(<Sheet title="…">…</Sheet>, { modal: true })`；按键用 `<kbd className="ui-key">` |
| `Segments` | 几个里面选一个 |
| `SwipeRow` | 列表行：左滑出操作，右滑直接执行一个，长按或右键出菜单。宽屏上内容开在列表旁边时，给打开的那一行加 `current` |
| `toast()` | 顶部的提示条，可以带一个“撤销”。返回 `{ open, close() }`：还在不在、提前收走；要改内容就再调用一次，重新计时 |

弹层默认由 `UiProvider` 保管。想让返回键先关掉弹层的应用，自己传 `overlays={{ overlay, show, close }}`，把它们接到浏览器的历史记录上，鱼忘的 `src/App.tsx` 和 `src/app/router.ts` 就是这样做的。`show` 和 `close` 要一直是同一个函数。

组件只管自己的外观和手势，页面之间怎么切换、数据放哪里由应用决定。

用鼠标时（`pointer: fine`）菜单的每一项矮一些、字小一号，`.ui-scroll` 显示细滚动条，因为鼠标可能没有别的办法滚动；触屏上仍是大按钮、不显示滚动条。鼠标移到列表行上会有底色。

### 不用 React

`ui.css` 的类名可以直接写在 HTML 上，图标用 `iconSvg("share")` 取得完整的 SVG。

```html
<div class="ui-layer">
	<div class="ui-glass ui-top-right"><button class="ui-btn" aria-label="更多">…</button></div>
</div>
```

`.ui-card` 里的列表行（`button.ui-row`）写上 `aria-current="true"`，就是 `SwipeRow` 的 `current`：表示它的内容正开在旁边。

## 图标

24 × 24，线宽 1.7，圆头，用 `currentColor` 描边。`icons` 里是 SVG 内部的内容，可以直接给别的编辑器外观用：

`back` `next` `more` `plus` `check` `edit` `write` `read` `history` `settings` `stack` `move` `close` `search` `selectAll` `pin` `unpin` `restore` `share` `file` `grid` `list` `calendar` `spark` `select` `image` `scribble` `clip` `up` `down` `trash` `sync` `copy` `outline` `sidebar` `focus` `keyboard` `import`

“更多”没有外圈，因为它总是放在圆形按钮里；`write` 是写一篇新的，`edit` 是改这一项，两者不要混用；`history` 是看以前的版本，`restore` 是把东西找回来；`read` 是只读。

## 兼容

- iOS 17、Android WebView 95 以上，以及当前的桌面浏览器。旧的 WebView 里没有的特性会退化，不会让整条样式失效。
- 弹簧用 `cubic-bezier()`，不用 `linear()`：后者在 iOS 上掉到 60 帧。
- 系统打开“减弱动态效果”时没有动画。

## 构建

```bash
pnpm build
```

生成 `dist/`：两个 ESM 入口、样式和类型声明。还没有发布到 npm，鱼忘用的是本地打的包。
