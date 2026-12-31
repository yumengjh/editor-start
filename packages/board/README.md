# @yumg/yueboard

无限画布画板，风格类似 iOS 的无边记：手写、荧光笔、便笺、形状、连线、文本和图片。可以单独使用，也可以作为一个块放进 [`@yumg/yueditor`](../folio/README.md) 文档。

- **零依赖**：界面和画布都是原生 DOM 与 Canvas，不需要 React 或 Vue。React、Vue 各有一个很薄的组件。
- **鼠标、触控板、手指和笔都能用**：双指缩放、惯性滑动、压感；用过笔之后手指只移动画布，不会误画。
- **内置中英文案和浅色、深色主题**，运行中可以切换。
- **数据是普通 JSON**，读入时逐项检查；静态图可以在浏览器、Node 或 Worker 里生成 SVG。
- **样式隔离**：类名带 `yb-` 前缀，CSS 变量带 `--yb-` 前缀。

> 还没有发布到 npm。下面的安装命令和 CDN 地址在发布后才可用；目前可以在本仓库里从 `packages/board/src` 引入，或先构建出 `dist`。演示页是 `/board`。

## 安装与引入

```bash
pnpm add @yumg/yueboard
```

```ts
import "@yumg/yueboard/style.css";
```

画板撑满容器（`height: 100%`，最小 16rem），请给容器一个高度。

| 入口 | 内容 |
| --- | --- |
| `@yumg/yueboard` | `createBoard`、`openBoard`、`boardBlock`、`boardToSvg`、`readBoard` 等全部接口和类型 |
| `@yumg/yueboard/react` | 上面全部，加 `<YueBoard />` |
| `@yumg/yueboard/vue` | 上面全部，加 `<YueBoard />` |
| `@yumg/yueboard/block` | 只有编辑器块 `boardBlock`，画板本身打开时才下载 |
| `@yumg/yueboard/page` | 编辑器插件 `pageInk()`：直接在文字上画。画的部分第一次按下画笔时才下载 |
| `@yumg/yueboard/render` | 只有 `boardToSvg`、`readBoard`、`emptyBoard`，不含编辑代码 |
| `@yumg/yueboard/reader` | `boardReader()` 和 `pageInkReader`，让只读渲染器认得画板和文字上的笔迹，不含编辑代码 |
| `@yumg/yueboard/style.css` | 样式，需要自己引入 |

### 原生 JS

```ts
import { createBoard } from "@yumg/yueboard";
import "@yumg/yueboard/style.css";

const board = createBoard("#board", {
	locale: "zh",
	storageKey: "my-board", // 自动存在这个浏览器里；自己保存时不传
	onChange: (change, board) => markDirty(change.revision),
});

const data = board.getData(); // 可以直接 JSON.stringify
board.setData(data);
board.destroy();
```

### React

```tsx
import { type Board, YueBoard } from "@yumg/yueboard/react";
import "@yumg/yueboard/style.css";

function Sketch({ saved }) {
	const ref = useRef<Board>(null);
	return (
		<YueBoard
			ref={ref}
			style={{ height: 600 }}
			data={saved}
			onChange={() => setDirty(true)}
		/>
	);
}
```

props 就是全部配置项，另有 `style`（外层元素的样式）。`data` 只是初始内容，之后替换用 `ref.current.setData()`；`storageKey` 变化时会重新挂载；其他 props 变化直接更新画板。画板在浏览器里挂载后才创建，此前 `ref.current` 是 `null`，服务端只输出空容器。

### Vue

```vue
<script setup>
import { YueBoard } from "@yumg/yueboard/vue";
import "@yumg/yueboard/style.css";

const options = { locale: "zh", storageKey: "my-board" };
const onReady = (board) => board.zoomToFit();
</script>

<template>
	<div style="height: 600px"><YueBoard :options="options" @ready="onReady" /></div>
</template>
```

配置项放在 `options` 里，换一个新对象就会更新画板；`data` 和 `storageKey` 只在挂载时读取。`@ready` 在画板创建后立即触发，给出实例；要等本地保存的内容读完，用配置项 `onReady`。

### CDN 引入

没有构建工具的页面用 `dist/yueboard.iife.js`，加载后通过 `window.YueBoard` 调用，接口与 `@yumg/yueboard` 相同。把 `VERSION` 换成已发布的版本号：

```html
<link rel="stylesheet" href="https://cdn.jsdelivr.net/npm/@yumg/yueboard@VERSION/dist/style.css" />
<script src="https://cdn.jsdelivr.net/npm/@yumg/yueboard@VERSION/dist/yueboard.iife.js"></script>
<div id="board" style="height: 600px"></div>
<script>
	YueBoard.createBoard("#board", { locale: "zh" });
</script>
```

也可以把这两个文件放到自己的服务器上。

## 放进文档编辑器

```ts
import { defineBlock } from "@yumg/yueditor"; // React 项目从 "@yumg/yueditor/react" 引入
import { boardBlock } from "@yumg/yueboard/block";
import "@yumg/yueboard/style.css";

defineBlock(boardBlock());
```

之后 `/` 菜单里会有“画板”。文档里显示的是画板内容的静态图，点一下全屏打开编辑，按“完成”或 `Esc` 回到文档。手机上第一下是选中（可以移动、复制、删除），再点一下打开。文档只读时，点开的画板也是只读的。

- **撤销**：打开一次画板，不管改了多少笔，在文档里是一步。画板打开期间有自己的撤销栈。
- **切到后台时保存**：画板打开时页面被隐藏，会先把当前内容写进文档，此时会多出一步撤销。
- **按需下载**：从 `/block` 引入时，页面先只有静态图的代码；鼠标移到画板上，或第一次点开时，才下载画板本身。
- **主题**跟随编辑器；静态图里的“自动”颜色跟随正文颜色（`currentColor`）。
- **文字参与统计**：便笺、形状和文本里的字计入编辑器从块读取的纯文本。

`boardBlock(options)` 的选项：

| 选项 | 说明 | 默认 |
| --- | --- | --- |
| `type` | 块的类型名，也是 Markdown 里 `block:` 后面的名字 | `"board"` |
| `label` | `/` 菜单里的名字：文字，或编辑器文案的键名 | 按 `locale` 取“画板”或“Board” |
| `locale` `messages` `tools` `background` `uploadImage` `saveFile` `onError` | 与画板的同名配置项相同。编辑器不会把自己的语言和上传函数传过来，需要在这里给 | 语言跟随页面的 `<html lang>` |

### 放进手机 app（Capacitor 等）

- **返回键**：画板盖住全屏，但 app 的返回键不经过它。用 `boardBlock({ onOpen, onClose })`（或 `openBoard` 的同名选项）：`onOpen(close)` 时在自己的返回栈里加一层，返回时调用 `close`；`onClose` 时去掉这一层。
- **导出**：传 `saveFile(file)`，自己打开系统的分享面板。
- **外观**：在 `.yb-dialog .yb.yb` 上覆盖 `--yb-paper`（底色）、`--yb-glass` 和 `--yb-blur`（毛玻璃，`none` 关闭）、`--yb-safe-top` `--yb-safe-right` `--yb-safe-bottom` `--yb-safe-left`（安全区，默认取 `env(safe-area-inset-*)`）。
- **保存**：切到后台时画板会马上把内容写进文档，宿主要当场保存，不要再等防抖。
- 在 Chrome 95 的 WebView 上可用；104 以下按钮按下不缩小，其他照常。

块是全局注册的，`label` 默认在注册时就定下来。页面能切换语言时，传一个键名，再由编辑器的 `translate`（或 `messages`）给出文字；状态栏显示当前块类型时也用 `blocks.board` 这个键，不提供就会显示键名：

```tsx
defineBlock(boardBlock({ label: "blocks.board" }));

<FolioEditor
	translate={(key) => (key === "blocks.board" ? t("board") : undefined)}
/>;
```

**在 Markdown 里**，画板是一个 `block:board` 代码块，内容是一行 JSON，可以无损往返：

````markdown
```block:board
{"props":{"data":{"version":1,"background":"dots","elements":[…]}}}
```
````

**导出的 HTML** 里是一个内联 SVG，不需要引入样式。

**只读渲染器**（`@yumg/yueditor/render`、`render-react`、`render-vue`、`render-server`）不需要视图，只登记怎么读、怎么画，不带编辑代码，服务端也能用：

```ts
import { installPlugin } from "@yumg/yueditor/core";
import { boardReader } from "@yumg/yueboard/reader";

installPlugin(boardReader()); // 块类型改过名字的，写在参数里
```

## 直接在文字上画

像 Apple 备忘录的画笔：点工具栏的画笔，整页从打字变成画画，笔迹盖在文字上，点对勾回到打字。除了画，也能把便笺、形状、连线、文字和图片放在文字上。它和画板块是两样东西，可以只装一个。

```ts
import { createEditor } from "@yumg/yueditor";
import { pageInk } from "@yumg/yueboard/page";
import "@yumg/yueboard/style.css";

createEditor("#editor", { plugins: [pageInk()] });
```

| 选项 | 说明 | 默认 |
| --- | --- | --- |
| `tools` | 笔盒里的 ＋ 能加什么：`"sticky"`、`"shape"`（含连线）、`"text"`、`"image"`。空数组就没有 ＋，只剩笔 | 四样都有 |
| `toolbar` | 按钮在格式工具栏的哪里：`{ before }` / `{ after }` 某个按钮，`true` 为默认位置，`false` 不放 | 荧光笔后面 |
| `keyboard` | 手机键盘上方和没有键盘时的工具栏，写法相同 | 待办后面 |
| `marks` | “手绘”按钮在格式工具栏的哪里，写法相同；`false` 不放（手机“Aa”里也没有），文档里已有的照样显示 | 荧光笔后面 |
| `shortcut` | 打开和关闭的快捷键，`false` 不要 | `"Mod-Shift-d"` |
| `messages` | 覆盖文案，和画板的同名选项一样。画笔自己的在 `page` 里 | — |
| `onError(error)` | 画的部分没有下载下来，或一笔没有存进文档 | 写到控制台 |

**操作**

| | 鼠标、触控板 | 触屏 |
| --- | --- | --- |
| 画、擦 | 按住拖动 | 单指；用过一次笔以后只有笔能画 |
| 滚动 | 滚轮 | 双指，有惯性；用过笔以后单指也行 |
| 放大、缩小 | 触控板捏合，`⌘/Ctrl` + 滚轮，`⌘/Ctrl` 加 `+` `-` `0`，或笔盒左边的按钮 | 双指捏合 |
| 加便笺、形状、连线、文字、图片 | 笔盒里的 ＋；图片还能拖进来、粘贴 | ＋ |
| 选中 | 选套索，圈住或点一下。便笺、形状、图片按住就能直接拖 | 同左 |
| 移动、改大小、旋转、连线 | 拖选中的框、白点、旋转的圆点、蓝点，和画板一样 | 同左 |
| 写字 | 选中便笺、形状或文字后直接打字，或按 `Enter`、双击 | 选中后再点一下 |
| 颜色、粗细、字、层次、复制、删除 | 框旁边的小条；`Delete`、`⌘/Ctrl+D`、`C` `X` `V`、`⌘/Ctrl` + `[` `]`，方向键移动 | 小条 |
| 撤销、重做 | 笔盒左边的按钮，`⌘/Ctrl+Z`、`⇧` 或 `Y` | 笔盒上方的按钮 |
| 离开 | 对勾、`Esc`、再按一次画笔 | 对勾、返回键（见下） |

- 加进来的东西放在看得见的那部分中间，自动换成套索并选中它，可以马上挪。比画板上的小一点（0.85 倍），形状默认没有填色，下面的字看得见。
- 便笺、形状里的字算文档的文字，能查找。
- 笔、颜色和粗细和画板的笔盒一样，再点一次选中的笔换粗细。选过的笔和颜色，在页面关掉之前都记得。
- 笔迹和别的东西都跟着所在的那一段走：上面加了字，它一起往下移。
- 一笔是文档里的一步撤销。画的时候只能撤销这次画的，不会撤掉进来之前打的字。
- 橡皮只擦笔迹，擦整笔，碰到的先变淡，抬手才删。
- **不在画的时候点不到它们**，点的是下面的字。要移动、删除它，先点画笔，再用套索。
- 不用装别的插件。没装它的编辑器打开有笔迹的文档，显示一行“未知块”，内容不会丢。
- 文档只读时照常显示，不能画。
- 荧光笔和下面的字、便笺相乘，字还看得清；深色主题下不相乘，否则看不见。“自动”颜色跟随正文，深色主题下变白。
- **AI 画的一幅画是一样东西**：用套索点一笔，选中的是整幅，一起移动、换大小、复制。有填色的，在里面点也选得中。橡皮还是一笔一笔擦。
- **画的是文档的内容**：和文字一起保存、[同步](../folio/README.md#同步到服务端)、进版本历史、导出，不用另外设置。
- **换了宽度，跟着字走**：每样东西记着自己标的是哪几个字。电脑上画的圈、下划线，到手机上还对着那几个字；那几个字断成两行，笔迹也断成两段；便笺、小画还在那几个字旁边，正文窄了会缩小，最小 0.7 倍；箭头两头各跟各的字。前面加了字也一样。只是看，不会改动文档。编辑器、预览、只读渲染器都这样；没有脚本的 HTML 里按比例缩小，可能偏。画在页边空白处的，窄屏上可能被切掉。
- **放大**是为了画细的地方：1 到 4 倍，文字一起变大、不重新换行，工具栏不变。以手指或指针所在的位置为中心，放大后能往四边移动。手机上放大后，撤销旁边出现倍数（如“200%”），点一下回到 100%；松手时不到 110% 也自己回去。点对勾离开时缩回原样，停在刚才看的地方。笔的粗细跟着文字一起放大，画出来多粗不受倍数影响；橡皮不变大，放大后擦得更准。

**手绘的圈和线**：选中文字，点工具栏的“手绘”（两个字母下面一道波浪线），用法和旁边的字色、背景色一样：点图标直接画上次选的那种，**一开始是蓝色波浪线**；点小箭头打开色板，波浪线、下划线、圈、涂亮各一行，每行六种颜色，每一格就是画出来的样子，字上已有的那种有框。选中文字时的浮动工具栏里也有同一个按钮。选了哪种，图标就变成哪种，页面重新打开后回到蓝色波浪线。手机上在“Aa”里，是一排常用的。它是文字的样式，像加粗，随便怎么换行、有没有脚本都对着字；再选“去掉手绘”就没了。Markdown 里是 `<span style="--hand: circle red">…</span>`。

**让 AI 画**：装了 [`@yumg/yueagent`](../agent/README.md) 就能说“在标记 1 旁边画个太阳”“在‘买牛奶’旁边贴张便笺”“把日期都圈出来”“便笺改成蓝色，挪到最后一段旁边”。便宜的、看不懂图的模型也行：它只说靠着哪几个字、在哪一边或哪个角（“在表格右上角画朵花”），位置由程序找。每样单独一处，可以单独接受或拒绝。

画花草、动物、人物、食物、风景，是分层上色、带光影和细节的小插画，不是简笔画：插件自带一篇教它怎么画的技能 `fine-drawing`，太简陋的会被退回重画。想要简单的，直接说“画个简单的”。**位置还不够稳**：指明靠着哪几个字、哪一格、页面的哪一边，多半放得对；说得含糊，或那里没有空地方时可能要再说一次，或自己拖一下，见[已知的缺陷](../../docs/design/2026-12-30-ai-drawing.md#现状和已知的缺陷)。技能可以在助手的设置里看、改、关掉。

**图片**和文档里的图片存在同一个地方，不用另外设置：编辑器有 `uploadImage` 就交给它，没有就压缩后放进文档；装了[图床插件](../images/README.md)也会一起传上去。传得慢（超过 0.3 秒）时先显示一张很小的缩略图，不用等，可以接着画、离开，传完自动换成地址，撤销和重做里的也一起换。传不上去就放进文档里，并提示一声，图不会丢。发布前仍然看 `editor.isUploading()`。

**手机 app 的返回键**：用编辑器的选项 `cover: { onOpen(close), onClose() }`，见编辑器的[盖住正文](../folio/README.md#盖住正文)。

**在 Markdown 里**是一行 `block:ink` 的 JSON，挨在一起的笔迹是一块：

````markdown
```block:ink
{"props":{"width":736,"elements":[{"id":"…","size":24,"x":40,"y":12,"w":180,"h":20,"points":"…"},{"id":"…","type":"sticky","x":60,"y":40,"w":160,"h":160,"text":"记得","fontSize":17,"fill":"#ffe27a"}]}}
```
````

`at`（可以没有）是它标的那几个字和当时的宽度，由编辑器写；线可以两头各有一个。`about` 是小画画的是什么。`width` 是画的时候正文的宽度，坐标是字号 16 时的像素，从那一行的左边算起。没有 `type` 的是笔迹，`tool`（`marker`、`pencil`）、`color` 是默认值（钢笔、自动）时不写；`fill` 是笔迹围着的地方填的颜色，`color` 为 `none` 时只有填色；`group` 相同的几笔是一幅画；其他的和[画板的数据](#数据格式)写法相同，从下到上排。导出的 HTML 是内联 SVG，不用引入样式。笔迹不进字数、大纲和查找，便笺、形状和文本里的字会。

**只读渲染器**：`installPlugin(pageInkReader)`，从 `@yumg/yueboard/reader` 导入。Rust 渲染器 `yueditor-render` 已经带着。

为什么不是把画板改成能盖住全页，见[设计](../../docs/design/2026-12-30-page-ink.md)。

## 全屏打开

`openBoard(options)` 在整个页面上打开画板，不需要容器。它接受全部配置项，另有：

| 选项 | 说明 |
| --- | --- |
| `from` | 从这个元素的位置展开，例如缩略图 |
| `onDone(board)` | 按“完成”、`Esc` 或手机返回手势时调用，随后关闭 |
| `onOpen(close)` | 打开后调用。`close()` 和按“完成”一样，用来接 app 自己的返回键 |
| `onClose()` | 关闭后调用，不论怎样关闭 |

```ts
import { openBoard } from "@yumg/yueboard";

openBoard({
	data: saved,
	from: thumbnail,
	onDone: (board) => {
		if (board.revision > 0) save(board.getData()); // 0 表示没有改过
	},
});
```

它是一个模态 `<dialog>`，盖在页面最上层，期间页面不滚动。返回的实例调用 `destroy()` 会立即关闭，不触发 `onDone`。

## 配置项

| 配置 | 说明 | 默认 |
| --- | --- | --- |
| `data` | 初始内容，`getData()` 返回的格式 | 空画板 |
| `locale` | `"zh"` 或 `"en"` | 页面的 `<html lang>`，没有时用浏览器语言；中文以外都用英文 |
| `messages` | 覆盖任意文案（部分对象即可） | — |
| `theme` | `"light"` `"dark"` `"auto"`（跟随系统） | `"auto"` |
| `readOnly` | 只能移动、缩放和导出 | `false` |
| `tools` | 底部工具条提供哪些工具、按什么顺序：`draw` `sticky` `shape` `text` `image` | 全部 |
| `background` | 画板没有自己选过背景时用哪种：`dots` `grid` `lines` `none` | `"dots"` |
| `storageKey` | 自动存到浏览器的 IndexedDB，见“保存” | — |
| `uploadImage(file)` | 存放图片，返回地址，见“图片” | 压缩后存进画板 |
| `saveFile(file)` | 接管导出的图片，例如交给系统分享；app 的网页视图里没有下载，需要它 | 浏览器下载 |
| `onChange(change, board)` | 每次改完后调用。`change` 是 `{ revision, origin }`，`origin` 为 `edit` `undo` `redo` `set` | — |
| `onDone(board)` | 传了就在右上角显示“完成”按钮，点击时调用 | — |
| `onReady(board)` | 可以使用了；有 `storageKey` 时在读完保存的内容之后 | — |
| `onError(error)` | 图片添加、保存或导出失败，界面上已经提示过用户 | — |
| `className` | 根元素的类名 | — |

除 `data` 和 `storageKey` 外，都可以用 `board.update({ … })` 在运行中修改。

## 实例方法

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
| `toSvg(options?)` / `toPng(options?)` | 导出，见“导出” |
| `update(options)` | 修改配置 |
| `focus()` / `destroy()` | 聚焦 / 卸载 |
| `root` / `revision` | 根元素 / 改动计数，刚载入为 0 |

## 操作

### 界面

- **底部工具条**：绘图、便笺、形状（12 种形状，加直线、箭头、曲线箭头）、文本、图片。选了便笺颜色或形状后，元素直接出现在画面中间。
- **绘图**：工具条换成笔盒，有钢笔、荧光笔、铅笔、橡皮擦、套索。再点一次选中的笔可以换粗细；旁边是常用颜色，彩色圆点里有全部颜色和自定颜色。点右侧的对勾结束绘图。
- **选中元素**：上方出现样式条，可改颜色、描边、线条、文字，复制、删除；“更多”里有拷贝、剪切和前后层次。
- **右上角“更多”**：显示全部内容、全选、背景、导出 PNG / SVG、清空画板（可以撤销）。
- **左下角**：缩放比例。画板宽度不超过 720px 时不显示，用双指缩放。

### 手势

| 操作 | 鼠标、触控板 | 触屏 |
| --- | --- | --- |
| 移动画布 | 滚轮或双指滑动；按住空格或中键拖动 | 在空白处单指拖动，或双指拖动 |
| 缩放 | `Ctrl/⌘` + 滚轮，触控板捏合 | 双指捏合 |
| 选择 | 点击；在空白处拖出选框；`⇧` + 点击加选、减选 | 点按；多选用套索 |
| 移动元素 | 拖动，`⇧` 锁定方向，按住 `Alt/⌥` 不吸附 | 拖动 |
| 改大小 | 拖控制点，`⇧` 保持形状和便笺的比例 | 拖控制点 |
| 旋转 | 拖右下角外的圆形手柄，每 45° 吸附；`⇧` 按 15° 一格 | 同左 |
| 写字 | 双击便笺、形状或文本；选中后直接打字；双击空白处新建文本 | 选中后再点一次 |
| 连线 | 选中元素后，从四周的蓝点拖出，落在另一个元素上就连住 | 同左 |
| 菜单 | 右键 | 长按 |
| 添加图片 | 拖入、粘贴，或用图片工具 | 图片工具 |

- 移动时会和附近元素的边、中线对齐，并显示参考线。
- 连线的端点跟着元素走。删掉元素后，线留在原来的位置。
- 图片、笔迹和多选始终等比缩放。文本拖四角改字号，拖左右两边改换行宽度。
- 便笺大小不变，字多了自动缩小。
- **用笔**：粗细随压感变化。用过一次笔后，绘图时手指只移动画布；笔尖按着时忽略手掌。鼠标和手指没有压感，画得快时线条变细。
- 套索圈住大部分的元素会被选中，之后可以直接拖动。

### 快捷键

只在画板获得焦点时有效（点一下画板即可）。编辑文字时，除结束编辑外都不生效。

| 快捷键 | 作用 |
| --- | --- |
| `V` | 选择 |
| `P` / `M` / `B` | 钢笔 / 荧光笔 / 铅笔 |
| `E` / `L` | 橡皮擦 / 套索 |
| `T` / `N` | 新建文本 / 便笺 |
| `空格` + 拖动 | 移动画布 |
| `Ctrl/⌘ + Z` | 撤销 |
| `Ctrl/⌘ + ⇧ + Z`、`Ctrl/⌘ + Y` | 重做 |
| `Ctrl/⌘ + A` | 全选 |
| `Ctrl/⌘ + C` / `X` / `V` | 拷贝 / 剪切 / 粘贴（也能粘贴外面的图片和文字） |
| `Ctrl/⌘ + D` | 复制一份 |
| `Delete` / `Backspace` | 删除 |
| 方向键 | 移动 1 个单位，加 `⇧` 移动 10 个 |
| `Ctrl/⌘ + ]` / `[` | 前移 / 后移一层，加 `⇧` 移到最前 / 最后 |
| `Ctrl/⌘ + +` / `-` | 放大 / 缩小 |
| `Ctrl/⌘ + 0` | 实际大小 |
| `Shift + 1` | 显示全部 |
| `Enter` 或直接打字 | 编辑选中的便笺、形状、文本 |
| `Esc`、`Ctrl/⌘ + Enter` | 结束文字编辑 |
| `Esc` | 依次：关闭面板、取消选择、结束绘图；全屏时最后关闭画板 |

选中单个便笺、形状或文本时，字母键用来输入文字，不切换工具。

## 图片

默认把图片存进画板（data URL）：长边超过 1800 像素或文件超过 200 KB 时先缩小并转成 WebP，GIF 和 SVG 保持原样，压缩后反而更大的也保持原样。

给了 `uploadImage` 时，原文件交给它，不压缩，画板里只存返回的地址：

```ts
createBoard("#board", {
	uploadImage: async (file) => (await myUpload(file)).url,
});
```

地址只接受 `http(s):`、`blob:`、相对地址和图片类型的 `data:`。`blob:` 地址在刷新后就失效，不要用来保存。图片在上传完成后才出现在画板上，失败时提示用户并调用 `onError`。

## 保存

- **自己保存**：在 `onChange` 里标记，合适的时候用 `getData()` 读取。拖动和书写过程中不触发，做完才触发一次。
- **`storageKey`**：存在 IndexedDB 的 `yueboard` 数据库里，改动后约 0.4 秒写入，页面隐藏或 `destroy()` 时立即写入。已有保存的内容时，它优先于 `data`。`setData()` 的内容同样会保存。同一个键在多个标签页里打开时，以最后写入的为准。

## 导出

```ts
const svg = board.toSvg({ padding: 24, background: "#fff" });
const png = await board.toPng({ scale: 2, background: null }); // null 为透明
```

| 选项 | 适用 | 说明 | 默认 |
| --- | --- | --- | --- |
| `padding` | 两者 | 内容四周的留白 | `24` |
| `background` | 两者 | 底色 | SVG 透明；PNG 为当前主题的纸色 |
| `scale` | PNG | 每个单位多少像素。很大的画板会自动降低，长边不超过 8000 像素，总数不超过 1600 万 | `2` |
| `ink` | SVG | “自动”颜色显示成什么，可以是 `currentColor` 或 CSS 变量 | 当前主题的黑或白 |
| `className` / `title` | SVG | `<svg>` 的类名 / 无障碍名称 | — |

导出按内容裁剪，不含背景图案。

不打开画板也能出图，浏览器、Node、Worker 都可以：

```ts
import { boardToSvg, readBoard } from "@yumg/yueboard/render";

const svg = boardToSvg(readBoard(JSON.parse(saved)), { ink: "currentColor" });
```

`boardToSvg` 不检查数据。来自外部的数据先经过 `readBoard`：它只保留认识的字段，限制数值范围，颜色只收十六进制和关键字，图片地址按上面的规则过滤，读不懂的元素直接丢掉，不会抛错。`createBoard`、`setData`、`insert` 和编辑器块内部已经做了这一步。

## 数据格式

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

## 主题变量

在 `.yb` 上覆盖变量即可。深色的值写在 `.yb[data-theme="dark"]` 和（跟随系统时）`.yb[data-theme="auto"]` 上，要单独覆盖。

| 变量 | 用途 |
| --- | --- |
| `--yb-paper` / `--yb-mark` | 画布底色 / 背景图案 |
| `--yb-accent` / `--yb-danger` | 强调色 / 删除等危险操作 |
| `--yb-ink` / `--yb-soft` | 界面文字 / 次要文字 |
| `--yb-glass` / `--yb-rim` / `--yb-edge` / `--yb-shadow` | 毛玻璃面板的底色、内侧高光、外边线、阴影 |
| `--yb-fill` / `--yb-press` / `--yb-raised` / `--yb-line` | 控件底色、按下、分段控件选中项、分隔线 |
| `--yb-spring` / `--yb-font` | 弹性动画曲线 / 界面字体 |

这些变量只管界面。画布上的内容、选择框，以及“自动”颜色和 PNG 的纸色不受影响。系统开启“减少动态效果”时，动画会关闭。

## 已知限制

- 橡皮擦擦掉整条笔迹，不能只擦一段；它不擦除形状、便笺和图片。
- 没有编组、锁定，连线没有折线。
- 没有多人实时协作。放在文档里时，画板内容是一个整体，两边同时改同一块画板不会合并。
- 图片所在网站不允许跨域读取时，画板上能显示，但导出 PNG 时是灰色占位。SVG 里保留图片地址，外部图片需要联网才能显示。
- 在 Node 里没有字体可以测量，文字宽度是估算的，换行可能和浏览器里不完全一样。
- 不提供 `uploadImage` 时，图片存在画板里，放进文档会让 Markdown 和版本历史变大。
- 触屏、压感笔、Safari 与 Firefox 需要真机确认。

## 构建

```bash
cd packages/board && pnpm build
```

产出 `dist/`：五个 ESM 入口、`yueboard.iife.js`、`style.css` 和类型声明。
