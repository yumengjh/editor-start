# @yumg/yueditor

基于块的 Markdown 编辑器，支持所见即所得、双栏对照、源码、预览四种模式，10 万块的文档也能流畅编辑。带版本历史与对比、跨块选区、虚拟滚动，较重的部分第一次用到时才下载。

- **任何页面都能用**：原生页面用 `createEditor(element, options)`，React 用 `<FolioEditor />`，Vue 等其他框架用 `createEditor()` 包一层。宿主不必是 React 项目，但完整编辑器内部用 React 渲染，页面上会运行一份 React，见“关于 React 运行时”。
- **按场景开关功能**：顶栏、工具栏按钮、左侧拖动手柄、选中文字浮动工具栏、斜杠菜单、Markdown 快捷输入、状态栏、版本历史都能单独开关，`layout: "compact"` 给出评论框样式。
- **按需加载**：ESM 版将版本历史、虚拟滚动、源码视图、查找面板拆成单独的文件，关掉的不下载，开着的第一次用到才下载；网络慢时显示加载提示，下载失败可以重试。
- **样式全部隔离**：类名带 `fo-` 前缀，CSS 变量带 `--fo-` 前缀，只作用于编辑器根元素和它的浮层，不依赖、也不影响宿主样式。
- **同一页面可以放多个编辑器**：状态、菜单、快捷键、文案都按实例隔离。
- **内置中英文案和浅色、深色主题**，可以运行中切换，文案可以逐条覆盖或接入你自己的 i18n。
- **整套外观可以换**：图标、菜单、工具栏和动画由 `skin` 选项替换，现成的有[浮岛](../float-glass/README.md)。
- **可以写插件**：给已有的块加字段和外观、加新的块、按钮、面板、快捷键，写成一个对象交给 `plugins`，见[插件](#插件)。
- **核心不依赖框架**：`@yumg/yueditor/core` 只有文档模型、Markdown 转换、状态和撤销栈，可以在 Node 或 Worker 里使用。

包里另有一套**模块化入口**（`@yumg/yueditor/modular`），是不依赖 React 的最小 contentEditable 编辑器，见文末“模块化入口”。

| 需要 | 用 |
| --- | --- |
| 文档、公告、知识库等完整编辑 | 完整编辑器，默认配置 |
| 评论框、回复框、短表单 | 完整编辑器，`layout: "compact"` 并关掉不需要的界面（见“按场景开关功能”） |
| 不经过构建工具的页面 | [CDN 引入](#cdn-引入)提供完整编辑器、只读渲染器和模块化底座；也可自托管 ESM 单文件版 `folio.standalone.js` |
| 页面里完全不能有 React、只要加粗列表等基础格式 | 模块化入口 |

## 安装与引入

```bash
pnpm add @yumg/yueditor react react-dom   # 原生和 Vue 页面也需要 react、react-dom 作为运行时
```

```ts
import "@yumg/yueditor/style.css";
```

`layout: "page"`（默认）时编辑器撑满父元素高度（`height: 100%`，最小 18rem），请给容器一个高度；`layout: "compact"` 时高度随内容变化。

### 原生 JS

```ts
import { createEditor } from "@yumg/yueditor";
import "@yumg/yueditor/style.css";

const editor = createEditor("#editor", {
	defaultValue: "# 你好\n\n开始写作…",
	locale: "zh",
	// change = { revision, origin, blockIds? }，不带全文；需要时再用 editor.getMarkdown() 读取
	onChange: (change) => markDirty(change.revision),
	onSave: (editor) => save(editor.getMarkdown()),
});

editor.getMarkdown();
editor.setMode("split");
editor.update({ theme: "dark", blockHandles: false }); // 运行中修改任意配置，只传要改的项
editor.destroy();
```

不经过构建工具时，可以直接引入内置 React 的单文件版本（它不分包，所有功能都在这一个文件里）：

```html
<link rel="stylesheet" href="/folio/style.css" />
<div id="editor" style="height: 600px"></div>
<script type="module">
	import { createEditor } from "/folio/folio.standalone.js";
	createEditor("#editor", { locale: "zh" });
</script>
```

### CDN 引入

普通 `<script src>` 加载后，通过 `window.Folio` 调用接口。样式用 `<link rel="stylesheet">` 单独引入。下方 URL 中的 `VERSION` 请换成包含这些产物的已发布版本号，生产环境建议锁定具体版本。jsDelivr 和 unpkg 的包根 URL 默认返回 `dist/folio.full.iife.js`。

| JavaScript 文件 | 样式 | JS 体积（gzip） | 适用场景 |
| --- | --- | --- | --- |
| `folio.full.iife.js` 或 `folio.full.umd.js` | `style.css` | 各约 380 KB | 需要完整 Markdown 编辑功能的原生页面，内置 React 和 CodeMirror |
| `folio.render.iife.js` | `render.css` | 约 40 KB | 只显示文档，含代码高亮、长文档分段渲染和看大图，无框架依赖 |
| `folio.iife.js` 或 `folio.umd.js` | 可选 `modular.css` | 约 2.5 / 2.6 KB | 只需要原生输入区或自接扩展，含模块化 DOM 底座 |

CDN 版首次就下载所选入口的全部 JavaScript，打开源码模式等功能时无须请求分包。只显示文档时用只读渲染器，省去编辑运行时的下载。

**推荐用 ESM。** 有构建工具（Vite、webpack 等）的项目，请用上面的 `import` 方式，而不是 CDN 版：

- **按需下载**：ESM 版的版本历史、源码视图、CodeMirror 等第一次用到才下载，首次下载约 195 KB（gzip，不含 React）。CDN 完整版不能分包，约 380 KB 一次下完。
- **共用 React**：ESM 版用宿主的 React，CDN 完整版自带一份。React 项目里用 CDN 版，页面上会有两份 React。
- **类型和摇树**：ESM 版有类型声明，打包工具可以去掉没用到的导出。

CDN 版适合没有构建步骤的页面：静态页、后台模板、原型和演示。

**国内网络**：有的网络连不上 `cdn.jsdelivr.net`，可以把地址换成 jsDelivr 的镜像 `fastly.jsdelivr.net`，或者用 `unpkg.com`，路径不变。对可用性要求高的页面，建议把 `dist` 里用到的文件放到自己的服务器或 CDN 上。

**完整编辑器**

```html
<link rel="stylesheet" href="https://cdn.jsdelivr.net/npm/@yumg/yueditor@VERSION/dist/style.css" />
<script src="https://cdn.jsdelivr.net/npm/@yumg/yueditor@VERSION/dist/folio.full.iife.js"></script>
<!-- unpkg 也可以，替换上面的样式和脚本：
<link rel="stylesheet" href="https://unpkg.com/@yumg/yueditor@VERSION/dist/style.css" />
<script src="https://unpkg.com/@yumg/yueditor@VERSION/dist/folio.full.iife.js"></script>
-->
<div id="editor" style="height: 600px"></div>
<script>
	Folio.createEditor("#editor", { defaultValue: "# 你好", locale: "zh" });
</script>
```

用 AMD 加载器时可以换成 `folio.full.umd.js`。同一份 UMD 代码以 `.cjs` 保存时可在 Node 中加载出 CommonJS 接口，挂载编辑器仍需要浏览器 DOM。发布包声明了 `type: "module"`，因此直接 `require` 包内的 `folio.full.umd.js` 无法取得这些 CommonJS 导出。

**只读渲染器**

```html
<link rel="stylesheet" href="https://cdn.jsdelivr.net/npm/@yumg/yueditor@VERSION/dist/render.css" />
<script src="https://cdn.jsdelivr.net/npm/@yumg/yueditor@VERSION/dist/folio.render.iife.js"></script>
<!-- unpkg 也可以，替换上面的样式和脚本：
<link rel="stylesheet" href="https://unpkg.com/@yumg/yueditor@VERSION/dist/render.css" />
<script src="https://unpkg.com/@yumg/yueditor@VERSION/dist/folio.render.iife.js"></script>
-->
<div id="article"></div>
<script>
	Folio.renderDocument(document.getElementById("article"), {
		markdown: "# 你好\n\n这是只读文档。",
		scroller: "window",
	});
</script>
```

**模块化入口**

```html
<link rel="stylesheet" href="https://cdn.jsdelivr.net/npm/@yumg/yueditor@VERSION/dist/modular.css" />
<script src="https://cdn.jsdelivr.net/npm/@yumg/yueditor@VERSION/dist/folio.iife.js"></script>
<!-- unpkg 也可以，替换上面的样式和脚本：
<link rel="stylesheet" href="https://unpkg.com/@yumg/yueditor@VERSION/dist/modular.css" />
<script src="https://unpkg.com/@yumg/yueditor@VERSION/dist/folio.iife.js"></script>
-->
<div id="comment"></div>
<script>
	Folio.createModularEditor("#comment", { placeholder: "写下你的想法…" });
</script>
```

`folio.iife.js` **只有模块化入口的底座**，也就是一个纯文本输入框，没有工具栏、加粗、列表和字数统计。这些功能是单独的 ESM 文件（`dist/features/*.js`），目前没有打进 IIFE。没有构建工具又需要带工具栏的评论框时，有两种做法：

- **推荐**：用完整编辑器的紧凑布局，外观和完整编辑器一致，样式都在 `style.css` 里。配置见下面的例子（0.2.1 在宽屏时还会显示大纲侧栏，需要加 `settings: { outline: false }`；之后的版本默认不显示）：

```html
<script>
	Folio.createEditor("#comment", {
		layout: "compact",
		placeholder: "写下你的评论…",
		header: false,
		statusbar: false,
		blockHandles: false,
		slashMenu: false,
		versions: false,
		toolbar: ["bold", "italic", "underline", "strike", "code", "|", "link", "bulleted", "numbered", "quote"],
	});
</script>
```

- 用 `<script type="module">` 从 CDN 直接导入 ESM 版的底座和功能，它们只引用相对路径，不依赖 React，功能实现仍然第一次使用时才下载：

```html
<link rel="stylesheet" href="https://cdn.jsdelivr.net/npm/@yumg/yueditor@VERSION/dist/modular.css" />
<link rel="stylesheet" href="https://cdn.jsdelivr.net/npm/@yumg/yueditor@VERSION/dist/toolbar.css" />
<div id="comment"></div>
<script type="module">
	const cdn = "https://cdn.jsdelivr.net/npm/@yumg/yueditor@VERSION/dist/";
	const { createModularEditor } = await import(cdn + "modular.js");
	const { formatting } = await import(cdn + "features/formatting.js");
	const { toolbar } = await import(cdn + "features/toolbar.js");

	createModularEditor("#comment", {
		placeholder: "写下你的想法…",
		extensions: [
			formatting(["bold", "italic"]),
			toolbar([
				{ command: "bold", label: "加粗" },
				{ command: "italic", label: "斜体" },
			]),
		],
	});
</script>
```

这种做法体积小，但模块化入口的默认样式很简单：颜色和字体继承宿主页面，没有自己的主题，与完整编辑器的外观不同。需要调整时覆盖 CSS 变量，或者自己写样式，见“模块化入口”的“样式”一节。

三个 IIFE 可在同一页任意顺序加载，`window.Folio` 会同时提供 `createEditor`、`renderDocument` 和 `createModularEditor`。

### React

```tsx
import { FolioEditor, type FolioAPI } from "@yumg/yueditor/react";
import "@yumg/yueditor/style.css";

function PostEditor({ post }) {
	const ref = useRef<FolioAPI>(null);
	return (
		<div style={{ height: 600 }}>
			<FolioEditor
				ref={ref}
				defaultValue={post.body}
				locale="zh"
				header={false}
				statusbar={false}
				onChange={() => setDirty(true)}
				onSave={(editor) => savePost(editor.getMarkdown())}
			/>
		</div>
	);
}
```

修改 props 即可更新配置，不会重新挂载。组件只多两个 props：`fallback`（挂载前的占位内容，见“服务端渲染与加载状态”）和 `immediate`（纯客户端页面在第一次渲染就挂载，不经过占位）。

### Vue

完整编辑器没有单独的 Vue 组件，用 `createEditor()` 包一层即可：

```js
import { createEditor } from "@yumg/yueditor";
import "@yumg/yueditor/style.css";
import { defineComponent, h, onBeforeUnmount, onMounted, ref, watch } from "vue";

export const FolioEditor = defineComponent({
	props: { options: { type: Object, required: true } },
	emits: ["ready"],
	setup(props, { emit }) {
		const element = ref(null);
		let editor;
		onMounted(() => {
			editor = createEditor(element.value, props.options);
			emit("ready", editor);
		});
		watch(() => props.options, (options) => editor?.update(options), { deep: true });
		onBeforeUnmount(() => editor?.destroy());
		return () => h("div", { ref: element });
	},
});
```

### 关于 React 运行时

完整编辑器的接口不绑定框架：`createEditor(element, options)` 是普通函数，原生页面、Vue、Svelte 都能直接调用，宿主不用写一行 React。**但它的界面是用 React 写的**，`createEditor` 内部会用 `react-dom/client` 的 `createRoot` 在容器里挂一棵 React 树。所以页面上总会运行一份 React，这一点要提前知道：

- **ESM 要安装 `react` 和 `react-dom`（≥ 18.2）**：它们是 peer 依赖，原生页面和 Vue 页面也一样，漏装时构建会报找不到模块。完整编辑器的 CDN IIFE、UMD 和 `folio.standalone.js` 都已内置 React。
- **体积**：React 19 的 `react` 加 `react-dom` 约 60 KB（gzip），这部分不算在编辑器 ESM 版的约 195 KB 首次下载里。
- **宿主为 React 时用常规 ESM 入口**：编辑器和宿主共用同一份 React。内置 React 的 CDN IIFE、UMD 及 `folio.standalone.js` 会另外加载一份 React，适合宿主没有 React 的页面。
- **与宿主框架互不干扰**：在 Vue 等页面里，React 树只挂在你给的容器里，`destroy()` 时卸载，不接触容器以外的 DOM，也不读写宿主的状态。
- **服务端**：完整编辑器只在浏览器里运行，React 组件 `<FolioEditor />` 在服务端只输出占位。

页面里完全不能有 React 时，按场景换入口：

| 场景 | 入口 | 需要 React |
| --- | --- | --- |
| 完整编辑 | `@yumg/yueditor`、`@yumg/yueditor/react` | 需要 |
| 加粗、列表等基础编辑 | `@yumg/yueditor/modular`（Vue 用 `@yumg/yueditor/vue`） | 不需要 |
| 只显示文档 | `@yumg/yueditor/render`、`render-vue` | 不需要 |
| 在 React 里只显示文档 | `@yumg/yueditor/render-react` | 用宿主的 React |
| 服务端生成 HTML | `@yumg/yueditor/render-server` | 不需要 |
| 文档模型、Markdown 转换、状态 | `@yumg/yueditor/core` | 不需要 |

## 配置项

| 配置 | 说明 | 默认 |
| --- | --- | --- |
| `defaultValue` / `value` | 初始 Markdown / 受控 Markdown（变化时会更新文档，保留撤销历史；受控时每次修改都要生成整篇 Markdown，超大文档建议用 `defaultValue`） | — |
| `defaultBlocks` | 用块数组作为初始文档 | — |
| `provides` | 替别的插件做的事 | 见[插件之间互相帮忙](#插件之间互相帮忙) |
| `onChange(change, editor)` | 每次修改文档后回调。`change` 为 `{ revision, origin, blockIds? }`，不带 Markdown（见下文“文档变化”） | — |
| `onReady(editor)` | 挂载完成 | — |
| `mode` / `defaultMode` / `onModeChange` | 视图模式：`wysiwyg` `split` `source` `preview` | `wysiwyg` |
| `modes` | 模式切换中提供哪些模式 | 全部四种 |
| `theme` / `defaultTheme` / `onThemeChange` | `light` `dark` `auto`。`theme` 是受控值，要同时传 `onThemeChange`，否则顶栏的主题按钮点了不变；只给初始值用 `defaultTheme`（见“主题与语言”） | `auto` |
| `skin` | 换一整套外观（见“换一套外观”），例如 `@yumg/float-glass` 的 `floatGlass`；运行中可以切换。深浅色仍由 `theme` 决定 | 内置外观 |
| `settings` | 初始显示设置：`width` `font` `outline` `focusMode` `typewriter` `syncScroll` `toolbar` `inlineToolbar` `emoji`（`font` / `system`）`headingWeight`（`300` / `400` / `500` / `700`，见[字重](#字重)）`tableBorders`（`all` / `inner` / `outer` / `none`，见[表格](#表格)）`spacing` `paragraphIndent`（`first` / `all`，见[段落缩进](#段落缩进)） | — |
| `locale` | `zh`、`en` 或用 `registerLocale` 注册的语言 | `en` |
| `messages` | 覆盖任意文案（部分对象即可） | — |
| `translate(key, vars)` | 接入外部 i18n，返回 `undefined` 表示使用内置文案 | — |
| `placeholder` | 空段落的提示文字，如 `"写下你的评论…"`；`false` 关闭所有提示（标题、列表、引用等也不显示）；运行中可用 `update()` 修改。其他块的提示文字用 `messages.placeholder` 改 | 内置 |
| `header` | 顶栏：`true`（默认项）/ `false` / 自定义项数组 | `true` |
| `toolbar` | 格式工具栏：`true` / `false` / 自定义项数组 | `true` |
| `toolbarPlacement` | 格式工具栏在正文上方还是下方：`"top"` / `"bottom"`；运行中可以改 | `"top"`，外观可以有自己的默认值 |
| `statusbar` | 底部状态栏 | `true` |
| `logo` | 顶栏 Logo：SVG 字符串 / React 元素 / `false` | 内置 |
| `readOnly` | 只读 | `false` |
| `virtualize` | 只渲染视口附近的块。对象可设置启用阈值、提前下载和视口外渲染范围。 | `"auto"`，超过 300 块启用；`compact` 布局缺省为 `false` |
| `virtualSource` | 进入源码或双栏模式时选择普通文本框或 CodeMirror 6。对象可设置启用阈值与提前下载，CodeMirror 自行管理视口外渲染范围。 | `"auto"`，超过 1,000 块启用 CodeMirror；`compact` 布局缺省为 `false` |
| `virtualPreview` | 预览只挂载视口附近的段。对象可设置启用阈值、提前下载和视口外渲染范围。 | `"auto"`，超过 300 块启用；`compact` 布局缺省为 `false` |
| `slashMenu` | `/` 菜单；传 id 数组只提供这些块，如 `["paragraph","h1","bulleted"]` | `true` |
| `inlineToolbar` | 是否提供选中文字时的浮动工具栏：粗体、斜体、下划线、删除线、行内代码，加上插件的 `palette` 样式（如手绘）和按钮；链接不在里面，用 `Ctrl/⌘ + K` 或格式工具栏（用户还可以在“显示设置”里开关，设置会持久化） | `true` |
| `keyboardToolbar` | 手机键盘上方的工具栏：`"auto"`（触屏设备上显示）/ `true` / `false` / 按场景给按钮列表（见“手机与 app”） | `"auto"` |
| `keyboardPanels` | 键盘工具栏的面板（插入、文字样式、表情、转换为）开在哪里：`"keyboard"` 顶替键盘；`"popover"` 从按钮处浮在工具栏上方，键盘不动 | `"keyboard"` |
| `onKeyboardPanel` | 自己处理浮出来的面板（`keyboardPanels: "popover"`）：按下按钮时、面板打开时通知你，见“手机与 app”里的[自己处理浮出来的面板](#自己处理浮出来的面板) | 无 |
| `keyboardPullDown` | 用手指往下拖键盘工具栏时收起键盘；`false` 关闭 | `true` |
| `restingToolbar` | 不弹键盘时，屏幕底部留一条短的工具栏（见“手机与 app”）；`false` 关闭 | `true` |
| `touchZoom` | 编辑器里触摸缩放页面：`"pinch"` 只允许双指缩放，点按钮、点输入框都不放大 / `false` 完全禁止 / `true` 按浏览器自己的方式 | `"pinch"` |
| `typography` | 中英文混排（见“中英文混排”）：`true` / `false` / `{ autospace, punctuation }` | `true` |
| `emojiFont` | 正文和界面里 emoji 用的字体名（见“emoji 的样式”），例如 `"Folio Emoji"` | 设备自带的 |
| `fonts` | “显示设置”里可选的正文字体（见[正文字体](#正文字体)）：内置的写名字，自己的写 `{ id, label, family }` | 内置的六种 |
| `loadFont(id)` | 第一次用到“系统”以外的字体时调用，用来下载字体文件 | — |
| `codeBlock` | 没有单独设置过的代码块怎么显示（见“代码块”）：`{ wrap, lineNumbers }` | `{ wrap: false, lineNumbers: false }` |
| `blockHandles` | 块左侧的拖动手柄和 `+` | `true` |
| `markdownShortcuts` | 行首 `# ` `- ` `> ` 等自动转换 | `true` |
| `shortcuts` | 编辑器级快捷键（`Ctrl+S` `Ctrl+/` `Ctrl+Shift+1–4` `Ctrl+F`），只在编辑器内生效。`false` 时查找面板只能用 `openFind()` 打开 | `true` |
| `dropImport` | 拖入 `.md` 文件导入 | `true` |
| `storageKey` | 自动将文档按块保存到 IndexedDB，模式、设置和主题保存在 localStorage。首次加载时会导入同键的旧草稿。保存会在停止输入约 0.5 秒后调度。不传则由你通过 `onChange` 自行保存 | — |
| `onSave(editor)` | `Ctrl/⌘+S`；用 `editor.getMarkdown()` 读取全文 | 有 `storageKey` 时保存到本地 |
| `uploadImage(file)` | 存放粘贴、拖入、选择的图片，返回地址（见“图片、附件与表情”） | 转为 data URL |
| `compressImages` | 存放前缩小大图：`true` / `false` / `{ maxSize, quality, minBytes }` | 没有 `uploadImage` 时开启，有则关闭 |
| `imageToolbar` | 选中图片时的浮动工具栏：`true` / `false` / 自定义项数组 | `true` |
| `images` | 看大图和裁剪时交给宿主的事：`saveFile` 保存图片，`onOpen` / `onClose` 接返回键（见“图片、附件与表情”） | 用浏览器下载 |
| `attachments` | 附件（图片以外的文件）：`true` / `false` / `{ maxSize }`（字节） | `true`；没有 `uploadFile` 时上限 10 MB |
| `uploadFile(file)` | 存放附件，返回地址 | 转为 data URL |
| `emojis` | 表情面板：`true` / `false` / 自己的分组 | `true` |
| `stickers` | 表情面板里的贴纸，由你提供（见“贴纸”） | 没有 |
| `cover` | 插件[盖住正文](#盖住正文)时（例如在文字上画）告诉你：`{ onOpen(close), onClose() }`，用来接返回键。`close()` 退一步，返回是否真的关了 | — |
| `plugins` | 插件：新的块、对已有块的改动、按钮、面板、快捷键等（见“插件”）。对象只创建一次；打开之后可以增减 | — |
| `confirm(message)` | 新建、导入前的确认，可返回 Promise | `window.confirm` |
| `sync` / `onSyncStatus` | 与文档服务核心同步（见“同步到服务端”）；挂载时读取，换一个对象会重新连接 / 同步状态变化回调 | — |
| `versions` | 版本历史（见下文“版本历史”）：`true` / `false` / `{ auto, store, docId, changes, onOpen, onClose }`。`auto: false` 不自动保存，只保留手动保存的版本；`store` 和 `docId` 把版本存进自己的数据库；`changes` 告诉编辑器别处改了哪些版本；`onOpen(close)` / `onClose()` 用来接返回键。`false` 时不下载版本相关的代码 | `true` |
| `layout` | `page`：撑满容器高度的文档工作台；`compact`：评论、回复等短内容用的输入框样式，自带边框、留白小，高度随内容在 `--fo-min-height`（默认 `6rem`）和 `--fo-max-height`（默认不限）之间变化，默认不虚拟滚动，也不显示大纲侧栏（需要时传 `settings: { outline: true }`） | `page` |
| `toolbarDivider` | 顶栏、格式工具栏与编辑区之间的分隔线；`false` 隐藏，紧凑评论框看上去就是一个整框 | `true` |
| `className` / `style` | 根元素的类名 / 样式（`style` 仅 React） | — |
| `fallback` / `immediate` | 仅 React：挂载前的占位内容（`null` 不显示）/ 第一次渲染就挂载 | 0.3 秒后显示转圈和“正在加载编辑器…”，装了[带加载画面的插件](#加载时的画面)就由它显示 / `false` |

### 按场景开关功能

完整编辑器的每块界面都可以单独开关，不必为评论框另换编辑器。下面两份配置分别对应评论区和公告编辑。

| 功能 | 配置 | 评论区 | 公告编辑 |
| --- | --- | --- | --- |
| 布局 | `layout` | `compact` | `page`（给容器固定高度） |
| 顶栏 | `header` | `false` | `["title", "spacer", "mode", "spacer", "undo", "redo", "\|", "history"]` |
| 格式工具栏 | `toolbar` | `["bold", "italic", "underline", "strike", "code", "\|", "link", "bulleted", "numbered", "quote"]` | 加上块类型、颜色、对齐、图片、表格等 |
| 工具栏下的分隔线 | `toolbarDivider` | `false`（整个评论框只有外框） | `true` |
| 左侧拖动手柄和 `+` | `blockHandles` | `false` | `true` |
| 选中文字浮动工具栏 | `inlineToolbar` | `false`（格式都在工具栏里） | `true` |
| `/` 斜杠菜单 | `slashMenu` | `false` | 传 id 数组只给需要的块 |
| Markdown 快捷输入 | `markdownShortcuts` | `true` | `true` |
| 状态栏（字数） | `statusbar` | `false` | `true` |
| 版本历史 | `versions` | `false` | `{ auto: true }` |
| 模式 | `modes` | 只用默认的所见即所得 | `["wysiwyg", "preview"]` |

这些开关都能在运行中修改：原生用 `editor.update({ blockHandles: false })`，React 改 props，Vue 改传给包装组件的选项，都不需要重新挂载。

```ts
const comment = createEditor("#comment", {
	locale: "zh",
	layout: "compact",
	placeholder: "写下你的评论…",
	header: false,
	statusbar: false,
	blockHandles: false,
	slashMenu: false,
	versions: false,
	dropImport: false,
	inlineToolbar: false,
	toolbarDivider: false,
	toolbar: ["bold", "italic", "underline", "strike", "code", "|", "link", "bulleted", "numbered", "quote"],
});
// 发布：comment.getHTML() 或 comment.getMarkdown()，然后 comment.setMarkdown("", { history: false }) 清空
```

### 图片、附件与表情

编辑器只负责界面，文件存到哪里由你决定：给一个接收 `File`、返回地址的函数即可。不给时文件转成 data URL 存进文档，适合演示和小文件。

```ts
const editor = createEditor("#editor", {
	uploadImage: async (file) => (await myUpload(file)).url,
	uploadFile: async (file) => (await myUpload(file)).url,
	attachments: { maxSize: 50 * 1024 * 1024 },
	// 上传前也先压缩（默认只压缩存进文档的图片）
	compressImages: { maxSize: 2048, quality: 0.85, minBytes: 300 * 1024 },
	imageToolbar: [
		"view", "edit", "layout", "|", "alt", "replace", "download",
		{ key: "ocr", title: "识别文字", icon: "<svg>…</svg>", onClick: (editor, event, block) => readText(block) },
	],
	images: {
		// 应用里的网页视图没有下载：交给系统的分享面板
		saveFile: (file) => shareFile(file),
		// 返回键到不了网页的应用：打开时接上，关闭时取走
		onOpen: (close) => pushBack(close),
		onClose: () => popBack(),
	},
	emojis: [
		{ label: "常用", emojis: ["👍", { emoji: "🚀", keywords: "rocket 发布" }, "(^_^)"] },
	],
});
```

- **插入**：粘贴、拖入、工具栏、`/` 菜单都可以，一次可以多个文件。块立即出现并显示“正在上传…”，图片先显示本地预览。
- **失败**：函数抛错或 Promise 被拒绝时，块上显示“重试”和“移除”，几个文件互不影响。
- **自己的图床**：空图片块和工具栏的“更换图片”都能填地址，也认图床给出的 Markdown 或 HTML 片段；附件同样可以填文件地址。这时不会调用上传函数。要让图片自动传过去，用插件 [`@yumg/yueimages`](../images/README.md)。
- **撤销**：插入一个文件是一步，上传完成不算新的一步。
- **发布前检查**：上传完成前块里还没有地址，提交前先看 `editor.isUploading()`。
- **压缩**：输出 WebP（浏览器不支持时用原格式）；动图、SVG 和压缩后反而更大的图片保持原样。
- **打开页面时留好位置**：图片加载完之前，网页不知道它多高，下面的文字会先排上去、再突然被推下来。编辑器记住每张图片上次的尺寸，再打开时第一帧就留出同样大的位置；上次加载失败的，留的是“图片加载失败”那个框。从别的页面复制来、地址只在那个页面有效的图片（`blob:` 开头）每次都会失败，也这样留位置。记在这台设备上（`localStorage` 的 `folio:pictures`，最多 300 张，存的是地址算出的短码，不是地址本身），存不了时和以前一样。第一次见到的图片、换了地址的图片，和预览模式里的图片，仍然会推一下。
- **调大小**：选中图片后拖四角，手机上每个角有 44px 可以按，也可以两指直接捏合图片；拖动时显示百分比，在 25%、50%、75%、100% 稍微停一下，最窄 80px。松手才写进文档，算一步撤销。鼠标不用先选中，拖左右两边的竖条也行。触屏上单独选中一张图片时，扩大选区的圆点不出现，否则正好压在两个角上；要连图片一起选几块，从旁边的文字开始选。
- **看大图**：双击，或在触屏上点一下已经选中的图片；只读、预览模式和[只读渲染器](#只读渲染器)里点一下就行，这几处不能裁剪。捏合、双击、滚轮放大，左右滑或按方向键看文档里的其他图片，往下拖或按 `Esc` 关闭，点一下只留图片。键盘还可以用 `+` `-` 缩放，`0` 回到整张。双击放大到和屏幕一样宽，所以很长的截图也能读。关闭后，文档停在最后看的那一张。
- **裁剪、旋转和翻转**：比例有自由、1:1、4:3、3:4、16:9、9:16。结果重新存一张（WebP，最多 1600 万像素），经过 `uploadImage`，算一步撤销；替代文字、说明、宽度和对齐不变。旧的一张不会通知你删除，因为撤销和旧版本还要用它。动图和 SVG 不能编辑，不允许跨域读取的图片也不能，界面会说明。
- **`images.onOpen(close)`**：`close()` 退一步，先退裁剪，再退看大图；返回的 Promise 说明是不是全部关了。`false` 表示下面还有一层，或用户选择留下，返回键要继续接着。
- **图片工具栏**内置项：`view` `edit`（裁剪和旋转） `layout`（大小和位置，小、中、大是正文宽度的 33%、66%、100%，再点一次当前的大小就恢复原来的；加三种对齐） `alignLeft` `alignCenter` `alignRight` `alt` `replace` `download`，`"|"` 为分隔线。默认的一排在手机上刚好放下，再多就横滑。只想在默认按钮后面加自己的，用导出的 `DEFAULT_IMAGE_TOOLBAR`：`imageToolbar: [...DEFAULT_IMAGE_TOOLBAR, "|", myItem]`。为什么这样做，见[设计记录](../../docs/design/2026-12-25-images.md)。
- **表情**以普通文字插入光标处，内置约 470 个，可以用中文或英文搜索。`label` 可以是文案，也可以是消息键。 面板上方是分组，点一下跳到那一组，滚动时不动；最近用过的 18 个排在最前。

### 贴纸

用户自己的图片或 GIF，从表情面板插入。贴纸存在哪里、怎么分组由你决定，编辑器负责显示、制作和摆放：

```ts
createEditor(el, {
	stickers: {
		// 每次打开面板时读取，添加和管理之后也会重新读
		packs: async () => [
			{ id: "cats", label: "猫", stickers: [{ id: "1", src: "/cats/1.webp", name: "橘猫" }] },
		],
		add: async (files, packId) => save(files, packId), // 有它才显示“添加”
		manage: () => openMyStickerPage(), // 有它才显示“管理”
	},
});
```

| 字段 | 说明 |
| --- | --- |
| `packs()` | 贴纸包，可以是 Promise |
| `add(files, packId)` | 保存新的贴纸。文件名去掉扩展名，就是用户起的名字 |
| `edit` | `add` 之前先进入制作页，默认 `true` |
| `rename(id, name)` | 给一张贴纸改名字，存下来。有它，AI 助手看过没有名字的贴纸以后能把名字填回来；人起过的它不改 |
| `cutout(image, { signal })` | 识别主体，由你接入，见下面的“接入自动抠图”。有它才显示魔法棒按钮，不给就只有手动抠图 |
| `onOpen(close)` / `onClose()` | 制作页打开和关闭。app 用来接返回键；`close()` 返回是否真的关了，用户可能选择留下来保住改动 |
| `manage()` | 打开你自己的管理界面 |

- **摆放**：插入后独占一行，可以靠左、居中、靠右；切换成自由摆放后，盖在文字上面或下面，可以拖动、缩放、旋转、翻转。手指要先点一下选中，再用单指移动、双指缩放和旋转；鼠标直接拖。大小和位置按正文宽度的比例保存。
- **制作页**：裁剪（自由、方形、圆形）、抠图（点背景、橡皮、恢复）、大小（128px、240px、原图）。GIF 裁剪和缩小后仍会动，不能抠图；动态 WebP 和 APNG 只能原样保存。照片总是重新保存，不会带上拍摄地点。
- **图片存在文档里**：插入时，`data:` 和 `blob:` 地址的图片会交给 `uploadImage`，没有就转成 data URL，所以删除贴纸包不影响用过它的文档。`https:` 地址原样引用。
- 在编辑器以外制作贴纸，用同一个页面：

```ts
import { prepareStickers } from "@yumg/yueditor";

const made = await prepareStickers(files, { locale: "zh", theme: "auto" }); // 用户返回时是 null
```

它还接受 `cutout`、`onOpen`、`onClose`、`confirm`、`messages`。页面要引入编辑器的样式 `style.css`。

#### 接入自动抠图

编辑器不带识别主体的能力，也不替你选服务。给出 `cutout`，制作页的“抠图”里就会出现魔法棒按钮；结果可以接着用橡皮和恢复修边，也能撤销。

```ts
type StickerCutout = (image: Blob, context: { signal: AbortSignal }) => Promise<Blob | null>;
```

| | |
| --- | --- |
| 收到 | PNG，最长边不超过 1600px，已经按拍摄方向摆正 |
| 返回图片 | 主体以外透明的图片（PNG 或 WebP）。可以更小，但**比例要和原图一样，不要裁掉空白**，否则不知道主体该放回哪里，会当作失败 |
| 返回 `null` | 没有找到主体，提示用户改用手动 |
| 抛出错误 | 没有成功（断网、额度用完），提示再试一次 |
| `signal` | 用户点返回时停下，传给 `fetch` 就能取消请求 |

**接一个抠图服务。** 密钥放在自己的服务器上，不要写进网页：

```ts
const cutout: StickerCutout = async (image, { signal }) => {
	const answer = await fetch("/api/cutout", { method: "POST", body: image, signal });
	if (answer.status === 422) return null; // 由你的接口约定：没有主体
	if (!answer.ok) throw new Error(`cutout: ${answer.status}`);
	return answer.blob();
};
createEditor(el, { stickers: { packs, add, cutout } });
```

很多服务默认会裁掉空白，要选“保持原尺寸”。图片会离开用户的设备，应当先说明。

**接 iPhone 自带的能力。** iOS 17 起，系统的 Vision 可以识别主体（和相册里长按抠图一样），不联网，但网页调用不到，要在应用里写一小段原生代码：

```swift
let handler = VNImageRequestHandler(ciImage: image)
let request = VNGenerateForegroundInstanceMaskRequest()
try handler.perform([request])
guard let found = request.results?.first else { return nil } // 没有主体
// croppedToInstancesExtent: false 才会保持原图的大小
let cut = try found.generateMaskedImage(ofInstances: found.allInstances, from: handler, croppedToInstancesExtent: false)
```

用 Capacitor 的完整例子见鱼忘的 [CutoutPlugin.swift](https://github.com/yumengjh/yuwang/blob/main/ios/App/App/CutoutPlugin.swift) 和 [platform/index.ts](https://github.com/yumengjh/yuwang/blob/main/src/platform/index.ts)。模拟器上识别不了，要用真机试。

**在浏览器里跑模型**也是同一个接口：在 `cutout` 里第一次用到时再加载模型，返回结果。

只在部分设备上有这个能力时，没有的设备就不要传 `cutout`，按钮会隐藏。整个制作页都想自己做，用 `edit: false`，`add` 会直接收到原文件。

为什么这样做、已知的限制，见[设计记录](../../docs/design/2026-12-23-emoji-and-stickers.md)。

### 复制和粘贴

编辑器自带的是基础功能：剪贴板里的格式写了什么就粘成什么，不猜。从网页、AI 对话、办公软件和手机粘贴时要保留更多结构，或者要把 `<p>…</p>` 这样的 HTML 源码变成内容，装上剪贴板插件 [`@yumg/yueclipboard`](../clipboard/README.md)：

```ts
createEditor("#editor", { plugins: [clipboardPlugin()] });
```

剪贴板里往往同时有几种格式，按这个顺序取用：

1. 本编辑器复制的块：原样粘贴，不经过插件。数据损坏时忽略，改用后面的格式。
2. 插件的 `readPasted`，见[输入规则与粘贴](#输入规则与粘贴)。
3. 图片和文件：按“图片、附件与表情”处理。
4. HTML 里有标题、列表、加粗等标签时，用 HTML。
5. 纯文本。

| 内容 | 没有插件时 | 装上剪贴板插件 |
| --- | --- | --- |
| HTML 的标题、段落、列表、待办、引用、代码块、表格、图片、分割线，粗体、斜体、下划线、删除线、行内代码、链接 | 对应的块和格式 | 一样，并认得网页、AI 对话和 Word 各自的写法 |
| 合并的单元格、对齐、没加载的图片、代码的标题栏和行号 | 不处理 | 保留或去掉 |
| Markdown 文字 | 对应的块和格式 | 一样 |
| 普通多行文字 | 每行一段 | 一样 |
| `•` 开头的行、制表符分隔的行 | 按文字粘贴，每行一段 | 列表、表格 |
| 没有任何标记的文字（手机键盘的剪贴板） | 每行一段 | 认出一部分：有编号的标题、单独成段的空格表格、代码；撤销一次变回每行一段。[认不出来的](../clipboard/README.md#没有任何标记的文字) |
| `<p>…</p>` 这样写成文字的 HTML | 原样显示 | 变成它表示的内容 |
| VS Code 里复制的代码 | 按文字粘贴 | 代码块 |

`javascript:` 链接、页内锚点和只在原电脑有效的图片地址都不会粘进来。

**粘贴的位置**：

- 只有一段时插入光标处，格式保留。有多块时第一段接在光标前的文字后面；第一块是标题、列表或引用时另起一块。光标后的文字接在最后一块后面，最后一块不能写字（如图片）时另起一段。
- 标题只有一行，粘贴进来的换行变成空格。
- 表格的单元格里：粘贴表格会从这一格开始往右、往下填，行列不够时自动增加，原有内容被替换；合并和背景色一起带过来，被盖到的合并单元格先拆开；粘贴其他内容时变成格内多行文字，列表带 `•`，图片变成链接；粘贴图片和文件时，放在表格下方。
- 代码块和源码模式里只粘贴纯文本，原样保留。
- 有跨块选区或选中了整块时，先删除选中的内容再粘贴。
- 选中文字时粘贴一个网址，给选中的文字加上链接。

**复制**：`Ctrl/⌘ + C` 写入三种格式：编辑器自己的块、HTML 和 Markdown 文字。菜单里还有：

| 在哪里 | 复制什么 |
| --- | --- |
| 手柄菜单的“复制为 Markdown” | 选中的所有块；手柄所在的块不在选中范围里时，只有这一块 |
| “文件”菜单的“复制全文” | 整篇，带格式。粘到编辑器里是原来的块，粘到 Word、邮件里有格式，粘到只收文字的地方是不带 `#`、`**` 的文字，列表写成 `•`、`1.`，待办写成 `☑` `☐`，表格用制表符分隔 |
| “文件”菜单的“复制全文 Markdown” | 整篇的 Markdown 源码 |

自己的按钮用 `editor.copy({ format, ids })`，见[实例方法](#实例方法folioapi)。`http` 的局域网地址打开时也能复制：浏览器在这种页面上不提供 `navigator.clipboard`，编辑器改用浏览器的复制命令。以前“复制为 Markdown”“复制全部 Markdown”和复制单元格在这种页面上什么都没写进去，粘贴出来的是上一次复制的内容。

模块化入口（`createModularEditor`）的粘贴只保留纯文本；画板里粘贴文字成为一个文字元素，粘贴图片成为图片。

### 表格

光标在表格里，或选中了几个单元格时，工具条出现在这个表格的上方，右键菜单里是同样的操作。所有设置都只改当前这个表格。

- **选单元格**：按住拖过去，或按住 Shift 再点、再按方向键。选区不会超出这个表格；碰到合并的单元格时，把它整个选进来。
- **背景色**：选中一个或几个单元格，用右键菜单或工具条上的油漆桶设置，有浅、深两行共 18 种；再点一次同样的颜色，或点“无背景色”就去掉。
- **合并、拆分**：选中几个单元格后点“合并单元格”，各格的文字按行接在一起，背景色用左上角那格的。拆分后文字留在左上角。在合并的单元格中间插入或删除行、列，它跟着变大变小，文字不会丢。
- **表格选项**：“表头行背景色”“首列背景色”默认关，整个表格都是页面的底色。
- **边框**：“表格选项”最上面一排四个图标，一下换成全部边框、仅内边框、仅外边框、无边框；下面的“上下外边框”“左右外边框”“内边框”可以分别开关，例如只留上下两条线。四种都不是时，四个图标都不亮。手机的表格面板里是同样的两组。
- **没有内边框的表格**，鼠标移上去或光标在里面时，格子之间有淡淡的虚线，知道自己在哪一格；移开就没有。虚线不占位置，只读、预览和导出里没有。
- **新表格的边框**：“显示设置 → 新表格的边框”（`settings.tableBorders`）选全部、仅内、仅外、无，默认全部。只管以后从工具栏、`/` 菜单、“+”菜单、手机面板和源码模式的按钮插入的；已有的、粘贴来的、Markdown 里写的、用接口加的都不变，所以改设置不会改动文档。
- **手机选单元格**：点一个单元格，它的右下角出现圆点，拖圆点就选中多个；选中后左上角也有一个，两头都能调整。拖到表格左右边缘或页面上下边缘时会自动滚动；在单元格上滑动仍是滚动表格和页面。选中后键盘不收起，按退格清空这些单元格，打字则取消选择、接着在光标处输入。
- **手机设置**：点工具栏的“表格”打开面板，里面有背景色、合并与拆分、插入和删除行列、表格选项。选中了几个单元格时，对它们一起生效，并多出“复制”“清空内容”；只有一个时可以“合并右侧”“合并下方”。

在 Markdown 里仍是普通的表格，这些设置写在紧跟表格的一行注释里，其他工具不显示它。单元格的叫法与电子表格相同，`A1` 是表头的第一格：

```markdown
| 项目 | 一季度 | 二季度 |
| --- | --- | --- |
| 手机 | 120 | 135 |
| 合计 |   | 255 |
<!-- table: header-row; no-side-borders; merge A3:B3; fill #ffd00059 A3:C3 C2 -->
```

| 写法 | 含义 |
| --- | --- |
| `header-row`、`header-column` | 表头行、首列有背景色 |
| `no-end-borders`、`no-side-borders` | 不要上下、左右外边框 |
| `no-inner-borders` | 不要格子之间的边框。和上面两个一起写就是无边框表格 |
| `merge A1:B2 C3:C4` | 合并的单元格，被盖住的格留空 |
| `fill #rrggbbaa A1 B2:C3` | 单元格的背景色，也可以是 `#rrggbb`；每种颜色写一项 |

块的属性是 `headerRow`、`headerColumn`、`endBorders`、`sideBorders`、`innerBorders`（布尔值，边框不写就是有），以及 `merges: [{ row, col, rows, cols }]` 和 `fills: [{ row, col, rows, cols, color }]`，行列从 0 数起。`rows` 始终是完整的网格，被合并盖住的格子留在里面、是空的；这些字段的类型是 `@yumg/yueditor/core` 导出的 `TableProps`。超出表格的、互相重叠的合并和不是十六进制的颜色会被忽略。预览、只读渲染器、导出的 HTML 和版本对比都按同样的设置显示。

自己写样式时：有底色的表头单元格带 `data-shaded`；去掉边框的 `<table>` 有 `data-open`，值是 `ends`（上下）、`sides`（左右）、`inner`（格子之间）中的几个，用空格隔开。编辑和只读页面相同。

为什么这样做，见[设计记录](../../docs/design/2026-12-24-table.md)。

### 代码块

顶上一行是语言菜单和五个按钮：行高亮、自动换行、行号、复制、折叠。它们不盖住代码。

- **语言**：点左上角的名字打开菜单，列出 40 多种，可以搜索（`py`、`c++` 这类别名也认）。没有列出的名字可以直接输入使用，原样保存，按通用规则高亮。电脑上打开菜单就能打字，`↑` `↓` 选择，回车确定，`Esc` 回到代码；手机上打开菜单不会改变键盘的状态，点了搜索框才输入，菜单也矮一些，让出下面的代码。
- **自动换行、行号**：默认都关，长行左右滚动，行号不跟着滚走。每块单独记住，写在 Markdown 的语言后面；和默认值相同时不写。改一次是一步撤销。

  ````md
  ```ts showLineNumbers wrap
  ```
  ````

  `showLineNumbers=false`、`wrap=false` 表示这一块不要，用于宿主把默认值改成开的时候。语言后面的其他文字（如 `title="a.ts"`）编辑器不使用，原样保留。
- **行高亮**：选中几行（或把光标放在一行里），点“行高亮”，从黄、绿、红、蓝、紫里选背景色；再点一次同一种颜色，或点“无背景色”，就去掉。在上面增删行时，高亮跟着原来的代码走。写在 Markdown 的语言后面，行号从 1 开始：

  ````md
  ```ts {1,3-5} ins={7} del={8} blue={10} purple={12}
  ```
  ````

  `{…}` 是黄色，VitePress、Docusaurus 等也认；`ins`（绿）和 `del`（红）是 Expressive Code 的写法；`blue`、`purple` 只有这里认。紧跟在语言后面的 `ts{1,3}` 也能读。
- **折叠**：点最右边的箭头，收成一行，按钮变成“展开 N 行”。写成 `collapsed`，下次打开、读者看到时也是折叠的。折叠的块仍可以选中、移动、复制和删除；查找到里面的文字时临时展开，不改文档。折叠的是整块，不能只折叠其中一个函数。
- **改默认值**：`codeBlock: { wrap: true, lineNumbers: true }`。运行中可以改，不改动文档。
- **手机**：键盘工具栏里也有行高亮、自动换行、行号、复制和折叠，光标在长代码的中间时不用滚回顶上；正在编辑时折叠，键盘和工具栏都不变，同一个按钮变成“展开 N 行”，展开后光标还在原处，直接打字也会展开；块上的按钮在触屏上更大，语言名和按钮之间的空白点了选中整块。
- **只读**：语言只显示名字，没有“行高亮”；换行、行号和折叠仍可以点，只影响当前的显示，不改文档。
- **输入**：`Tab` / `Shift + Tab` 缩进，回车延续上一行的缩进；在一对括号中间回车，右括号单独占一行。输入法组字时的回车和 `Tab` 归输入法。
- **颜色**用 GitHub 的浅色和深色配色，编辑、预览、源码模式、只读渲染器和导出的 HTML 是同一个高亮器。变量名以 `--fo-tk-` 开头（`keyword` `string` `number` `constant` `comment` `fn` `type` `tag` `regexp` `inserted` `deleted`），代码块折叠时有 `data-folded`（编辑器里在 `.fo-code-block` 上，只读页面在 `<pre>` 上）。底色是 `--fo-code-block-bg`，行高亮是 `--fo-line-yellow`、`-green`、`-red`、`-blue`、`-purple`，都可以覆盖。
- **字号**用一个变量改：`.folio { --fo-code-size: 16px }`，默认 `0.84rem`，编辑、预览和只读页面一样，手机上也是；语言名和按钮不跟着变。小于 16px 时 iPhone 不会放大页面，见[手机与 app](#手机与-app)。
- 高亮器是自带的小词法分析器，按语言区分注释、字符串、关键字等，不解析语法，少数写法的颜色会和 GitHub 不完全一样。

为什么这样做，见[设计记录](../../docs/design/2026-12-24-code-block.md)。

### 选择文字和块

有两种选区，用途不同：

| | 精确选字 | 整块选中 |
| --- | --- | --- |
| 选的是 | 一段文字，可以从一块的中间到另一块的中间 | 一个或连续几个完整的块，包括图片、表格、代码块 |
| 用来 | 加粗、改颜色、复制、剪切、删除、打字替换 | 加粗、改颜色（块里的全部文字）、移动、转换类型、复制块、复制、剪切、删除 |
| `getSelection()` | `{ kind: "text", anchor, focus }` | `{ kind: "blocks", anchor, focus }` |

选区在一个块之内时是浏览器自己的选区，`getSelection()` 返回 `null`。

**用鼠标**：从文字上开始拖选的是文字，从空白处开始拖选的是整块。

| 操作 | 结果 |
| --- | --- |
| 从文字拖到另一个块，或光标在文字里时 `Shift`+点击另一个块 | 精确选字；拖回原来的块就恢复为块内选区 |
| 点手柄 | 选中这个块并打开菜单 |
| 有跨块文字选区时，点其中任一块的手柄 | 选中选区占到的所有块并打开菜单，菜单对它们一起生效；点选区以外的手柄只选那一块 |
| `Shift`+点手柄 | 连选到这个块，不打开菜单。起点依次取：已选整块的起点、文字选区的起点、光标所在的块 |
| 选中整块后，`Shift`+点击另一个块或它旁边的空白 | 连选到那个块，起点不变，可以反方向再点 |
| 从正文左右的空白处拖 | 选中拖过的块，靠近上下边缘时自动滚动；只在编辑器范围内有效 |
| 点一下正文左右的空白 | 取消选中 |
| 拖手柄 | 移动块；已选中多块时一起移动。只有文字选区时，只移动手柄所在的块和它的下级列表项 |

鼠标停在手柄上会提示“点击选中并打开菜单 · 拖动移动 · Shift+点击连选”。

手柄菜单第一项“在下方添加”在菜单旁边弹出第二个菜单，列出能加的块，原来的菜单不动：鼠标停上去 0.1 秒或点一下就打开，移到菜单的其他项上约 0.25 秒后收起，所以斜着移过去不会关掉。右边放不下时弹在左边，两边都放不下（窗口很窄）时叠在原来的菜单上，从那一行的下面开始，那一行仍看得见。用手指时点一下打开，再点一下收起。两个菜单的第一项都和鼠标（或手指按下的地方）一样高，横着移过去就点得到；靠近窗口底部放不下时，只往上挪到刚好放得下。点“提示框”后，它的几种也出现在刚才点的高度。两个菜单都不超出屏幕，也不压在手机工具栏上，矮屏（手机横放）放不下就在菜单里滚动。点一项就加上，两个菜单一起关；点别处或按 `Esc` 也一起关。

鼠标从一块移到另一块时，手柄从原来的位置平滑移过去（200ms），不是一个消失、另一个出现。滑动的只是图标，按钮立刻在新的位置，不用等它停下就能点。下面几种情况不滑动，直接淡入：鼠标离开正文、手柄已经淡出之后再进来；来去的块有一个已选中；正在拖动块；系统打开了“减弱动态效果”。

手柄的图标是 20px，按钮 24×24px，离正文 8px；平时用次要文字的颜色，鼠标移上去加深并出现浅底。

**选中多块时只有一个手柄**，在正文左侧，高度跟着鼠标，横着移过去就点得到。选区可能比屏幕还长，手柄固定在哪一块旁边都可能看不见，每块一个又太乱。

- 点它打开的菜单、拖动它，都对选中的所有块生效。
- 鼠标在长段落中间、左右空白处、两块之间都跟着；滚动页面时也跟着。
- 鼠标移到选区上方或下方的空白处，手柄停在选区的第一块或最后一块旁边。移到没选中的块上，只显示那一块自己的手柄。
- 菜单打开着，或鼠标在工具栏、面板上时，手柄停在原处不动。
- 只选中一块时，手柄一直显示在那一块旁边，不跟着鼠标。

**左边忽然多出一段空白**，是文字块被缩进了一级，全选后按 `Shift + Tab` 退回去。已知有两种来源：

- 选中整块（包括全选）后按了 `Tab`，或点了工具栏的“增加缩进”，选中的正文、标题和引用会一起缩进。正文只缩第一行，见[段落缩进](#段落缩进)。
- 从另一个用这个编辑器的页面复制，那边已经缩进了：缩进跟着内容一起过来；只复制 Markdown 也一样，它写在行尾的 `<!-- indent: 1 -->` 里。从思源、网页和 Word 粘贴不会给正文加缩进。

图片和表格不能缩进，留在原位，所以会比文字靠左。整块往里退的，每级是 1.65 倍字号，标题字大，比正文退得更多。

**用键盘**：

| 按键 | 结果 |
| --- | --- |
| `Shift`+方向键 | 越过块的首尾时变成跨块文字选区 |
| `Esc` | 选中光标所在的块；有跨块文字选区时，选中它占到的所有块 |
| `Shift`+`↑`/`↓`（已选中整块） | 多选一块 |
| `Ctrl/⌘`+`A` | 第一次选中块内文字，第二次选中所有块 |

**触屏**：

- **选文字**：先选中几个字，再把系统的选择手柄拖出这个块，选区从原来的位置精确延伸到手指下的字。靠近屏幕上下边缘时自动滚动。拖回原来的块，就恢复为系统自己的选区。
- 松手后，两端各有一个带竖线的圆点，可以继续拖动调整。键盘不收起，可以直接打字替换，或用工具栏加粗、复制、剪切。系统的“拷贝 / 粘贴”菜单不会弹出来挡住文字，所以工具栏里有“复制”和“剪切”。
- **选整块**：点工具栏的“选择块”，选中光标所在的块，键盘收起。已经精确选了跨块文字时，选中的是选区占到的所有块，和电脑上点手柄一样。再拖左上、右下的圆点扩大或缩小范围，图片、表格和代码块也可以选进来。
- **全选**：工具栏的“全选”选中整篇的所有块，之后可以复制、剪切、删除或转换。手机系统菜单里的“全选”只能选中光标所在的一块，因为每块是单独的编辑区。宿主页面可以用 `selectAll()` 放一个自己的按钮。
- **没有文字的块**（图片、附件、分割线、还没放文件的图片和附件、自定义块）：点一下就选中整块（自定义块再点一次才操作里面的内容，见[自定义块](#自定义块)；图片再点一次是看大图，四角的圆点是调大小，见[图片](#图片附件与表情)），工具栏换成上移、下移、复制块、删除等。附件选中后再点一次文件名才是改名（这时文件名下有虚线），右边的下载按钮照常下载；图片下方的说明文字点了直接编辑。表格和代码块里点的是文字，用工具栏的“选择块”选中整块；代码块也可以点顶上一行的空白处。
- 点一下文字就退出选择。
- iOS 拖动系统手柄时网页能收到触摸位置，安卓上可能收不到；收不到时用“选择块”。

**改文字格式**：两种选区都能用工具栏和快捷键（`Ctrl/⌘`+`B` 等）改粗体、斜体、下划线、删除线、行内代码、文字颜色、背景颜色、字号，清除格式和格式刷也可以。

- 精确选字改的是选中的那段字；选中整块改的是这些块里的全部文字，一块或多块都一样，改完仍然选中，可以接着改。一次是一步撤销。
- 选中的字已经全是粗体时按钮高亮，再点一次取消；只有一部分是时，点一次全部变成粗体。颜色和字号显示第一段有字的块的。
- 图片、分割线、表格和代码块保持原样，和跨块精确选字一样；选中的块都没有字时，电脑上这些按钮是灰的，手机上不出现。改表格里的字，先点进单元格。
- 链接只能加在一块之内选中的字上，选中整块或跨块时是灰的。

**插入提示框**：从 `/`、“＋”或手柄菜单的“在下方添加”里点“提示框”，列出它的那个菜单原位换成说明、技巧、警告、危险，再点一次才插入。`/警告`、`/tip` 这样写出名字的直接插入；行首输入 `!> ` 是说明。之后点它左边的图标可以换。

**转换类型**：选中一块或多块后，电脑上用手柄菜单的“转换为”，手机上点工具栏的“转换为”，可以变成正文、一到三级标题、无序 / 有序 / 待办列表、引用、提示框或代码块（`slashItems` 里去掉的类型不出现）。

- 选中多块时一起转换，图片、附件、表格、分割线保持原样；没有能转换的块时，手柄菜单不显示这一栏，手机按钮是灰的。
- 选中的块已经全是某个类型时，该类型显示为选中，再点一次变回正文；电脑上只选了一块时，再点不会变。
- 多块转成代码块时，每块各成一个代码块，不会合并。
- 转换后块仍然选中，可以接着换别的类型或移动；电脑上只选了一块时，光标会回到这一块的末尾。一次转换是一步撤销。

### 段落缩进

正文段落按 `Tab`，**只有第一行往里退**，每级两个字；第二行起和没有缩进的段落对齐，左边的拖动手柄也不动。这是中文的写法。以前整段一起退，占地方，也不像缩进。

- 列表、待办、标题、引用、提示框是一个整体，仍然整块往里退。
- 居中、靠右的段落没有“第一行开头”，也整块退。
- 喜欢整段退的，在“显示设置 → 段落缩进”里选“整段”，或 `setSettings({ paragraphIndent: "all" })`。这只是显示的习惯：文档里存的一样（`indent` 是几级），换来换去不改文档，也没有撤销记录。
- 预览、`getHTML()`、复制出去的内容都跟着这个选择：首行是 `text-indent`，整段是 `margin-left`。只读渲染器有同名的选项 `paragraphIndent`，默认也是首行。Markdown 里没有区别。
- 装了 [`@yumg/yuedoc`](../document/README.md) 时，正文样式里设的“首行缩进”和这里的相加，导出的 Word 也一样。

### 正文字体

“显示设置 → 正文字体”有六种：系统、苹方、宋体、仿宋、楷体、等宽，每个名字就用那种字体写。标题跟着正文，代码始终等宽。

- 设备有的先用设备的。宋体、仿宋、楷体里的西文和数字用衬线体（Charter、Georgia），这几种中文字体自带的西文不好看。
- **苹方**（`pingfang`）和语雀一样：中文、英文和数字都用苹方，英文圆一点、松一点，标题的字距是正常的。Windows 上没有苹方，英文是 Segoe UI，中文是微软雅黑；安卓用自带的字体。“系统”的中文在苹果设备上也是苹方，区别在英文和数字（San Francisco）和收紧的标题字距（−0.02em）。默认仍是“系统”。怎么看出来的见[设计记录](../../docs/design/2027-01-01-weight.md)。
- **手机上大多没有仿宋和楷体**，会用相近的代替。装上 [`@yumg/yuedoc-fonts`](../fonts/README.md)，用到时再下载：

```ts
createEditor(el, {
	loadFont: () => import("@yumg/yuedoc-fonts/style.css"),
});
```

`loadFont` 在第一次用到“系统”“苹方”以外的字体时调用，每种只调一次；失败了，下次选它再试。下载期间先用设备的字体显示，不会空着。样式表 240 KB，字体按用到的字一小份一小份地下，所以不要一开始就引入。

**加自己的，或只留几种**：

```ts
createEditor(el, {
	fonts: ["sans", "serif", { id: "round", label: "圆体", family: '"My Round", "Yuanti SC"' }],
});
```

`id` 存在设置里（字母、数字、`-`、`_`）；`family` 是 CSS 的写法，里面没有的字用系统字体。存下来的字体这里没有时按“系统”显示，设置不丢，换回有它的地方又出现。内置的名字是 `BUILT_IN_FONTS`。

**一篇一种字体**：编辑器不知道文档从哪里来，由宿主决定：换文档时 `setSettings({ font })`。给选中的几个字单独换字体，用 [`@yumg/yuedoc`](../document/README.md)。只读渲染器有同名的 `font`。

### 字重

四种：细 300、常规 400、中等 500、粗 700。没有 600、800：苹方里它们和粗体是同一份字，选了看不出区别。

- **所有标题**：“显示设置 → 标题字重”，或 `setSettings({ headingWeight: 400 })`，默认 700。这是显示的习惯，不写进文档，也没有撤销记录；导出的网页带着它；Markdown、`getHTML()` 和复制出去的内容里没有。要一篇一种，和字体一样由宿主在换文档时设。只读渲染器有同名的 `headingWeight`。
- **几个字或一个标题**：工具栏的“字重”（`fontWeight`，在字号右边；选中文字的浮动工具栏里没有，那里已经有粗体）。选中了字就改这些字；**光标在标题里、没有选字时改整个标题**，因为要改的多半是它；在别的文字里，对接着打的字生效。“默认字重”去掉单独的设置。手机在“文字样式”面板里。
- 菜单里每一行用那种粗细写；按钮停留时写着现在的，例如“字重  粗”。
- 单独设的字重优先于“标题字重”。和粗体是一回事的两种说法，只留后选的：设了字重，粗体就去掉；按了粗体，字重就去掉。
- **安卓自带的中文字体常常只有常规和粗**：细、中等可能和常规一样。文档里存的不变，换到别的设备又看得出来。宋体、仿宋、楷体大多也只有一种粗细，粗体是系统加粗的。
- Word 只有粗和不粗：导出时 600 以上写成粗体。

### 手机与 app

触屏设备上，光标进入编辑器后，键盘上方会出现一排跟着光标变化的工具栏。屏幕宽度不超过 720px 时它取代顶部的格式工具栏；选中文字的浮动工具栏也不再显示，以免和系统菜单叠在一起。Capacitor 等 WebView 里的 app 同样可用，不用另写原生代码。

| 场景 | 键名 | 前六个，不用滑动 | 往右滑 |
| --- | --- | --- | --- |
| 正文 | `text` | 标题、待办、无序列表、文字样式、撤销、重做 | 选择块、全选、图片、有序列表、粗体、引用、增加缩进、减少缩进、附件、上移、下移、复制块、删除、格式刷、表情 |
| 选中文字 | `selection` | 粗体、背景颜色、文字样式、复制、剪切、选择块 | 无序列表、有序列表、全选、下划线、链接、删除线、标题、行内代码、斜体、清除格式、格式刷、撤销、重做 |
| 列表 | `list` | 无序列表、有序列表、待办（待办上是勾选）、文字样式、撤销、重做 | 增加缩进、减少缩进、选择块、全选、粗体、标题、上移、下移、图片、复制块、删除、格式刷、表情 |
| 表格 | `table` | 下方插入行、右侧插入列、表格、文字样式、撤销、重做 | 选择块、粗体、全选、上方插入行、左侧插入列、删除行、删除列、上移、下移、删除表格、表情 |
| 代码块 | `code` | 减少缩进、增加缩进、行高亮、撤销、重做、选择块 | 自动换行、行号、复制代码、折叠、全选、上移、下移、复制块、删除 |
| 选中整块（一块或多块） | `block` | 无序列表、有序列表、上移、下移、复制、删除 | 粗体、斜体、下划线、删除线、背景颜色、文字样式、转换为、全选、复制块、剪切、撤销、重做、复制为 Markdown |
| 按了按钮要来的[建议](#接着写的建议) | `suggestion` | 全部（`takeAll`）、一个词（`takeWord`）、换一个（`takeOther`）、不要（`takeNone`） | |
| 没有键盘 | `rest` | 待办、查找、复制全文、撤销、重做 | 见下面的“不弹键盘时” |
| 源码模式 | `source` | 标题、待办、无序列表、文字样式、撤销、重做 | 粗体、链接、图片、有序列表、缩进、行内代码、引用、表情 |

- 所有按钮在一排里一起横向滑动，最前面是“＋”（插入），最后面是“收起键盘”，这两个始终都有，不用写进列表（`suggestion` 里没有“＋”）。还能滑的一侧会淡出。
- 按住工具栏往下拖约 28px 就收起键盘，不用等松手；横着滑只滚动按钮。`keyboardPullDown: false` 关闭这个手势，按钮仍在。
- “＋”、文字样式、表格和表情在键盘的位置打开面板，再点一次按钮、点正文或点最后一个按钮回到键盘。选中整块时没有键盘，“文字样式”和“转换为”面板只占需要的高度，不盖住选中的块：会挡住时正文先往上滚，面板关闭后滚回原处；选中的比剩下的地方还高时，露出开头，再点一次按钮就关闭。
- `keyboardPanels: "popover"` 时，面板浮在工具栏上方，键盘和光标都不动，最后一个按钮始终是“收起键盘”。再点一次按钮、点面板外面或按 `Esc` 关闭。文字样式、表情面板会让正在编辑的那一行保持可见，关闭后滚回原处。工具栏上方不到 240px（手机横放）时仍然顶替键盘。样式写在 `.fo-dock-popover` 上：打开时有 `data-open`，`data-panel` 是面板名，`--from` 是起始比例，`transform-origin` 已设为按钮中心，关闭后保留 260ms 供动画使用。
- 打开面板的按钮也能**按住**打开：按住 200ms，或按着往上滑出 10px，手指不用松开；原地松手，面板留着。从按钮往左右滑仍然是滚动这一条，往下拖仍然收起键盘。
- 工具栏和键盘一起出现、一起离开：点进正文后等键盘升起来再显示，不会先在屏幕底部闪一下；接了实体键盘、没有屏幕键盘时，约 0.6 秒后显示。用系统自己的按钮或手势收起键盘时，编辑器随之失去焦点，工具栏也离开（面板开着、选中了文字或旋转屏幕时除外）。
- 从面板回到键盘时，工具栏停在原处，等键盘完全升起再交接，不会跟着键盘的中间高度弹跳。
- 平板上编辑器旁边还有列表等内容、两侧合计空出超过 160px 时，工具栏和面板只占编辑器那一栏的宽度。空得更少时当作页边距，工具栏仍和屏幕一样宽。
- 正在写字时点正文旁边的空白，焦点和键盘都不动，工具栏不会闪。所见即所得模式下，正文下方的空白都可以点，点了接着往下写。
- 打开面板的按钮（“＋”、文字样式、表格、表情、转换为）用 `aria-expanded` 表示面板是否打开，粗体这类开关用 `aria-pressed`。
- 自己写工具栏样式时：显示期间 `.fo-dock` 有 `data-open`，离开后元素还保留 320ms，可以给两个方向都做过渡；第一次放好位置之后才有 `data-placed`，位置的过渡写在 `.fo-dock[data-placed]` 上，工具栏就不会从屏幕顶部飞进来。除了往下拖时的位移，默认样式没有动画。按钮排 `.fo-dock-items` 在左、右还有内容时分别有 `data-before`、`data-after`。换场景（如从正文点进代码块）时默认直接换掉整排按钮；给 `.fo-dock-items` 写了 `transition`，旧的一排就多留这么久：离开的那排有 `data-side="before"` 或 `"after"`（在左边还是右边），新的一排从另一侧的 `data-side` 状态开始，所以只要给这两个状态写 `transform`，两排就会一起移动；左右顺序是源码、正文、列表、建议、表格、代码块、选中文字、选中整块。中途又换回来时从当前位置返回。两排都在时 `.fo-dock-bar` 要 `overflow: hidden`；往下拖的距离是 `.fo-dock-bar` 上的 `--fo-pull`。
- 页面顶部或底部有浮在正文上的按钮时，给滚动容器 `.fo-scroller` 设 `scroll-padding`，写明上下各被盖住多少。光标、大纲跳转、查找和按键移动都会让开这两段，长文档、源码和预览也一样；`renderFolio` 看的是它自己的滚动容器，整页滚动时看 `<html>`。
- `table` 打开表格面板；`lineColor`、`wrap`、`lineNumbers`、`copyCode`、`fold` 只对光标所在的代码块有用。
- `heading` 每点一次换一级：一级、二级、三级、正文。要固定的级别用 `h1` `h2` `h3`。
- 选中整块时，`bulleted`、`numbered`（无序、有序列表）等类型按钮对选中的所有块一起生效：列表之间互换时层级不变；已经都是这一种时高亮，再点一次变回正文。只选了图片这类不能转换的块时，这些按钮不出现，粗体、文字样式等改文字的按钮也一样。
- 按钮不会换掉正在用的那一排：点复制块，光标留在原处，副本出现在下面；撤销和重做回到改动的地方，原来选中的文字、单元格里的光标、选中的整块都保持。只有选择块、全选、删除这类本来就改变选中内容的按钮会换场景。
- `painter`（格式刷）先复制格式，选中目标文字后再点一次应用。
- `selectBlock`（选择块）、`selectAll`（全选）和 `turnInto`（转换为）可以放进任何编辑场景；在正文里点 `turnInto`，转换的是光标所在的块。
- 几个相近的名字：`copy` 和 `cut` 把选中的内容放进剪贴板，跨块选区和整块都适用，`http` 页面也能用；`duplicate` 在下方复制出同样的块（按钮名“复制块”）；`copyMarkdown` 把选中的块复制成 Markdown 源码，`copyAll` 是整篇。

#### 自己处理浮出来的面板

面板的位置和开关由编辑器管，外观由样式管。样式做不到的（跟着手指的高亮、按住滑选、从面板里读尺寸）用 `onKeyboardPanel`：

```ts
createEditor(el, {
	keyboardPanels: "popover",
	onKeyboardPanel: {
		// 手指按在某个面板的按钮上，这时还没有面板打开：页面还是它后面将要露出来的样子
		press(name) {},
		// 面板已经放好位置、开始打开。返回的函数在它关闭时调用
		open(panel, finger) {
			return () => {};
		},
	},
});
```

| 参数 | 内容 |
| --- | --- |
| `name` | 哪一个面板，和它的 `data-panel` 一样：`insert` `format` `table` `emoji` `turnInto`。插件的面板只有 `open`，那时 `data-panel` 是 `plugin:名字` |
| `panel` | 面板的元素 `.fo-dock-popover`。加进去的东西要在返回的函数里拿掉 |
| `finger` | 按住按钮打开、还没有松开的手指：`{ id, x, y }`，`id` 是 `pointerId`，接着听 `window` 的 `pointermove` 和 `pointerup` 就能让它滑到面板里。点开的没有 |

- 不写这个选项，面板照常能用，只是没有这些效果；顶替键盘的面板不会通知。
- 现成的一份是[浮岛](../float-glass/README.md#手机工具栏的面板)的 `slidingPanels()`。
- 它和 `skin` 是两回事：`skin` 只放数据，换外观才不会牵动别的。这里要放函数，所以单独一项。

**不弹键盘时**，屏幕底部留一条短的工具栏，看着正文就能直接点：“＋”、待办、查找、复制全文、撤销、重做，最后一个是“回到键盘”。插件的按钮也能放进来，比如[助手的“标记”](../agent/README.md#怎么标)。 “＋”的面板和有键盘时一样，跟着 `keyboardPanels`：`"popover"` 时从这一条上面弹出来，键盘不来；`"keyboard"` 时从底部升起。

- 只在工具栏取代顶部格式工具栏的时候有，也就是窄屏的触屏设备；`compact` 布局、只读、预览里没有。键盘、选中整块的工具栏、侧边面板、审阅的条或打开的卡片出现时让开，等画面停住 0.16 秒再回来，只淡入，不弹跳。
- 点它们不会弹出键盘。撤销和重做滚到被改回来的那一段，光标不过去：光标一去键盘就跟着来了。
- “待办”在上次写字的那一段后面新加一条，键盘随之打开，可以直接写；没写过字就加在最后。“＋”插入的位置也这样算。
- “查找”打开查找面板，关掉以后不带来光标和键盘。
- “复制全文”（`copyAll`）把整篇复制成 Markdown 纯文本，剪贴板里没有 HTML，粘贴到哪里都是源码；复制成功时图标变成对勾 1.2 秒。
- “回到键盘”把光标放回上次写字的那一段，没有就到文末。
- 按钮用 `keyboardToolbar: { rest: [...] }` 换，整条用 `restingToolbar: false` 关掉。
- 它在编辑器里面、贴着编辑器的底边，不是固定在屏幕上：编辑器下面还有别的内容时不会盖住。高度写在根元素的 `--fo-rest` 上，自己放在底部的东西可以用它让开；样式写在 `.fo-rest` 上。

```ts
import { DEFAULT_KEYBOARD_TOOLBAR } from "@yumg/yueditor";

createEditor("#editor", {
	// 只改正文和选中文字的按钮，没写的场景用默认值；可以放自定义按钮
	keyboardToolbar: {
		text: ["h2", "todo", "image", "format", "undo", "redo"],
		selection: [...DEFAULT_KEYBOARD_TOOLBAR.selection, myItem],
	},
	touchZoom: false, // app 里通常不需要缩放页面
});
```

放进 app 或整页使用时：

- 页面加 `<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">`，容器高度用 `100dvh`。`viewport-fit=cover` 让工具栏避开全面屏底部的横条。
- `touchZoom` 只管编辑器内部，页面其他按钮由宿主处理，例如 `html { touch-action: manipulation }`；其他输入框的字号不小于 16px，iOS 才不会放大页面。代码块可以更小：编辑器在时，在 iPhone 和 iPad 上给页面的 `viewport` 加 `maximum-scale=1`，拿掉编辑器时还原；Safari 里仍能双指放大，app 的 WebView 里不能。`touchZoom: true` 时不加。
- iPhone 默认开启“智能标点”，会把连续两个 `-` 变成破折号；空行里输入 `---` 照样变成分割线。
- iOS 键盘上方系统自带的那一条（上一个 / 下一个 / 完成）网页去不掉，工具栏显示在它上面。
- 版本历史盖住整个编辑器，要让返回键先关掉它，用 `versions` 的 `onOpen(close)` 和 `onClose()`，见“版本历史”。
- 插件盖住正文时（画笔）也一样，用 `cover` 的 `onOpen(close)` 和 `onClose()`。`close()` 先关里面开着的面板、取消选中，返回 `false` 表示还没关，返回键要继续接着。

### 主题与语言

主题（`light`、`dark`、`auto` 跟随系统）和语言（`zh`、`en` 或用 `registerLocale` 注册的语言）都能在运行中切换，编辑器的界面、菜单、浮层和加载提示一起变，文档内容不变。

```ts
// 宿主页面有自己的主题、语言开关时：传受控值，并接住编辑器顶栏主题按钮的改动
const editor = createEditor("#editor", {
	theme: page.theme,
	locale: page.locale,
	onThemeChange: (theme) => page.setTheme(theme), // 不传的话，顶栏的主题按钮点了不会变
});
page.onChange(({ theme, locale }) => editor.update({ theme, locale }));

// 只想给初始值、让编辑器自己记住：
createEditor("#editor", { defaultTheme: "dark", storageKey: "post-42" });
```

- `theme` 是受控值：传了它，编辑器只显示这个主题，顶栏的主题按钮通过 `onThemeChange` 告诉你用户想切到哪个，由你更新 `theme`。不需要受控时用 `defaultTheme`，设置了 `storageKey` 时编辑器会把用户的选择存在 localStorage。
- 编辑器顶栏只有主题按钮（顶栏项 `theme`），没有语言按钮；语言由宿主通过 `locale` 决定。
- 同一页面多个编辑器时，每个编辑器的主题和语言互相独立，宿主统一传值即可保持一致。
- 深色下的颜色可以在 `.folio[data-theme="dark"]` 上覆盖 CSS 变量，见“主题与样式”。

### 分包与按需加载

ESM 构建（`@yumg/yueditor`、`@yumg/yueditor/react`）把较重的部分拆成单独的文件。各部分会按下表提前下载，或在首次渲染时下载。

| 部分 | 什么时候下载 | 不会下载的情况 |
| --- | --- | --- |
| 版本控制器（自动保存、IndexedDB） | 挂载后立即开始；此前调用 `saveVersion()` 等方法会等它下载完 | `versions: false` |
| 版本历史面板与对比 | 第一次打开历史时；鼠标移到历史按钮上会提前下载 | 不打开历史 |
| 审阅改动 | 第一次调用 `editor.review.show()`，或在历史里点“逐处恢复”时 | 不用就不下载 |
| 虚拟滚动 | 默认超过 200 块空闲时提前下载，超过 300 块启用 | `virtualize: false`，或始终未达到下载条件 |
| 源码与双栏视图 | 首次进入时下载。默认在模式按钮悬停或聚焦时提前下载，也可配置为空闲提前下载 | 始终未进入源码和双栏模式，且未触发提前下载 |
| 大文档源码编辑器（CodeMirror） | 默认超过 1,000 块时，进入源码或双栏模式会下载，悬停或聚焦模式按钮可提前下载 | `virtualSource: false`，或始终未达到下载条件 |
| 分段预览 | 默认超过 300 块空闲时提前下载。悬停或聚焦预览按钮也可提前下载 | `virtualPreview: false`，或始终未达到下载条件 |
| 插件的侧面板 | 第一次调用 `editor.openSide()`；有插件把按钮放在 `corner` 时，趁空闲提前下载 | 不用就不下载 |
| 查找面板 | 第一次按 `Ctrl/⌘ + F` 或调用 `openFind()` 时 | 不打开就不下载 |
| 表情面板与表情数据 | 第一次点、移动鼠标或聚焦到编辑器里之后，趁空闲下载；用了 `emojiFont` 时连同面板第一屏的字体 | `emojis: false`；只看不动也不下载。浏览器开了省流量时不提前下载字体 |
| 制作贴纸的页面 | 第一次往贴纸里添加图片，或调用 `prepareStickers()` 时 | 没有 `stickers`，或 `edit: false` |
| 裁剪图片的页面 | 第一次点“裁剪和旋转”时 | 不打开就不下载 |
| 键盘工具栏 | 触屏设备上挂载后开始 | 不是触屏设备，或 `keyboardToolbar: false` |

长文档打开时等虚拟滚动的代码到了再显示正文，超过 0.3 秒显示加载提示；下载失败且不超过 1,000 块时完整显示。写着写着才变长的文档先保持原样，准备好后再换过去，正在看的那一行不动。300 块以内每次都完整显示，手机上两三百块会慢，可以用 `virtualize: { after: 60 }` 提前启用。

三个虚拟化选项都接受 `true`（始终启用）、`false`（关闭）、`"auto"`（按默认阈值启用）或配置对象。对象的字段可分别省略。

| 字段 | 含义与默认值 |
| --- | --- |
| `after` | 块数超过此值时启用。`virtualize` 和 `virtualPreview` 默认 300，`virtualSource` 默认 1,000。 |
| `preload` | `"idle"` 在空闲时下载，`"hover"` 在模式按钮悬停或聚焦时下载，`false` 在首次渲染时下载。块视图和预览默认 `"idle"`，源码默认 `"hover"`。空闲预加载也允许在达到启用阈值时通过模式按钮提前下载。块视图的 `"hover"` 按首次渲染处理。 |
| `preloadAfter` | 仅 `"idle"` 使用，块数超过此值时提前下载。块视图默认比 `after` 提前 100 块（最低为 0），源码与预览默认等于 `after`。 |
| `overscan` | `{ before, after }` 以视口高度为单位，默认上方 1 屏、下方 2 屏。适用于块视图和预览，可分别设置两边。 |

```ts
createEditor(element, {
  virtualize: { after: 500, preload: "idle", preloadAfter: 350, overscan: { before: 1, after: 3 } },
  virtualSource: { after: 750, preload: "hover" },
  virtualPreview: { after: 250, preload: false },
});
```

首次下载（不含 React）约 616 KB，gzip 后约 195 KB。单文件版 `folio.standalone.js` 不分包，这些部分都在里面。

**网络慢或下载失败时**：

- 下载在 0.3 秒内完成时不显示任何东西；超过 0.3 秒，在那部分原本出现的位置显示“正在加载版本历史…”；超过 6 秒提示网络较慢，并可以关闭。
- 下载失败显示“版本历史加载失败，请检查网络后重试”，带“重试”和“关闭”。源码视图点关闭会回到所见即所得。
- 编辑区和其他功能始终可用，文档内容不受影响。版本控制器下载失败期间，`saveVersion()` 等方法会 reject。
- 浏览器会记住下载失败的模块，同一地址再导入会直接报错。重试时编辑器给地址加上查询参数，让浏览器重新下载。
- 提示文案在 `lazy` 下，可以用 `messages` 覆盖，例如 `messages: { lazy: { retry: "再试一次" } }`；样式类是 `.fo-load-notice`，颜色跟随主题。

实现细节和检查方法见 [分包、按需加载与加载失败的处理](https://github.com/yumengjh/editor-start/blob/main/docs/design/2026-12-10-code-splitting.md)。

### 同步到服务端

编辑器可以和 `@yumg/yueditor-server`（可嵌入任意后端的文档服务核心）同步。客户端在单独的子路径里，不同步的页面不会下载它：

```ts
import { createEditor } from "@yumg/yueditor";
import { createHttpSync } from "@yumg/yueditor/sync";

const editor = createEditor("#editor", {
	storageKey: "post-42", // 同时保存上次同步的状态，离线编辑刷新后不丢
	sync: createHttpSync({
		url: "/api/yueditor",
		docId: "post-42",
		headers: () => ({ authorization: `Bearer ${getToken()}` }),
	}),
	onSyncStatus: (status) => console.log(status), // connecting / syncing / synced / offline / error
});

await editor.sync?.flush(); // 例如发布前，确认改动都到了服务端
```

- **怎么同步**：停止输入约 1 秒后只推送改过的块；编辑器获得焦点、页面重新可见时和每 30 秒拉取别人改过的块（`pullInterval` 可改，`0` 关闭轮询，宿主有自己的推送通知时调用 `editor.sync.pull()`）。远程修改不算撤销步骤，撤销只撤自己的改动。
- **卡住的请求不会拖住后面的**：手机把 app 放到后台时，可能把正在发的请求冻住，回来又换了网络，就一直等不到回答，后面的同步都排在它后面。所以页面重新可见、网络恢复时，之前没回完的给 2 秒，还没有回答就放弃并重新问；发送的也会重发，服务器认得出是同一份。超过 10 万个字符的发送、文件的上传和下载不放弃，它们可能还在传。
- **冲突**：两边改了同一块时默认保留两个版本，本地的版本作为新块插在服务端版本后面；一边删了另一边改了时保留改过的一边。用 `resolve(conflict, { mine, base })` 按块决定：返回 `"both"`、`"mine"`、`"theirs"`，或者返回一个合并好的块（`id` 不变），用它代替两边。`mine` 是本地的块，本地已删除时没有；`base` 是两边改动之前的块，要打开 `keepBase` 才有，它会多存一份上次同步的正文，适合小文档。`onConflict(conflicts)` 在处理后收到结果，合并的那些 `resolution` 是 `"merged"`。
- **离线**：断网时照常编辑，状态栏显示“离线”，恢复后自动推送。设置了 `storageKey` 时，上次同步的状态存在 IndexedDB，刷新页面后仍能算出哪些块没推送。
- **首次同步**：本地从没同步过而服务端已有这篇文档时，默认用服务端的内容替换本地；`initial: "merge"` 保留本地的块，同一个块两边内容不同时按冲突处理。
- **自己保存文档**：没有用 `storageKey`、由宿主保存文档时，传 `persist: () => Promise<void>`，在里面把当前文档存好。每次拉取、推送之后都会调用，编辑器等它完成才记下同步进度。顺序反过来，应用中途被关掉时，记下的进度会比存好的文档新，下次打开就会把别人的改动当成被这里撤销了。同步进度存在 `kv` 里，不传时有 `storageKey` 用 IndexedDB，否则只在内存里。
- **先看再收**：`accept(changes, { reset, exists, cursor })` 在应用服务端的改动之前调用并等待，抛出错误时文档保持原样，会话变成离线，稍后重试。`reset` 表示 `changes` 是整篇文档，`exists` 为 `false` 表示服务端没有（或不再有）这篇文档，`cursor` 是收下之后的位置。适合在服务端的文档可能被清空、还原时先核对。`changes` 的类型 `RemoteChange` 也从 `@yumg/yueditor/sync` 导出。
- **先存一份再处理冲突**：`beforeSettle(conflicts, blocks)` 在处理冲突之前调用并等待，`blocks` 是整篇文档现在的样子。`resolve` 要放弃本地的版本时，可以先在这里另存一份。等待期间又改过的块这次不处理，下次推送再说；抛出错误时文档不变，稍后重试。所以同一个冲突可能来好几次。
- **换掉发给服务端的内容**：`codec` 是 `{ seal(block, docId), open(block, docId, near?) }`，块推送之前经过 `seal`，收到之后经过 `open`；编辑器和上面这些回调看到的都是原来的块。`near` 是这个块在本地现在的样子。现成的一个是[端到端加密](#端到端加密)。服务端版本不经过 `codec`，不要和 `versions: true` 一起用。
- **分批推送**：改动超过服务端的上限（`info` 里的 `maxPushBytes`、`maxChangesPerPush`）时自动分几次推。每一批各自生效，别的设备可能先看到一部分。
- **状态**：`editor.sync.pending` 为 `true` 表示还没有对齐：有改动等着推送或拉取，或者正在传；断网、出错时也是 `true`。只读用户的改动不推送，不算在内。`editor.sync.cursor` 是不透明的字符串，服务端的文档变了它就会变，只能用来比较是否相同。
- **出错**：`editor.sync.error` 是最近的错误。`HttpError`（也从 `@yumg/yueditor/sync` 导出，带 `status` 和 `code`）表示服务端回答了但不接受，状态是 `"error"`，其中 5xx 和 409 会自动重试；其他错误当作断网，状态是 `"offline"`，过一会儿自动重试。上面的回调抛出的错误也算断网；重试没有用时，给错误对象加上 `permanent: true`，状态就是 `"error"`，不再自动重试。推送被拒之后，单是拉取成功不会变回 `"synced"`，要等下一次推送成功。
- **权限**：服务端只给读权限时不推送，只拉取。鉴权由宿主后端决定，客户端用 `headers` 带上凭证。
- **版本历史**：默认存在浏览器里。服务端开了版本时传 `versions: true`，历史面板改为读写服务端的版本，几台设备看到同一份历史；保存版本前先推送未同步的改动，恢复仍是编辑器里的一个撤销步骤，随后照常同步。

服务端的接入方式、接口和冲突规则见 `@yumg/yueditor-server` 的 README 和[设计文档](https://github.com/yumengjh/editor-start/blob/main/docs/design/2026-12-10-server-core.md)。后端是 Rust 时用 [Rust 版](https://github.com/yumengjh/editor-start/blob/main/packages/server-rs/README.md)，协议相同，还没有服务端版本，多了加密同步要用的大文件接口。

### 同步整个应用

`createHttpSync` 只同步打开着的那一篇。笔记这类应用要让每台设备都有全部内容时，用 `createLibrarySync`：所有条目（笔记、文件夹……）和它们的正文在后台同步，不需要打开编辑器。服务端就是上面那个，不用加接口。

```ts
import { createEditor } from "@yumg/yueditor";
import { createLibrarySync } from "@yumg/yueditor/sync";

const library = createLibrarySync({
	url: "/api/yueditor",
	headers: () => ({ authorization: `Bearer ${getToken()}` }),
	state: syncState, // 同步自己要记住的东西，存在应用的数据库里
	host: {
		items: () => [
			...folders.map(({ id, name }) => ({ id, type: "folder", props: { name } })),
			// 有正文的条目才写 version：正文在这里改过，它就要变
			...notes.map(({ id, folder, updatedAt, revision }) => ({
				id,
				type: "note",
				props: { folder, updatedAt },
				version: revision,
			})),
		],
		put: (item, blocks) => saveItem(item, blocks),
		remove: (ids) => removeItems(ids),
		read: (id) => readBlocks(id),
		save: (id) => saveOpenNote(id),
	},
	onStatus: (status, error) => showStatus(status, error),
});

library.changed(); // 应用自己改了条目或正文之后调用
await library.sync(); // 立即同步一次，例如下拉刷新；没有完成时 reject

// 打开一篇：先调用 open()，再读正文
const opened = library.open(note.id);
const blocks = (await readBlocks(note.id)) ?? [];
const editor = createEditor("#editor", { defaultBlocks: blocks, sync: opened.sync });

// 关掉它
editor.destroy();
opened.close();
```

| `host` 的方法 | 要做什么 |
| --- | --- |
| `items()` | 立即返回现在的全部条目，从内存里取。`props` 里不用写能从正文算出来的东西 |
| `put(item, blocks?)` | 别处新增或改了条目，给了 `blocks` 时连正文一起。**函数返回时 `items()` 里就要是新的**，返回的 Promise 等保存好再完成 |
| `remove(ids)` | 别处删掉了这些条目，连同正文删除。要求和 `put` 一样 |
| `read(id)` | 读出一篇正文，没有时返回 `null` |
| `save(id)` | 可选。这篇正开着，立即把编辑器里写的存好，和上面的 `persist` 是同一个用途 |
| `conflict(id, blocks, changed)` | 可选，配合 `conflicts: "copy"`，见下面 |

`put`、`remove`、`save` 保存失败时要 reject：同步会停下，重新创建后再继续，因为接着记进度就和实际存的对不上了。这时**不要把 `put` 过的条目从 `items()` 里收回**：它会被当成在这里删掉或改回去的，服务端和别的设备也跟着变。

`state` 是 `{ get, set, delete }` 三个异步方法，按键存取，按调用的先后生效。值里有 `Map` 和 `Set`，要用 IndexedDB 这类能存结构化克隆的地方，不能转成 JSON。每个服务端、每个用户各用一份，最好和条目放在同一个数据库里，要丢就一起丢。

- **打开着的文档**：从 `open(id)` 到 `close()`，别处的改动直接进编辑器，不经过 `host.put`，所以要先 `open` 再读正文，否则中间到的改动会漏掉。`opened.sync` 每次渲染传同一个对象。
- **频率**：没有变化时，检查一次只有一个请求。间隔、推送延迟用 `pullInterval`、`pushDelay` 设置，含义和 `createHttpSync` 相同。自己调 `sync()` 时，已经等了 10 秒以上的请求先放弃，不让用户陪着等。
- **两边都改了**：`props` 逐个字段合并，只有一边改过的字段取那一边；同一个字段两边都改时，默认取 `updatedAt` 较晚的一边，用 `mineWins(mine, theirs)` 可以换成别的规则。正文按块合并，同一块两边都改时两个都保留。
- **合并一个字段**：字段是列表这类能合起来的值时，用 `combine(name, base, mine, theirs)` 返回合并后的值，`base` 是两边改动之前的。返回 `undefined` 的字段照旧由 `mineWins` 决定留哪一边，所以只写要合并的字段就行。
- **留冲突副本**：`conflicts: "copy"` 时，同一块两边都改了，不把两个都留在这篇里。先调用 `host.conflict(id, blocks, changed)`，由应用把 `blocks`（这里的整篇）另存成一个新条目，然后冲突的块取服务端的，只有一边改过的块照常合并。`changed` 是两边都改过的那几块在这里的样子。存不下就 reject，这篇先不动，稍后再来。这篇正开着时可能连着来几次，可以接着写进上一个副本。一边删了、另一边改了时仍然保留改过的，不留副本；没有写 `host.conflict` 时和默认的 `"merge"` 一样。
- **几类东西分开同步**：同一个服务端上可以有几个 `createLibrarySync`，用 `name` 区分，例如笔记用默认的，贴纸用 `"stickers"`。停掉其中一个，不会被当成把那一类全删了。它们可以共用 `state`。`name` 就是服务端那篇索引文档的名字，默认 `"index"`，不能用 `"vault"`；一个条目不能从一类换到另一类。
- **删除**：在一边删掉的条目，别处也会删掉，正文在服务端清空。一边删了、另一边同时改过（正文或属性）时，条目和全部正文都留下，在删掉它的设备上重新出现。
- **服务端丢了数据**：离开太久，或者服务端的数据丢了，不会因为那边没有就删掉这里的，而是重新合并、补上去。
- **服务端还原了备份**：之后每台设备都要清空 `state`，重新创建 `createLibrarySync`。不这样做，这里的东西也不会消失，但有的设备发现不了服务端变过，会一直和别处不一样，也不报错。从头同步时，备份之后改过的块新旧都会留下，可能有好几份，备份之后删掉的条目会回来。
- **第一次同步**：服务端和本地都有内容时合并，不会用一边盖掉另一边。
- **中断**：断网时照常使用，恢复后自动补上。应用随时可能被系统结束，所以总是先存好内容再记下进度，下次启动接着做。
- **一篇被拒绝**：例如某个块超过大小上限，只有这一篇停下，`status` 是 `"error"`，其他的照常同步。这篇再有改动，或者调用 `sync()` 时重试。`read`、`conflict` 和 `codec` 抛出的错误带 `permanent: true` 时也只停那一篇；不带时当作断网，全部先停下，稍后再试。

限制：

- 条目 `id` 不超过 128 个字符，`type` 不超过 64 个，`props` 是 JSON，没有的字段不要写。
- 服务端的文档名里没有用户：索引在每个用户那里都叫 `index`，正文的名字以条目 `id` 开头。**多个用户共用一个服务端时，要由服务端按用户分开**：Rust 版实现 `HttpHost::document`；TypeScript 核心在把请求交给处理器之前改写地址里的 `docId`。
- 只同步条目和块。图片、附件如果存在别处，块里只有地址，文件要由应用自己传。

### 端到端加密

`createHttpSync` 和 `createLibrarySync` 都可以加密：内容在设备上封好再发出去，服务端拿不到密码和密钥。

```ts
import {
	createLibrarySync,
	createVault,
	createVaultCodec,
	hasVault,
	openVault,
	VaultError,
} from "@yumg/yueditor/sync";

const server = {
	url: "/api/yueditor",
	headers: () => ({ authorization: `Bearer ${getToken()}` }),
};

// 第一次连接：服务端已经有密码就用它打开，没有就设一个
async function connect(password: string) {
	const open = (await hasVault(server)) ? openVault : createVault;
	try {
		await saveKeys(await open(server, password)); // 存进 IndexedDB，以后不用再输密码
	} catch (error) {
		if (error instanceof VaultError) showProblem(error.code);
		else throw error;
	}
}

const library = createLibrarySync({
	...server,
	codec: createVaultCodec({ ...server, keys }), // keys 是 saveKeys 存下的那份
	state: syncState,
	host,
});
```

| 函数 | 作用 |
| --- | --- |
| `hasVault(server)` | 这个用户在服务端设过密码没有 |
| `createVault(server, password)` | 设密码，返回密钥 |
| `openVault(server, password)` | 用密码取回同一份密钥 |
| `changeVaultPassword(server, password, next)` | 换密码。内容不用重传，已经连接的设备不受影响，下次重新连接时才要新密码 |
| `wrapKeysForAgent(server, password, agentKey)` | 让 AI agent 通过服务端读内容：把内容用的两个密钥用 agent 的密钥包起来，返回 base64，交给服务端保存。`agentKey` 由应用生成，至少 40 个随机字符；服务端只存它的 SHA-256，平时打不开。主密钥不给出来。服务端那一半见 [`yueditor-mcp`](../mcp-rs/README.md) |
| `createVaultCodec({ ...server, keys })` | 传给 `codec`。`server` 和别处一样，是 `url`、`headers` 和可选的 `fetch` |

| `VaultError` 的 `code` | 含义 |
| --- | --- |
| `password` | 密码不对 |
| `missing` | 服务端还没有密码（`openVault`、`changeVaultPassword`） |
| `exists` | 另一台设备抢先设了密码，改用 `openVault`；换密码时表示别处刚刚换过 |
| `damaged` | 收到的内容打不开：用别的密钥封的、没有加密、被换了位置，或者浏览器太旧 |

- **忘了密码，服务端的内容就打不开了**，没有别的办法找回，设密码时要告诉用户。设备上的内容不加密，不受影响：换一个空的服务端用户，可以重新传一遍。
- **密码要长**：服务端的管理员可以离线猜密码。编辑器不检查长度，最好由应用随机生成一个，让用户抄下来。
- **密钥**有两个，都是不能导出的 `CryptoKey`：可以存进 IndexedDB，不能转成 JSON，也读不出内容。换密码不换密钥，所以怀疑密钥或旧密码泄露时，换密码不够，要换一个空的用户重新传。
- **服务端要有大文件接口**，现在只有 [Rust 版](https://github.com/yumengjh/editor-start/blob/main/packages/server-rs/README.md#大文件)有。连接之前先看 `GET /docs/index/info` 的回答里 `features.blobs` 是不是 `true`：没有时，短的内容照样能同步，带图片的和很长的块会失败。
- **从空的开始**：服务端已经有没加密的内容时会报 `damaged`，不会混着用。给已有的应用打开加密，要换一个空的用户，`state` 也用新的一份。
- **环境**：页面要在 HTTPS 或 `localhost` 上。内容会先压缩，需要 Chrome 80、Safari 16.4、Firefox 113 或更新的版本。
- **大文件**：块里超过 32K 个字符的字符串（图片、附件的 data URL）单独存放，特别长的块也是。同一张图片在服务端只存一份；只改了图片的宽度时，不会重新传，也不会重新下载。`uploadImage` 传到别处的图片，加密的只是地址，文件本身没有加密。服务端丢了文件时，错误是 `code` 为 `"blob-missing"` 的 `HttpError`；`"storage"` 表示服务端接的 S3 出了问题。

服务端仍然看得到：有多少篇文档、每篇有几块和它们的顺序、每块大约多大、什么时候改的、哪些块用了同一个大文件，还有文档和块的编号。条目的 `id` 也在里面，所以要用随机的，不要带上标题。服务端可以不给新内容，或者给回旧的，但不能伪造内容，也不能把一块换到别处。做法见[设计文档](https://github.com/yumengjh/editor-start/blob/main/docs/design/2026-12-24-encrypted-sync.md)。

### 同步版本历史

内容加密，或者服务端没有版本功能时，用 `createVersionSync` 把存在本地的版本同步到别的设备。版本总是加密的，密钥就是上一节的 `keys`。一次只同步一篇文档，没有人看的历史不会下载。

```ts
import { createEditor, type VersionChanges, type VersionEvent } from "@yumg/yueditor";
import { createVersionSync } from "@yumg/yueditor/sync";

// 告诉打开着的历史面板：版本变了
let tell: ((event: VersionEvent) => void) | undefined;
const changes: VersionChanges = (listener) => {
	tell = listener;
	return () => {
		tell = undefined;
	};
};

const versionSync = createVersionSync({
	...server,
	keys,
	store, // 和编辑器的 versions.store 是同一个数据库
	state: syncState, // 可以和 createLibrarySync 共用
	read: (docId) => readBlocks(docId),
	onChange: (docId, event) => {
		if (docId === note.id) tell?.(event);
	},
});

createEditor("#editor", {
	defaultBlocks: blocks,
	versions: {
		store,
		docId: note.id,
		changes,
		onOpen: () => void versionSync.sync(note.id).catch(showError),
	},
});

await versionSync.erase(removed.id); // 这篇文档彻底删除了
```

- **`sync(docId)`** 两边都同步：推送这里的，取回别处的。在这里存了、改了、删了版本之后调用，打开历史面板时也调用，新到的版本通过 `changes` 直接出现在面板里。
- **怎么知道存了新版本**：给编辑器的 `store` 包一层，`mode` 是 `"readwrite"` 的事务完成后，记下这篇要同步。传给 `createVersionSync` 的要用没有包过的，否则它写入取回的版本，又会引起下一次同步。
- **`erase(docId)`** 清空服务端的版本，在文档彻底删除后调用，要先从 `store` 里删掉它的版本。别的设备下次同步这篇时，它们的版本也会删掉。
- **删除会传到别处**，自动清理掉的旧版本也一样。所以 `store` 和 `state` 要放在同一个数据库里，要丢就一起丢：只丢了 `store`，会被当成把版本全删了。
- **`read(docId)`** 返回文档现在的正文，可以不写。旧版本里的图片多半现在还在用，有了它就不用再下载一遍。
- 名称、备注和“保留”分别合并，同一项两边都改过时，取后同步的那台设备的。
- `sync()`、`erase()` 失败时 reject，不会自动重试，什么时候再试由应用决定。同一篇的几次调用排队进行。不用时调用 `destroy()`。

### 服务端渲染与加载状态

编辑器的加载分两段，分别由宿主和编辑器负责：

- **下载编辑器本身的 JS 和 CSS**：这时编辑器的代码还不在页面上，只能由宿主显示骨架或提示，例如给容器放一段占位内容，或者用 `React.lazy(() => import("./PostEditor"))` 配合 `Suspense` 的 `fallback`。想要动画，用 [`@yumg/yueloading`](../loading/README.md) 的 `beginLoading`，它只有约 4 KB，可以先到。
- **代码到了以后**：`<FolioEditor />` 第一次渲染只输出一个占位容器，挂载到浏览器后才创建编辑器；设置了 `storageKey` 时，从 IndexedDB 读草稿期间也显示这个占位。占位默认在 0.3 秒后显示一个转圈和“正在加载编辑器…”，用 `fallback` 换成自己的内容（演示站换成了纯文字，所以那里看不到转圈），`fallback={null}` 什么也不显示；插件可以换掉这两种，见[加载时的画面](#加载时的画面)。占位按 `layout` 预留高度，`compact` 评论框挂载前后高度基本一致，页面不会跳动。之后按需下载的部分由上一节的提示负责。

服务端渲染（Next.js、TanStack Start 等）时，组件在服务端只输出这个占位，不渲染正文，也不访问 `window`，所以不需要包一层 `lazy` 或 `ClientOnly`。需要把正文输出给搜索引擎时，在服务端用核心生成 HTML：

```ts
import { parseMarkdown, serializeHtml } from "@yumg/yueditor/core";
const html = serializeHtml(parseMarkdown(post.body));
```

`createEditor()` 是浏览器 API，调用时同步挂载，没有占位阶段，在服务端不要调用。

### 只读渲染器

文章页、评论列表、分享页只需要展示文档时，用只读渲染器，不加载编辑器。它有三个入口：`@yumg/yueditor/render`（不依赖框架）、`@yumg/yueditor/render-react`（`<FolioView />`）和 `@yumg/yueditor/render-vue`（Vue 组件，不需要 React）。

```ts
import { renderDocument } from "@yumg/yueditor/render";
import "@yumg/yueditor/render.css";

const view = renderDocument(document.querySelector("#post")!, {
  markdown: post.body,
  scroller: "window",
});
view.getOutline(); // [{ id, level, text }, …]
view.scrollToHeading(2); // 大纲下标或标题的 id
view.update({ theme: "dark" }); // 只改传入的项；传 markdown 或 blocks 会替换内容
view.destroy();
```

```tsx
import { FolioView, type FolioViewHandle } from "@yumg/yueditor/render-react";

const ref = useRef<FolioViewHandle>(null);
<FolioView ref={ref} markdown={post.body} scroller="window" />;
```

Vue 里写 `<FolioView :markdown="body" scroller="window" @ready="onReady" />`，组件通过模板 ref 暴露同样的方法。

选项（React 和 Vue 的 props 与之对应）：

| 选项 | 说明 |
| --- | --- |
| `markdown` / `blocks` | 文档内容，二选一。Markdown 解析出的块使用按位置编号的 id（`m0`、`m1`…），服务端和浏览器一致 |
| `theme` | `"light"`、`"dark"` 或 `"auto"`（默认，跟随系统），写在根元素的 `data-theme` 上 |
| `className` | 加在根元素 `.folio-view` 上的类名 |
| `highlight` | 代码高亮，默认 `true`。文档里有代码块时才下载高亮代码 |
| `codeBlock` | 代码块（见“代码块”）：`wrap`、`lineNumbers` 与编辑器相同，应取同样的值；`tools: false` 不要右上角的换行、复制和折叠按钮，这时折叠的块也全部显示，因为没有办法展开。按钮的文字按页面的 `lang` 用中文或英文 |
| `virtualize` | 分段渲染，取值与编辑器的 `virtualPreview` 相同，默认超过 300 块时开启，只把视口附近的段放进 DOM。分段渲染的代码按需下载，短文档不下载。`preload: "idle"` 在空闲时提前下载；渲染器没有模式按钮，`"hover"` 等同 `false`。`overscan` 以屏为单位 |
| `images` | 点图片（或按 `Enter`）看大图，默认 `true`：缩放、左右翻看文档里的其他图片、存储，手势和按键与编辑器相同，不能裁剪。代码在指针移到图片上时才下载。`false` 关闭；也可以在自己的点击监听里调用 `preventDefault()` 接管某一张，监听要加在捕获阶段。传对象时与编辑器的 `images` 相同：`saveFile`、`onOpen`、`onClose`。按钮的文字按页面的 `lang` 用中文或英文 |
| `links` | 链接属性，默认 `{ target: "_blank", rel: "noreferrer noopener" }`；`false` 保留原样 |
| `typography` | 中英文混排，取值与编辑器相同，默认 `true` |
| `paragraphIndent` | 缩进的段落：`"first"` 只缩第一行，`"all"` 整段，默认 `"first"` |
| `font` | 正文字体，内置六种之一的名字，与编辑器的 `settings.font` 相同；别的字体用 `className` 设 `font-family` |
| `headingWeight` | 标题多粗，`300` `400` `500` `700`，与编辑器的 `settings.headingWeight` 相同，默认 `700`。标题里单独设过字重的字不受影响 |
| `emojiFont` | emoji 用的字体名，与编辑器相同，默认用设备自带的 |
| `locale` | 块自己写的字和日期用什么语言，`"zh"` 或 `"en"`，也写在根元素的 `lang` 上。默认看外面的 `lang`；服务端看不到，默认 `"en"`，所以两边都写上 |
| `page` | `true`：宽度和四周的留白与编辑器的一页相同，给整页就是这篇文档的地方用。默认 `false`，和所在的容器一样宽 |
| `scroller` | 谁来滚动：默认 `"self"`，渲染器的根元素自己滚动，需要给父元素一个高度；`"window"` 跟随整页滚动，适合文章页；也可以传一个祖先元素。三种方式都支持分段渲染 |
| `onReady` | 第一屏内容出现后调用一次，参数是同一组方法 |

用 `defineBlock` 注册的自定义块输出它的 `toView`，没有就用 `toHtml`。插件的块先登记：`installPlugin(timetableReader)`（从 `@yumg/yuetimetable/reader` 导入，待办是 `@yumg/yuetodo/reader` 的 `todoReader`，画板是 `@yumg/yueboard/reader` 的 `boardReader()`，画在文字上的笔迹是同一处的 `pageInkReader`，公式是 `@yumg/yuemath/reader` 的 `mathReader`，图表是 `@yumg/yuemermaid/reader` 的 `mermaidReader`，页面背景是 `@yumg/yuepaper/reader` 的 `paperReader`），再引入它们的样式；这几个入口没有编辑用的代码。数据坏掉、画不出来的块只空出它自己的位置，错误写在控制台。内置块的属性在生成 HTML 前会先校验：标题级别只取 1–6，提示框类型和表格对齐只取内置值，表格的合并范围不超出表格，单元格背景只取十六进制颜色，链接和图片地址过滤 `javascript:` 等协议（包括夹带空白和控制字符的写法），`data:` 只允许图片，以及浏览器只会下载、不会打开的附件。自定义块的 `toHtml`、`toView` 和自定义按钮的图标由注册方自己负责转义，渲染器不会再处理。

样子和编辑器里一致，不只是颜色：提示框前面有图标，待办的勾选框、缩进、行距和编辑器里在同一个位置，做完的只有它自己的文字变灰、划线，下面的步骤不受影响，长的文字换行后对着上一行的字；列表的行距、缩进、每一层的圆点也相同，中间盖着贴纸或笔迹时，缩进和编号照样接着，附件是整行的卡片，整块都能点，比正文窄的图片居中。待办和它后面的项目符号各是一个列表。

**服务端渲染**：`<FolioView>` 在服务端输出正文。虚拟化启用时，它先输出若干段，并用估算高度的占位元素代表其余内容。浏览器接管视口内的服务端段。高亮器在浏览器按需下载。若需要在 React 服务端 HTML 中生成高亮，可先 `await loadHighlighter()`（从 `render-react` 导入），否则浏览器会在接管时补上高亮。

原生渲染从 `@yumg/yueditor/render-server` 导入 `renderToHtml`。设置 `shell: true`，将返回的 `.html` 写入容器，然后在浏览器中用相同的内容和虚拟化设置调用 `renderDocument`（从 `@yumg/yueditor/render` 导入）。服务端入口同步生成高亮，段键与客户端一致。

后端是 Rust 的，用 [`yueditor-render`](../render-rs/README.md)：同一份渲染代码，直接得到带样式的一整页，不需要 Node。

```ts
import { renderToHtml } from "@yumg/yueditor/render-server";

const { html } = renderToHtml({ markdown }, { shell: true, scroller: "window" });
```

### 只读渲染器样式

在应用入口导入 `@yumg/yueditor/render.css`。通过静态文件部署时，用 `<link rel="stylesheet" href="/folio/render.css">` 加载库产物。样式作用于 `.folio-view` 根元素及其 `.fo-preview` 正文。

根元素的 `data-theme` 可选 `light`、`dark` 和 `auto`，默认的 `auto` 跟随系统主题。在根元素上可以覆盖 `--fo-bg`、`--fo-text`、`--fo-primary`、`--fo-border` 和 `--fo-font-sans` 等变量。使用 `data-font="serif"` 时，正文采用 `--fo-font-serif`，代码继续采用 `--fo-font-mono`。行内代码的颜色和正文相同，想突出时设置 `--fo-inline-code`。代码块的颜色是 `--fo-code-block-bg`、`--fo-tk-*` 和 `--fo-line-*`。

```css
.folio-view.article-body {
  --fo-primary: #005eb8;
  max-width: 46rem;
  margin-inline: auto;
}
```

宿主通过容器的 CSS 控制正文宽度。编辑器继续引入自包含的 `@yumg/yueditor/style.css`。

## 注意事项

接入时容易出问题的地方集中在这里，细节见前面各节。

**引入与部署**

- `style.css` 要自己导入，JS 不会自动带上；漏了它编辑器没有样式。
- 原生页面和 Vue 页面也要安装 `react`、`react-dom`：完整编辑器内部用 React 渲染，详见“关于 React 运行时”。页面里完全不能有 React 时用“模块化入口”或只读渲染器。
- 按需加载的部分是 `dist` 里带哈希的文件，主文件用相对路径导入它们。用 Vite、webpack 等构建工具时它们会自动打包进去；自己托管 `dist` 时要整个目录一起发布，不要只拷 `index.js`，否则版本历史、源码视图这些功能会显示加载失败。不想管这些文件时用单文件版 `folio.standalone.js`。
- `layout: "page"` 要给容器一个高度，否则编辑器只有最小高度 18rem。

**配置**

- `theme` 是受控值，传了就要同时传 `onThemeChange`，否则顶栏的主题按钮点了不会变；只要初始值时用 `defaultTheme`。
- `value` 是受控 Markdown，每次修改都要生成整篇文本。长文档用 `defaultValue`，在 `onChange` 里防抖后调用 `getMarkdown()`。
- `storageKey` 在同一个域名下要每篇文档唯一，两个编辑器用同一个键会互相覆盖草稿和版本。数据只在当前浏览器里，不能代替服务端保存；要换地方存见[存储](#存储)。
- 图片和附件默认转成 data URL 存进文档，图片虽然会先压缩，多了仍会让文档和版本变得很大。正式使用时提供 `uploadImage` 和 `uploadFile`，返回上传后的地址。
- 上传完成前，图片和附件的地址是空的。发布前用 `editor.isUploading()` 确认已经传完。
- `confirm` 默认用 `window.confirm`，在不允许弹窗的环境（如部分嵌入式 WebView）里要换成自己的对话框。

**内容**

- 下划线、颜色、字号、字重在 Markdown 里保存为 `<u>`、`<span style>`。在别处渲染这份 Markdown 时，渲染器要允许内联 HTML，清洗白名单要放行 `u` 和 `span` 的 `style`，否则文字还在，格式会丢。图片的宽度和对齐写成 `<img width>` 和 `<p align>`，附件写成 `<a download>`；`getHTML()` 里图片的宽度和对齐在 `figure`、`img` 的 `style` 上。用 data URL 存图片时，还要放行 `data:image/`。
- 粘贴的内容会转换成编辑器自己的块，原网页的样式和脚本不会进入文档；图片仍指向原网站的地址，对方删除或禁止外链后就显示不出来，需要长期保存时重新上传。
- `getHTML()` 会转义文字、把 `javascript:` 这类链接换成 `#`，但它在浏览器里生成，用户可以绕过。存到服务端或展示给其他人之前，仍要在服务端按自己的白名单清洗。

**服务端渲染**

- 编辑器只在浏览器里运行。React 的 `<FolioEditor />` 可以直接放进 Next.js、TanStack Start 等服务端渲染的页面：服务端只输出占位，不访问 `window`，不需要包 `ClientOnly`。
- `createEditor()` 只能在浏览器里调用。Nuxt 等框架里放进 `onMounted` 这类只在客户端执行的钩子（上面的 Vue 包装组件就是这样写的），不要在 `setup` 里直接调用。
- 服务端拿不到编辑器渲染的正文。需要给搜索引擎或首屏输出正文时，用 `@yumg/yueditor/core` 的 `serializeHtml(parseMarkdown(markdown))` 生成 HTML。

**同步**

- 加密同步要用 `crypto.subtle`，浏览器只在安全上下文里提供：HTTPS，或 `localhost`。用局域网 IP 的 http 地址打开时加密同步不可用。块的哈希不受影响，见[版本历史](#版本历史)。
- 没传 `versions: true` 时版本历史只在这台浏览器里，另一台设备看不到。传了之后历史面板需要连上服务端才能用，离线时打不开版本。要离线也能看，或者内容加密时，用 `createVersionSync`，见“同步版本历史”。
- 加密同步的密码忘了就找不回来，服务端的内容也打不开了。
- 自己保存文档的应用要传 `persist`，用 `createLibrarySync` 时实现 `save`，否则中途被关掉时可能把别人的改动撤销。

**按需加载**

- 下载失败后，编辑器给模块地址加上查询参数重新下载。这个做法在 Chrome 里验证过；Safari 的错误信息里没有模块地址，重试可能不成功，这时刷新页面即可。
- 网络慢和下载失败的提示由编辑器显示；下载编辑器本身那一段，编辑器的代码还没到，提示由宿主负责，见上一节。

## 实例方法（`FolioAPI`）

React 中通过 `ref` 获取，原生用法由 `createEditor` 返回（另有 `update` 和 `destroy`）。

| 方法 | 说明 |
| --- | --- |
| `getMarkdown()` / `setMarkdown(md, { history? })` | 读写 Markdown。`getMarkdown()` 按需拼接全文，复用未改动且列表上下文相同的块文本。生成结果缓存到下次修改。`history: false` 同时清空撤销栈 |
| `getBlocks()` / `setBlocks(blocks)` | 读写块数组 |
| `floats(block)` | 这个块是不是盖在文字上、不占地方（盖着的贴纸、笔迹）。它不算在前后两块之间，数“下面有几个步骤”这类事要跳过它 |
| `storage`、`storageKey` | 插件存东西的地方，和这是哪一篇，见[存储](#存储) |
| `use(name)` | 找会做某件事的插件，见[插件之间互相帮忙](#插件之间互相帮忙) |
| `getHTML()` / `getTitle()` | 导出 HTML / 文档标题（第一个标题或第一行） |
| `isUploading()` | 是否还有图片或附件没存完；发布前检查 |
| `getMode()` / `setMode()`（换过去还在原来的地方）、`getTheme()` / `setTheme()`、`getSettings()` / `setSettings()` | 视图状态 |
| `focus("start" \| "end")`、`undo()`、`redo()` | 编辑 |
| `insertBlock(type, props?)`、`setBlockType(type, props?)`、`toggleMark("bold")` | 和工具栏按钮相同的操作；`toggleMark` 接受 `bold` `italic` `underline` `strike` `code`，选中整块时改这些块的全部文字 |
| `newDocument()` | 换成一篇空的，和“文件 → 新建文档”一样先问（走 `confirm`），撤销也从这里重新开始 |
| `download("md" \| "html")`、`openImport()`、`openHelp()` | 文件与帮助 |
| `storeImage(file)` | 按宿主的办法（`uploadImage`）存一张图片，没有设就压缩后放进文档里；得到图片块要的 `src`。给自己存图片的插件用，存的时候 `isUploading()` 为 `true` |
| `getPictures(block)` | 一个块里有哪些图片的地址，不管是哪种块，见[块里的图片](#块里的图片) |
| `replacePicture(from, to)` | 把文档里所有地址为 `from` 的图片换成 `to`。不算一步撤销，撤销和重做的记录里也一起换 |
| `copy({ format?, ids? })` | 复制整篇，或 `ids` 里的块。`format`：`"rich"`（默认，带格式，同时有编辑器的块、HTML 和不带符号的文字）、`"markdown"`（源码）、`"text"`（只有文字）。返回有没有成功的 Promise。要在处理点击时调用；`http` 页面和只读时也能用 |
| `getFile("md" \| "html")` | 和 `download` 相同的文件（`File`），交给宿主自己分享或保存。手机 app 的网页里不能下载，用这个 |
| `getShortcuts()` | 帮助里列出的快捷键，自己画快捷键列表用：`[{ id, title, items: [{ keys, label }] }]`，按当前语言和系统，只列出有效的，包含插件的。没有打开编辑器时，用同样的选项调用 `listShortcuts(options)` |
| `getStats()`、`subscribeStats(listener)` | 自己画字数统计用。`{ words, chars, minutes, selected }`：`selected` 是选中部分的 `{ words, chars, blocks }`，没有选中时为 `null`；一个块里、跨块、整块、源码和预览里的选择都算。订阅时先调用一次，之后写字或改变选择时在空闲时调用；返回取消函数 |
| `getBlock(id)`、`getTargets()` | 按 id 取一个块；选中的块，没有选中时是光标所在（或刚离开）的块 |
| `updateBlocks(ids, change)` | 修改几个块，算一个撤销步骤，光标和键盘不动。`change` 是 `{ type?, props?, content? }`，props 是合并，`undefined` 去掉一项；也可以是函数，收到每个块，返回它的改动或 `null` |
| `scrollToBlock(id, align?)` | 滚动到一个块，隐藏着的先显示出来。`"center"`（默认）停在中间，`"start"` 停在最上面；源码和预览里总是停在最上面 |
| `getPlace()` | 读到哪里：`{ block, part }`，最上面是哪一块、它的几分之几已经过去；一块算到下一块的顶部为止，中间的空白归上一块。在最开头时是 `null`。四种视图都有。可以存起来，换了宽度的屏幕上还是同一处 |
| `goToPlace(place)` | 去那里，不动光标，不弹出键盘。插件在 `setup` 里调用，文档一打开就在那里，不会先看到开头。之后 5 秒内，晚到的图片改变了版面，会重新对准；有人按键、点按、滚动，或调用 `scrollToBlock`，就不再管。那一块不在了返回 `false`。要记住进度，用现成的[续读插件](../place/README.md) |
| `subscribeOutline(listener)` | 自己画目录用。`listener({ headings, current })`：所有标题（`id`、`level`、`text`）和正在看的是哪一个；订阅时先调用一次，之后标题改变、滚动到另一节时再调用；返回取消函数。四种视图都有。跳过去用 `scrollToBlock(id, "start")`：之后 `current` 一直是这个标题，直到有人滚动、点按或按键，靠近文末滚不到顶上的也对。现成的见[目录插件](../outline/README.md) |
| `openPanel(name, { anchor?, blockIds?, data? })`、`closePanel()` | 打开 / 关闭插件的面板（见“插件”） |
| `openMenu({ anchor, label, items, onClose? })` | 在一个按钮旁打开菜单，样子和编辑器自己的一样，返回关闭它的函数，见[菜单](#菜单) |
| `setHidden(owner, ids)`、`isHidden(id)` | 不显示一些块，文档不变（见“隐藏块”） |
| `refresh()` | 文档以外的东西变了，让插槽和按钮重新算一次 |
| `openSide(panel)`、`closeSide()`、`getSide()` | 正文旁边一直开着的面板，见[一直开着的侧面板](#一直开着的侧面板) |
| `setRoom(owner, { left?, right? } \| null)`、`subscribeRoom(listener)` | 正文两边留出地方，见[正文两边的位置](#正文两边的位置) |
| `layer` | 编辑器外面、盖在整页上面的元素，带着编辑器的主题、外观和字体。放抽屉这类东西，用完自己拿掉；菜单也在里面，`z-index` 从 50 起 |
| `openCover(cover)`、`closeCover()`、`getCover()` | 插件暂时接管整页，见[盖住正文](#盖住正文) |
| `measure({ blocks?, around?, width? })` | 在看不见的地方按正文宽度（或 `width`）排一遍，返回每个字、每张图在哪（`PageLayout`）：`find` 几个字的位置，`fit` 在旁边、某个角（`side: "top right"`）或正中（`"center"`）找空地方，放不到要的那一边时带 `missed`，`covers` 会压住什么，`map` 一张文字版的地图。单位是正文宽度的百分之几。`around` 只量这几块前后 |
| `suggestNow()` | 不等停笔，马上问一次，给按钮用 |
| `suggestWith(suggester)` | 停笔时在光标后面用浅色字给出后面的话，见[接着写的建议](#接着写的建议) |
| `getRange()`、`placeAt(x, y)`、`annotate(owner, list)`、`pick(picking)` | 选中了哪里、某一点是哪里、在文字上和旁边显示东西、只指不写，见[在文字旁边显示东西](#在文字旁边显示东西) |
| `isReadOnly()`、`locale`、`t(key, vars?)` | 是否只读、语言、翻译 |
| `openFind()` | 打开查找面板，和 Ctrl/⌘F 相同，焦点进入输入框。手机没有快捷键，宿主可以放一个自己的按钮。只在所见即所得和分栏模式下有效；`shortcuts: false` 时也能用 |
| `selectAll()` | 选中整篇的所有块，和连按两次 `Ctrl/⌘ + A` 相同；键盘会收起，手机上工具栏换成复制、删除等。只在所见即所得和分栏模式下有效，只读时不起作用 |
| `cropImage(src, cut)` | 裁剪、转、翻一张图片，返回新的 `File`，不改文档。`cut` 写留下的那一块（`left` `top` `width` `height`，百分比）、`ratio`、`turn`、`flip`。失败的错误带 `reason`：`fixed`（动图、SVG）、`unreadable`（读不到）、`cut`（没有裁成，`message` 里是原因） |
| `stickers` | 你给的贴纸选项，没给是 `undefined` |
| `hasVersions`、`getVersion(id)` | 有没有开版本历史；一个版本当时的块，不存在时为 `undefined` |
| `saveVersion(name?)`、`listVersions()`、`openHistory()`、`restoreVersion(id)` | 版本历史：保存版本（可命名）、列出版本（新的在前）、打开历史面板、恢复版本（算一个撤销步骤；文档已经和这个版本相同时返回 `false`）。关闭了版本历史时，异步方法都会 reject |
| `updateVersion(id, { name?, note?, pinned? })`、`deleteVersion(id)`、`exportVersion(id)` | 管理版本：命名、备注、保留（空字符串清除名称或备注；返回更新后的版本，不存在时为 `undefined`），删除任意版本，把版本导出为 Markdown 文本 |
| `review` | 把提议的改动显示在正文里，一处一处接受或拒绝，见[审阅改动](#审阅改动) |
| `subscribe(listener)` | 监听文档变化，`listener(change)` 的参数与 `onChange` 相同；返回取消函数 |
| `store` | 底层 `EditorStore`，需要更细的控制时使用 |

### 文档变化

`onChange(change, editor)` 和 `subscribe(listener)` 收到的 `change`：

| 字段 | 说明 |
| --- | --- |
| `revision` | 修改后的版本号，每次修改加一 |
| `origin` | `edit`：在编辑器里输入或执行命令；`undo` / `redo`；`source`：在源码模式里输入；`load`：文档被外部替换（`value`、`setMarkdown`、`setBlocks`、导入、新建） |
| `blockIds` | 被修改、插入、删除或移动的块 id；只在能低成本得到时提供（撤销、重做、源码输入、整篇替换时为 `undefined`） |

事件里不带 Markdown：编辑器不会在每次按键时生成全文。需要全文时调用 `editor.getMarkdown()`，在超大文档里最好防抖后再读取：

```ts
let timer;
createEditor(el, {
	onChange: (change, editor) => {
		clearTimeout(timer);
		timer = setTimeout(() => upload(editor.getMarkdown()), 1000);
	},
});
```

### 从旧版本升级

- `onChange(markdown, editor)` 改为 `onChange(change, editor)`。原来的 `onChange={(md) => save(md)}` 改成 `onChange={(_, editor) => save(editor.getMarkdown())}`（大文档建议加防抖）；只用第二个参数的写法（`(_, editor) => …`）不受影响。
- `onSave(markdown, editor)` 改为 `onSave(editor)`，用 `editor.getMarkdown()` 读取。
- `subscribe((markdown) => …)` 改为 `subscribe((change) => …)`。
- `EditorState` 去掉了 `markdown` 和 `ranges`，改用 `store.getMarkdown()`、`store.getRanges()`、`store.rangeOf(id)`、`store.getLineCount()`。
- `useEditor(selector)` 现在只在选择器读到的状态字段（`blocks`、`mode`、`settings`…）变化时才重新执行，所以选择器要通过参数读取状态（`useEditor((s) => s.mode)`），不要在里面读 `store.state`。

## 版本历史

编辑器会自动保存版本，也可以手动保存命名版本，随时和当前文档对比、恢复。

- **打开**：顶栏的“版本历史”按钮（顶栏项 `history`），或 `Ctrl+Alt+Shift+H`（macOS 上是 `⌘⌥⇧H`），也可以调用 `editor.openHistory()`。
- **http 页面也能用**：用局域网 IP 的 http 地址打开时，浏览器不提供 `crypto.subtle`，编辑器改用自带的 SHA-256，算出的结果一样，版本可以互相通用。以前在这种页面上保存会报错 `Cannot read properties of undefined (reading 'digest')`。
- **自动版本**：停止编辑 5 分钟后保存；一直在编辑时，每 30 分钟保存一次；页面隐藏时（比如切换标签页）也保存。内容和最新的版本相同时不重复保存。
- **安全点**：以下操作之后，立即把操作之前的文档存成一个版本：整篇替换（`setMarkdown`、`setBlocks`、受控 `value` 的外部变化、导入、新建文档）、一次改动超过 200 个块（比如删除或粘贴一大段，源码模式里的一次修改也算）、恢复版本。
- **存储**：设置了 `storageKey` 时存在 IndexedDB（按 `storageKey` 分库），刷新后还在；不设置时只存在内存里，关闭页面就没有了。块按内容去重，只保存改动过的部分。手动版本、命名过的版本和标记为保留的版本一直保留；其余自动版本一天之内的全部保留，更早的每小时（一周内）、每天（30 天内）、每周各留最新的一个。
- **存进自己的数据库**：默认每个 `storageKey` 一个 IndexedDB 数据库。文档很多的应用可以把版本都放进一个自己的存储，见下面。
- **历史面板**：版本按天分组，新的在前；连续的（未命名、未保留的）自动版本折叠在一起。可以保存当前文档（可命名），按名称和备注搜索，按“全部 / 已命名 / 自动 / 已保留”筛选。每个版本（自动版本也一样）都可以命名、写备注、保留（不会被自动清理）、导出为 Markdown、设为对比基准、删除；“多选”可以一次删除多个版本。给自动版本命名后，它和手动版本一样一直保留。
- **窄的编辑器和手机**：宽度不到 720px，或者触屏上高度不到 480px（手机横过来）时，历史面板是前后两页。第一页是所有版本，写着名称或时间、怎么来的、比前一个版本多了或少了多少字；筛选和“多选”在“⋯”里，满 8 个版本才有搜索框。点一个版本进入第二页，在“预览”（这个版本原来的样子）和“对比”之间切换；命名、保留、导出、删除在“⋯”里，和哪个版本对比、仅看改动、对调新旧在其中的“对比方式”里。对比只用单栏。
- **对比**：默认把选中的版本和当前文档对比，也可以和上一个版本对比；把另一个版本“设为对比基准”后，对比这两个版本（旧的在左），“交换左右”对调两边。有两种布局，按编辑器记住上次的选择（存在 `localStorage`，键为 `<storageKey>:versions:prefs`）：
  - **双栏**：左边是旧的一边，右边是新的一边，两栏顶部写着版本名和时间，按块逐行对齐、一起滚动。新增的块左边留空、右边标 `+`，删除的块右边留空、左边标 `−`，修改的块两边都标 `~`（左边标出删掉的文字，右边标出新加的文字），移动的块两边标 `↕` 并写出移到 / 移自第几块。宽度不到 900px 时自动改成单栏，这时点“双栏”会说明宽度不够。
  - **单栏**：新增的块标绿、`+`，删除的块标红并加删除线、`−`，修改的块标 `~` 并在行内标出增删。
  - 两种布局里，属性变化（标题级别、待办勾选、代码语言、单元格的合并和背景色等）显示为标签，表格标出变化的单元格，中间插入或删掉的行列整行整列标出，其余的不算改过（有合并单元格的按位置比）；连续未变化的块折叠成一行，可以展开；勾选“仅看改动”则完全隐藏未变化的块。用“上一处 / 下一处”或 `Alt/⌥+↑/↓` 在改动之间跳转。
- **恢复**：“恢复此版本”把整篇文档恢复成这个版本，算一个撤销步骤，撤销一次就回到恢复之前。和当前文档对比时，每个改动的块上还有“恢复此块”：放回删掉的块，把修改过的块恢复原样，删掉新加的块，把移动过的块放回原处。
- **逐处恢复**：双栏和单栏的顶部有“逐处恢复”，手机上在版本的“⋯”里。历史面板收起，和这个版本不同的地方直接显示在正文里，一处一处接受或拒绝，中间可以照常写字。接受一处是一个撤销步骤。见[审阅改动](#审阅改动)。
- **只读**：`readOnly` 时可以查看、对比和导出版本，不能保存、恢复、命名、保留或删除。

```ts
const version = await editor.saveVersion("提交审阅前");
const versions = await editor.listVersions(); // [{ id, createdAt, kind, name, note, pinned, trigger, blocks, characters }, …]
await editor.updateVersion(version.id, { note: "已发给法务", pinned: true });
const markdown = await editor.exportVersion(version.id);
await editor.restoreVersion(version.id);
await editor.deleteVersion(versions[versions.length - 1].id);
```

### 审阅改动

别人（一个 AI 助手、一位同事、一个旧版本）提议的改动，直接显示在正文里：红的是要删的，绿的是要加的，黄的改过，蓝的换了位置，左边另有 `−` `+` `~` `↕`。没接受之前文档不变，`getBlocks()`、导出和同步里都没有它们。

```ts
import { makeChanges } from "@yumg/yueditor/review";

const before = editor.getBlocks();
const after = await assistant.rewrite(before); // 没改的块保持原来的 id

await editor.review.show(
	[{ id: "request-1", by: "写作助手", changes: makeChanges(before, after) }],
	{
		onDecide: ({ set, changes, accepted }) => report(set, changes, accepted),
	},
);
```

| `editor.review` | 说明 |
| --- | --- |
| `show(sets, options?)` | 显示几组改动，换掉正在显示的。再次调用时停在原来看的那一处，展开还是收起也不变；已经决定过的由宿主从 `sets` 里拿掉 |
| `close()` | 全部拿掉，不算决定 |
| `next()`、`previous()` | 下一处、上一处，滚动过去 |
| `accept(all?)`、`reject(all?)` | 接受、拒绝当前这一处；`true` 是全部 |
| `takeBack(n?)` | 撤回刚才的决定，默认一次，`n` 是最近几次；重新等人决定 |
| `setOpen(open)` | 展开，或收起成边上的彩条 |
| `setLook(look)` | `"after"`：假设全部接受以后的样子；`"before"`：现在的样子；`"diff"`：回到对照。只是看，不算决定 |
| `goTo(blockId, scroll?)` | 把“正在看的一处”换成这一段的改动。默认不滚动；`scroll` 是 `true` 时滚过去，还没加进正文的块也到得了（`scrollToBlock` 找不到它）；那里没有改动时返回 `false` |
| `leave()` | 返回键该做的事：看改前改后时先回到对照；收起；`temporary` 的则结束 |
| `openRecords(blockId?)`、`closeRecords()` | 修改记录，要有选项 `review.records` |
| `getState()`、`subscribe(listener)` | `{ open, look, count, index, conflict, decided }`（`decided` 是能撤回几次），没有时为 `null`；手机 app 用它接上返回键 |

每份可以有 `why`，是整份的理由：写在第一处没有自己备注的改动旁边，只写一次；修改记录里每一条都带着。

`options`：`open`（默认 `true`；`false` 时先收起）、`look`（默认 `"diff"`；`"auto"` 时，改动至少 6 段、又超过全文一半，先打开“改后”）、`temporary`（离开就结束，不留彩条）、`bar`（`false` 时不显示底部的按钮，宿主自己画）、`onDecide`（`accepted` 为 `null` 表示撤销了，重新等人决定）、`busy`（正在重写的块的 `id`：照样显示，但先不能接受或拒绝，“全部”也跳过它们）、`stay`（`true`：第一次显示时页面不滚到第一处，人正在看别的地方时用）、`follow`、`source`。

`follow: true`：改动陆续到来时，页面自己一处接一处滚过去，屏幕外的滚到了才出现。很长的代码块、表格，去的是里面改了的那几行，有几处就走几处；键盘、手机上的面板、浮在正文上的面板盖住的部分不算看得见，全盖住时等着。人一滚动、点正文、写字、换一处或做决定就停，底部出现“继续跟着看”和还没看到的处数（`bar: false` 时也有）。`stay` 优先：这时不滚，只给这个按钮。停下以后，同一个 `source` 后来的改动也不再跟；要重新开始（例如助手的下一次回答），先不带 `follow` 调用一次 `show()` 再带上，或等全部处理完。

**没决定就关掉页面**：点进提议里写过的字留着，下次用同样的 `sets` 调用 `show()` 时仍然等着决定；没写过字的，和没点过一样。存在 `editor.storage` 的 `review/held` 里，跟着这篇文档（`versions.docId`，不写时是 `storageKey`；都没有就存不了，这时离开算接受，`edited: true`）。宿主自己提供 `storage` 时不用另外做什么。

`source` 说这些改动是谁放的：几处各自 `show()`（宿主的、插件的），各管各的，画在一起，编号、上一处下一处连着走；同名的一份换掉原来那份，别的不动。`onDecide` 只告诉放的那一方。`review.close(source)` 只收走这一份，不写是全部。没写 `source` 的算同一份。

- **一处是什么**：改过的、移动过的块各算一处；连在一起的删和加算一处。改动自己的 `why` 写在卡片里，当作纯文本，不解析。
- **卡片**：谁改的、为什么、冲突的说明，都在正文旁边的卡片里，不占正文的位置，有线连到它那一段。没有备注、也没有别的要说明的，就没有卡片。正文右边至少有 196 px 时，每条备注一张，✓ ✕ 也在上面；`cards: "current"` 改成只显示正在看的那一处。放不下时（手机、窄窗口）总是只有正在看的那一处，在底部操作条的上面，写字时在键盘工具栏上面。卡片可以拖到别处，碰到的会被推开，拿走后回到原位，互不遮挡。页边的 `+` `−` `~` `↕`、移动的编号和 `!`（有冲突）说明每一处是什么。
- **待办**：对照里点方框就能勾，不用先选中；提议的勾了算改过它，再点一下取消。
- **几处一起决定**：把几个改动的 `group` 写成一样，它们不挨着也算一处，一起接受或拒绝，也一起撤销。选中一处，同组的都亮，页边有一条蓝线把它们串起来；每个地方标“一起决定 1 / 3”，点它到下一个地方。其中一处和现在的原文冲突，整组都要单独决定。
- **切换条**：底部的“编辑 / 对照 / 改后”，有改动在等时一直在同一个位置，写字时移到键盘工具栏上面，点它不丢光标，正在看的地方不动。“编辑”和平时一样写，只在页边留彩条；“对照”显示红绿黄；“改后”是全部接受的结果，不带标记，后来改过原文、合不了的不算在内，点一下改过的段落回到那一处的对照；上面是“全部拒绝”“全部接受”。`temporary` 时右端多一个 ✕，结束对照。
- **位置**：一处改动显示在哪里，接受以后就在哪里；决定一处，别的都不动，后来的提议也不会挤乱已有的先后。
- **一段有几份改动**：改的字不同就合在一起显示，算一处，一起接受或拒绝，卡片里每人一行；`onDecide` 和记录仍然每份一次。互相矛盾的（改到同样的字、一个勾上一个删掉、移到两个地方）只能选一种：页边标 `!`，卡片里列出几种，接受一种就是拒绝其余的，`onDecide` 分别报告，撤回时一起回来；`makeChanges` 只因为挨着而合成一组的（标着 `loose`）会先拆开，旁边的不受影响，自己指定了 `group` 的不拆，按钮上写明连同另外几处；“全部接受”跳过它们。又改又移动的，两样都标。
- **移动**：两头都标着“从这里移走”“移到这里”，移动不止一处时写同样的编号，一处决定了，别的编号不变；点它到另一头。正在看的那一处，侧边有一条虚线从原来的位置通向新位置。
- **按钮**：对照时，切换条上面是上一处、下一处、拒绝、接受，按住（或右键）拒绝或接受，弹出「全部拒绝 / 接受 N 处」，点了才执行；要单独决定的冲突不算在内。第一次出现时提示一次可以按住。用鼠标时，指着的那一处右边也有。手机上开始写字后底部的按钮让开。
- **键盘**：`Alt/⌥ + ↑/↓` 换一处，`Ctrl/⌘ + Enter` 接受，`Ctrl/⌘ + Backspace` 拒绝，加 `Shift` 是全部，`Esc` 收起。光标在正文里时，这些键还是正文的；在一处改动里写字时，`Esc` 退出编辑。
- **撤回**：底部最左边的按钮撤回上一次接受或拒绝；按住列出“撤回刚才连着的 N 处”（相隔 4 秒以内的算连着）、“全部撤回”和最近五次，可以只撤其中一次。全部决定完后，提示里也有“撤回”，留 9 秒。只退回那一次做的事，后来写的字都在；同一段后来又改过的退不回，会说有几处。最多记 50 次，离开这篇就没有了。
- **撤销**：接受一次（全部接受也是一次）是一个撤销步骤；撤销后这些改动重新出现。刚拒绝的不在文档里，焦点不在正文时按 `Ctrl/⌘ + Z` 也会撤回它。
- **后来又改了原文**：改的是别的字，两边自动合在一起，不另外标明；改的是同样的字，现在的内容留在上面，提议显示在下面，两者在一个框里，要单独接受，“全部接受”会跳过它；那一段已经删掉的，显示成绿色的新增，因为接受就是把它加回来。“改后”里不包括要用户选的，在那一段下面用虚线框写明原因和有哪几种，点“去选”回到对照的那一处。提议到来时正在写的那一块不会被换成对照，离开后才显示。
- **只读**时只能看。
- **出现之前**：要变的块先往两边让开，外面转一圈虚线框；要加的先撑开一个虚线空位。上面写着将要发生什么：要改这一段、要删这一段、要移走、要加在这里、要移到这里（带那一段的开头）。连着几段是同一种，合用一个框，写“要改这 3 段”。约 1.7 秒后改动从上到下一个个落进去。看得见的地方才提示：在屏幕外的、被底部按钮挡住的，等滑到或跳到那里再提示、再出现，之前只在页边留彩条，颜色就是它那一种。收起时只闪彩条，展开时再提示。随时可以接受或拒绝，不用等。系统要求减少动态效果时直接出现。

编辑器的选项 `review` 管三件事，都可以不写：

```ts
createEditor("#editor", {
	review: {
		own: { by: "小林" }, // 或 true，写作“我”
		cards: "all", // 默认；"current"：只有正在看的那一处的备注
		records: {
			list: () => db.records(noteId),
			add: (records) => db.addRecords(noteId, records),
			remove: (ids) => db.removeRecords(noteId, ids), // 撤销了决定
			onOpen: (close) => pushBack(close), // 和 versions 的一样
			onClose: () => popBack(),
		},
	},
});
```

- **直接改提议的内容**：选中的一处再点一下（或按回车），光标进到点的地方。蓝框、底色都留着，新写的字随时标绿，卡片里多一行“原文”，删掉的标红；表格是一格一行，写着是哪一格，按表格的顺序，光标所在的突出显示，点一行光标到那一格。删掉的行和列在原来的位置画一条红线，点线头的 ⊖ 看是哪一行，“放回”只把它放回来（有合并单元格时没有）。写了字，这一处就在文档里了，仍按原文标着红绿，备注前写“名字（我改过）”；接受、拒绝、撤回和撤销都照旧，`onDecide` 仍报原来的 `set` 和 id，`made` 是改过以后的，`edited` 列出改过的那几个 id，记录里是 `edited: true`。切换条右边的“完成”或 `Esc` 退出编辑，不算决定。没写就离开，文档和撤销步骤都不变，宿主也不会收到什么。结束审阅时还没决定的，按接受报告。和 `own` 是否打开无关。有冲突的、只移动的、没有文字的块和只读时不能。
- **`own`：自己的修改也标出来**（默认不标）。切换条在“对照”时，人写的也用同样的红绿黄显示，可以加备注，和别的一起决定。字**已经在文档里**，不等批准：接受是去掉标记，拒绝是变回原来的样子，可以撤销。正在写的块马上有竖条，新的字标绿；光标离开后显示成完整的对照，再点它可以接着写，样子不变。“编辑”显示文档现在的样子，所以自己写的已经在里面，不是改之前。切到“编辑”后写的不标，已经标出的等着决定；写在已经标出的那一块上，就并进那一处，不算冲突，拒绝时一起变回去；全部决定完，提示“已回到普通编辑”。`onDecide` 收到的 `set` 是 `"own"`，`by` 是名字。结束审阅时还没决定的，写的内容留下。
- **`records`：修改记录**。每决定一处存一条 `ReviewRecord`：`id`、`at`、`by`、`own`、`accepted`、`change`（带改前和改后的整块、备注），是普通的 JSON，存在哪里由宿主决定。`editor.review.openRecords(blockId?)` 打开整篇或一块的记录，`closeRecords()` 退一步；有记录的块，菜单里多一项“修改记录”。页面里可以按人筛选、变回改前、换成改后。超过 20,000 个字符的 `data:` 地址不存，这样的记录标着 `cut`，不能变回去。宿主可以自己加记录：没有问人、已经直接做了的写 `direct: true`，显示“直接改的”，用 `@yumg/yueditor/review` 的 `makeRecord(change, { at, by, accepted, … })` 做；几台设备可能各记一次的，`id` 用改动的编号拼出来。
- `onDecide` 另有 `by` 和 `made`（这次决定的改动，按文档里现在的样子）。`found: true` 是说没有人在这里决定：打开时文档里已经有了，或者别的设备刚写进来，报 `accepted: true` 但不留记录，否则两台设备各记一条。

`@yumg/yueditor/review` 不碰页面，在 Node 和 Web Worker 里也能用：`makeChanges(before, after, moved?)`（两段对调时分不清是谁搬的，知道的话把它的 id 放进 `moved`）、`applyChanges(blocks, changes, chosen?)`、`fitChange(change, current)`（现在还合不合适）、`mergeBlock`（一块的三方合并）；`keepIds(before, after)` 给重新解析的 Markdown 找回没改的块的 id，否则整篇都会算作改动。改动是普通的 JSON，可以存起来，以后在别的设备上再决定。

### 存进自己的数据库

```ts
import { createEditor, type KVStore } from "@yumg/yueditor";

const store: KVStore = openMyStore(); // 整个应用用同一个

createEditor("#editor", {
	defaultBlocks: note.blocks,
	versions: {
		store,
		docId: note.id, // 不写时用 storageKey
		onOpen: (close) => pushBack(close), // 历史面板打开了：返回键先调用 close
		onClose: () => popBack(), // 面板关了，不管是怎么关的
	},
});
```

- 一个 `store` 可以存所有文档的版本，相同的块只存一份。每篇文档的 `docId` 要不同，`docId` 和 `storageKey` 都不写的文档会混在一起。
- `KVStore` 只有一个方法 `transaction(stores, mode, run)`：在一个事务里读写 `catalog`、`versions`、`nodes`、`blocks` 四张键值表，`run` 出错时全部撤回。`@yumg/yueditor/versions` 里的 `MemoryKV` 是存在内存里的实现，可以参考。
- 每次渲染传同一个 `store` 对象，换了对象会重新连接。编辑器卸载时不会关闭它。
- 不打开编辑器也能列出、删除版本，用 `@yumg/yueditor/versions` 的 `StoredVersionStore`。删除文档时，它的版本要由应用删除。
- 同步时传了 `versions: true`，版本在服务端，`store` 不起作用。
- 除了编辑器，还有别的东西在写这个 `store` 时（比如[同步版本历史](#同步版本历史)），用 `changes: (listener) => 取消` 把新增、改动、删除的版本告诉编辑器，打开着的历史面板会跟着变。每次渲染传同一个函数。
- `onOpen`、`onClose` 和存在哪里无关，可以单独用。`close()` 每次退一步，返回值说明面板是否关了：先关开着的菜单、输入框和“多选”；分成两页时，再从一个版本回到列表，然后清空搜索的文字；最后才关面板。
- 宿主自己做边缘滑动返回时：退一步会让哪一页离开，那一页就有 `data-leaves` 属性（`.fo-versions [data-leaves]`），它的前一个元素是下面的那一页。让它跟着手指移动，松手后调用 `close()`；已经移到外面的页面不会再播一次离开的动画。没有这个属性时，退一步只是关掉菜单之类，不要移动页面。

## 自定义

### 文案

```ts
createEditor(el, {
	locale: "zh",
	messages: { blocks: { h1: "大标题" }, placeholder: { paragraph: "写点什么…" } },
});

// 新增语言：传入完整的文案表（以内置 en 为模板）
import { en, registerLocale } from "@yumg/yueditor";
registerLocale("ja", { ...en, untitled: "無題" /* … */ });

// 或者完全交给 i18next 等库
createEditor(el, { translate: (key, vars) => (i18n.exists(`folio.${key}`) ? i18n.t(`folio.${key}`, vars) : undefined) });
```

所有文案键见 `src/i18n/en.ts`。

### 主题与样式

所有颜色、字体都是 CSS 变量，可以在 `.folio, .folio-layer` 上覆盖（`.folio-layer` 是渲染到 `<body>` 下的菜单和对话框容器）：

```css
.folio,
.folio-layer {
	--fo-primary: #7c3aed;
	--fo-font-sans: "Inter", sans-serif;
}
.folio[data-theme="dark"],
.folio-layer[data-theme="dark"] {
	--fo-bg: #0b0b0f;
}
```

布局会根据编辑器自身的宽度自适应（CSS 容器查询），放在窄的侧栏里也能正常显示。

### 换一套外观

`skin` 选项换掉整套界面：图标、菜单、工具栏、弹层动画，不只是颜色。现成的一套是[浮岛](../float-glass/README.md)（`@yumg/float-glass`）：

```ts
import { floatGlass } from "@yumg/float-glass";
import "@yumg/yueditor/style.css";
import "@yumg/float-glass/style.css";

const editor = createEditor(el, { skin: floatGlass });
editor.update({ skin: undefined }); // 换回内置的，文档、撤销记录和光标都不受影响
```

自己做一套，需要一份样式和一个对象：

```ts
const paper: Skin = {
	name: "paper", // 写在编辑器和浮层的 data-skin 上
	icons: { Bold: '<path d="M7 5h6a3.5 3.5 0 0 1 0 7H7zM7 12h7a3.5 3.5 0 0 1 0 7H7z"/>' },
	defaults: { header: ["title", "spacer", "undo", "redo", "theme"], keyboardPanels: "popover" },
};
```

```css
/* 都写在自己的名字下面，几套外观就能同时加载、随时切换 */
.folio[data-skin="paper"][data-theme],
.folio-layer[data-skin="paper"][data-theme] {
	--fo-primary: #8a5a2b;
}
```

| 字段 | 作用 |
| --- | --- |
| `name` | 样式挂靠的名字。编辑器根元素和它的浮层容器都有 `data-skin="…"` |
| `icons` | 按名字替换内置图标，没写的照旧。内容是 `<svg viewBox="0 0 24 24">` 里面的部分，用 `currentColor` 描边。名字见类型 `IconName`，版本历史的图标也包括在内。内容会原样插入页面，不要放用户提供的文字 |
| `defaults` | 这套外观需要的配置：`header` `toolbar` `toolbarPlacement` `imageToolbar` `logo` `statusbar` `toolbarDivider` `keyboardToolbar` `keyboardPanels` `keyboardPullDown` `restingToolbar`。宿主自己传了的以宿主为准；宿主写 `true` 时用外观给的列表 |

编辑器根元素上的 `data-toolbar` 是 `top` 或 `bottom`，`data-layout` 是 `page` 或 `compact`。贴着屏幕边的东西用 `--fo-safe-top` `--fo-safe-right` `--fo-safe-bottom` `--fo-safe-left` 让开刘海和底部横条，不直接写 `env()`：宿主知道得更准时，会在页面上写 `--safe-area-inset-top` 等四个变量（Capacitor 在安卓上就是这样）。

菜单和面板的位置、动画由样式决定，编辑器提供这些变量，写在 `[data-skin="…"]` 上即可：

| 变量 | 作用 |
| --- | --- |
| `--fo-gap: 12` | 从按钮打开的菜单离按钮多远（像素，不带单位） |
| `--fo-align: center` | 菜单对着按钮居中，默认左对齐 |
| `--fo-leave: 200` | 关闭后留一份副本这么久（毫秒，不带单位），带 `data-leaving` 属性，用来做离场动画。不写就立刻消失。菜单本身已经关闭，不影响操作和读屏 |
| `--fo-from`、`transform-origin` | 编辑器写在菜单上：按钮宽 ÷ 菜单宽（0.16–0.5），以及按钮中心的位置。用 `transform: scale(var(--fo-from))` 就能从按钮里长出来 |
| `data-side` | 编辑器写在菜单上：开在按钮的哪一边，`above` 或 `below` |
| `--fo-menu-radius`、`--fo-menu-item-radius` | 菜单和菜单项的圆角，默认 `10px` 和 `6px`。插件自己画的菜单也读它（助手选模型的菜单） |

只想改颜色、圆角时不需要 `skin`，直接覆盖上面的变量。

页面用了 antd、shadcn 这类组件库时，可以把 `--fo-primary` `--fo-bg` `--fo-text` `--fo-border` 等变量对到它的颜色，编辑器就和页面一致。组件库的组件能放进[自定义块](#自定义块)和插件面板，但不能替换编辑器自己的按钮和菜单。放进面板的下拉框，要让弹层挂在面板里面（antd 用 `getPopupContainer`），挂在 `<body>` 上的话，点它会把面板关掉。

### 中英文混排

汉字和旁边的英文、数字之间默认留出一点空隙（约八分之一个字宽），“用React写App”不会挤在一起。这只影响显示：正文里不会多出空格，复制、保存、导出 Markdown、搜索得到的都是原文；已经手打了空格的地方不会再加宽。

```ts
createEditor(el, { typography: false }); // 全部按浏览器自己的方式

createEditor(el, {
	typography: {
		autospace: true, // 汉字与英文、数字之间的空隙，默认 true
		punctuation: "trim", // 全角标点，默认 "auto"
	},
});
```

| `punctuation` | 效果 |
| --- | --- |
| `"auto"` | 按浏览器的方式：连着的标点（`」（`）收紧，不留两份空白 |
| `"trim"` | 另外，行首的 `「`、`（` 也收掉左边的空白，和下面的行对齐 |
| `"full"` | 每个标点都占满一格 |

- 编辑、预览、双栏的预览一侧、版本历史、导出的 HTML 和只读渲染器都一致。行内代码、代码块和 Markdown 源码不加空隙，列才能对齐。
- 用的是浏览器自带的排版（CSS `text-autospace` 和 `text-spacing-trim`），不逐字处理，长文档没有额外开销。空隙需要 Chrome 140、Safari 18.4 或 2025 年底之后的 Firefox；`punctuation` 目前只有 Chromium 内核的浏览器支持，iOS 上没有效果。不支持的浏览器照原样显示。
- 只想改某一处时直接写 CSS，例如 `.fo-blocks h1 { text-autospace: no-autospace; }`。选项对应根元素上的 `data-autospace="off"` 和 `data-punctuation="trim"` / `"full"`。
- 浏览器支持、宿主也没有关掉时，“显示设置”里有“中英文间距”开关，读者可以自己关。
- 避头尾（句号、逗号不出现在行首）浏览器默认就会处理，不需要选项。模块化入口不带这个选项，由宿主页面的 CSS 决定。

### emoji 的样式

默认用设备自带的 emoji：苹果设备上是苹果的，安卓上是谷歌的。想让各种设备看起来一样，引入 `@yumg/yueditor-emoji`（安卓的 Noto Color Emoji，约 9 MB，分成 18 份），再告诉编辑器用它：

```ts
import "@yumg/yueditor-emoji/style.css";

createEditor(el, { emojiFont: "Folio Emoji" });
```

- 正文、标题、代码、菜单、表情面板和只读渲染器都会跟着变，运行中可以切换。只影响显示，存下来的仍是普通字符。
- 用到哪些才下载哪些：没有 emoji 就一份不下，常用的下载一份（约 0.3–1 MB），带性别的人物、职业和家庭要多几份。表情面板第一屏用的（约 2.4 MB）在第一次碰到编辑器后趁空闲下载，没滚到的分组不下载。
- 设了 `emojiFont`，“显示设置”里就多一行“表情样式”，读者可以换回系统自带的，选择和其他显示设置一起保存。用别的字体时，按钮上显示字体名，可以用 `messages.settings.emoji_font` 改。顶栏不显示时，用 `editor.setSettings({ emoji: "system" })`。
- `emojiFont` 接受任何 CSS 字体名，也可以换成自己的 emoji 字体。
- 字体下载好之前先显示系统的表情。Mac 上的标题里，系统的表情先放大到一样宽，换的时候字不会跳；iPhone 和 Windows 上，标题里的表情换上时会变宽或变窄一点。
- 安卓设备本来就是这套，可以不加载。旧的安卓 WebView（实测 95 版）还会把它画得偏高。
- 为什么这样做、试过什么不行，见 [设计记录](../../docs/design/2026-12-23-emoji-and-stickers.md)。
- 设了它以后，正文字体由编辑器排好：emoji 字体在最前面，后面是原来的字体。自己覆盖 `--fo-font-sans` 时，把 `var(--fo-emoji-font)` 写在最前面；iOS 上还要用 `"Folio System"` 代替 `-apple-system`，否则 ❤️、☀️ 这类仍是苹果的样式。
- 数字键帽（1️⃣）和 ©、™、✔ 等更常当文字用的符号保持设备自带的样式。系统键盘上的 emoji、导出的 HTML、画板里的文字也不变。

### 顶栏与工具栏

两者都接受数组：内置项用字符串，`"|"` 是分隔线，顶栏里的 `"spacer"` 把后面的项推到右侧。自定义按钮的 `icon` 用 SVG 字符串（React 中也可以传元素）：

```ts
import { DEFAULT_HEADER, DEFAULT_TOOLBAR } from "@yumg/yueditor";

createEditor(el, {
	header: ["title", "spacer", "undo", "redo", "|", "mode", "settings"],
	toolbar: [
		...DEFAULT_TOOLBAR,
		"|",
		{
			key: "publish",
			title: "发布",
			label: "发布",
			icon: '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor"><path d="M5 12h14M13 6l6 6-6 6"/></svg>',
			onClick: (editor) => publish(editor.getMarkdown()),
			// 每次修改都会重新计算：用按块缓存的统计，不要在这里生成整篇 Markdown
			disabled: (editor) => editor.store.getStats().chars === 0,
		},
	],
});
```

**不要顶栏、按钮放进自己的菜单**：`header: false`，用一个插件在角上放按钮（`in: { corner: true }` 或 `"start"`），面板写 `floats: true`。React 里可以把编辑器自己的几块放进面板的 `component`：`<ModeSwitch />`（视图切换）、`<SettingsPanel emojiFont={…} />`（显示设置）、`<OutlineList onGo={close} />`（目录，见下）。演示站的首页就是这样做的，见 `src/components/home/HomeMenu.tsx`。

**大纲**：有下级的标题右边有箭头，点它折叠，点文字跳过去；折叠时箭头朝右，展开时朝下。正在看的一节被折叠进去时，标出包着它的那一条；它总在大纲看得见的地方。全部标题都在同一个大标题下面时，那个大标题不能折叠（折了就什么都不剩）。折叠只影响大纲，不影响正文，也不保存，刷新后全部展开；同一个编辑器的几处目录折叠状态相同。触屏上每行 44px，点标题只滚动、不放光标，免得键盘弹起来盖住正文。

插件写 `outline: true`，就由它接管：编辑器自己的这一栏、顶栏的 `outline` 按钮和显示设置里的一行都不出现。按钮要放在原来的位置，写 `in: { header: { instead: "outline" } }`。现成的是[目录插件](../outline/README.md)：能收成一列短横，手机上是抽屉。

内置顶栏项：`logo` `title` `mode` `undo` `redo` `toolbar` `outline` `focus` `file` `history` `settings` `help` `theme`。

内置工具栏项：`insert` `undo` `redo` `painter` `clearFormat` `blockType` `fontSize` `fontWeight` `bold` `italic` `underline` `strike` `code` `color` `highlight` `align` `bulleted` `numbered` `indent` `outdent` `lineHeight` `todo` `link` `quote` `callout` `codeBlock` `table` `image` `attachment` `emoji` `divider`，`"|"` 为分隔线。

自定义按钮还可以有 `visible(editor)`（返回 `false` 时不出现）和 `panel`（打开插件的面板）。插件的按钮用它的 `key` 写进列表，就放在那个位置（见“插件”的“按钮”）。

工具栏放不下所有按钮时可以横向滑动；用鼠标时，指针停在工具栏上，滚轮就是横向滑动。

### Markdown 里的样式

#### 插件加文字样式

编辑器自己只有颜色、背景色、字号和字重。插件用 `textStyles` 可以再加，每种对应一个 CSS 属性，和颜色写在同一个 `<span style>` 里。编辑器不知道它是什么，只负责保存、撤销、复制、合并和画出菜单。例子见 `packages/document/src/fonts.ts`。

- `key` 以 `x-` 开头，就是它在 `run.marks` 里的名字，也可以写进宿主的工具栏清单。
- `read(value, computed)`：从 CSS 读出要保存的值，不认识就返回 `undefined`。`computed` 为真时，值来自浏览器算出的样式，可能只是页面本来的样子。
- `draw(value)`：保存的值怎么显示，例如把“仿宋”换成各系统上的字体。带引号、分号、`url()` 的一律不写进页面。
- `merge(old, chosen)`：选了新的，旧的要不要留一部分，例如选西文字体时留着中文的。
- `joined: true`：挨着的、值相同的几段包在一起画，中间有几个字加粗也只有一个圈。
- `palette: { usual, icon, sample, rows }`：工具栏上不用文字菜单，改成和字色一样的一个图标加小箭头。点图标给出上次选的，一开始是 `usual`；`icon(value)` 返回画着这个值的 SVG；箭头打开色板，`rows` 一行一类（`{ label, values: [{ value, label }] }`），每格是用这个样式画的 `sample`。选中文字的浮动工具栏里也有它，色板朝上打开，免得挡住选中的字；两处共用“上次选的”。手机面板仍然用 `choices`。例子见画笔的 `packages/board/src/page/hand.ts`。
- `tool: { name, schema, read }`：AI 助手和 MCP 的 `format_blocks` 多一个叫 `name` 的参数，例如画笔的 `by_hand`。`read` 返回要存的值，`null` 是去掉，返回文字是说哪里不对。
- `draw` 也可以返回几个 CSS 属性，和保存的那个一起写；这时 `css` 可以是自己起的名字，例如 `--hand`。图片只能是写在里面的 `url(data:image/svg+xml,…)`。
- 登记以后整个页面都认得，和块的类型一样。**没有装这个插件时**，编辑器和原来一样：读到不认识的样式会忽略，再保存就没有了，所以同一篇文档要一直带着插件打开。

Markdown 没有下划线、颜色、字号、字重、对齐的语法，Folio 用在其他渲染器里也安全的写法保存，可无损往返：

- 下划线：`<u>文字</u>`（快捷键 `Ctrl/⌘ + U`）
- 文字颜色 / 背景色 / 字号：`<span style="color: #245bdb; background-color: #ffd00059; font-size: 19px">文字</span>`
- 字重：`<span style="font-weight: 300">文字</span>`，100 到 900；粗体仍是 `**文字**`
  待办的勾选框和文字一样大：跟着正文字号，开头的文字单独选了字号就跟那个字号
  列表和待办里按回车，新的一条沿用光标处的字号，还没打字时光标和勾选框就已经是那么大；空的一条没有文字可以带字号，所以不会保存，重新打开后是正文字号
- 图片宽度 / 对齐：`<img src="a.png" alt="说明" width="50%">`，靠左或靠右时外面加 `<p align="right">`；没有调整过的图片仍是 `![说明](a.png)`，单独设置的图片说明写在标题里：`![替代文字](a.png "说明")`
- 表格的合并、单元格背景色、表头底色和边框：写在表格下面的一行 `<!-- table: … -->` 注释里（见“表格”）。
- 代码块的换行、行号、折叠和行高亮：写在 ```` ``` ```` 的语言后面，` ```ts showLineNumbers wrap collapsed {1,3-5} `，不认识的渲染器会忽略
- 贴纸：`<img src="…" alt="名字" width="40%" data-sticker="free x=0.5 y=0.2 rotate=12">`，其他渲染器当普通图片显示，位置和角度能读回来
- 附件：`<a href="…" download="报告.pdf" data-size="20480">报告.pdf</a>`
- 对齐 / 行高 / 缩进：写在块末尾的注释里，`正文 <!-- indent: 1; align: center; line-height: 2 -->`，其他渲染器不会显示它。

### 自定义块

`defineBlock` 同时注册数据结构、Markdown 转换、视图和斜杠菜单项，原生用法和 React 用法都适用。视图可以用纯 DOM 渲染：

```ts
import { defineBlock } from "@yumg/yueditor";

defineBlock<{ src: string }>({
	type: "video",
	defaults: () => ({ src: "" }),
	render(el, ctx) {
		const video = document.createElement("video");
		video.controls = true;
		el.append(video);
		const sync = (c) => (video.src = c.block.props.src);
		sync(ctx);
		return { update: sync };  // 数据变化时调用；也可以返回 destroy()
	},
	slash: { label: "视频", keywords: ["video", "视频"] },
});
```

也可以用 React 组件（从 `@yumg/yueditor/react` 引入）：`defineBlock({ type, component: MyBlock })`，组件接收 `{ block, readOnly }`，通过 `useStore().updateProps(block.id, …)` 修改数据。需要知道自己是否被选中或聚焦时用 `useIsSelected(block.id)`、`useIsActive(block.id)`：只有这个块的状态变化时才会重新渲染。

**手机上怎么选中**：手机没有拖动手柄，如果块里整个是按钮、播放器或 `iframe`，点哪里都是在操作内容，就没法移动和删除它。所以自定义块在触屏上默认**先选中，再操作**：第一下选中整块，之后的点击才到内容；正在里面的输入框打字时不算选中整块，点击照常。光标移到块上、刚插入块时也会选中它。这些由编辑器处理，DOM 和 React 写法都一样，块自己不用写代码；鼠标操作和只读文档不受影响。

| `tap` | 触屏上点一下 |
| --- | --- |
| `"select"`（默认） | 先选中整块，再点才操作内容 |
| `"parts"` | 写了 `data-live` 的元素（和它里面的）第一下就有反应，点别处是选中。适合看得见按钮的大块，例如课程表。能滑动的一直能滑 |
| `"content"` | 直接操作内容，适合勾选、计数这类点了就要生效的块。控件旁边要留出空白，点空白处选中；或者在 `render` 里自己调用 `ctx.select()` |

直接用 `registerBlockView(type, View, { tap })` 注册时规则相同。

Markdown 转换：不写 `schema.toMarkdown` 时，块会以 ```` ```block:video ```` 加 JSON 的形式无损保存；需要自定义语法时，提供 `schema.toMarkdown`、`schema.toHtml` 和 `schema.parsers`。语法不在 ` ``` ` 里的（例如公式的 `$$`），给这条 `parser` 加上 `sign`：一个正则，粘贴的纯文字里有它，就按 Markdown 读。不写的话，只有这种语法的一段文字会被当成普通文字，一行变一段。

HTML 有两份：`toHtml` 给复制和导出，那边不一定有你的样式，写成到哪里都看得懂的；`toView(block, ctx)` 给预览和只读渲染器，有你的样式、没有你的脚本，写成编辑器里的样子，`ctx.locale` 是要用的语言，`ctx.blocks`、`ctx.index` 是它在哪些块中间、第几个（长文档只给它所在的一段，缩进在它下面的一定都在；盖在文字上的不算），待办的步骤进度就是这样数的。不写 `toView` 就都用 `toHtml`。例如课程表导出是一行一次课，预览里是画出来的那张表。

**在审阅和版本对比里自己画**：默认把旧的和新的各画一遍。给出 `compare`（写法和 `render` 一样）就只画一次（版本对比的“双栏”除外，那里左右各一份），`ctx.was` 是原来的块，新加的块没有 `ctx.was`。里面仍然能用 `ctx.update` 改，改的是还在等决定的那一份；`ctx.readOnly` 时只能看。例子见课程表插件。

#### 画之前要等的，和画不出来的

块要靠一个很大的库才能画、大多数文档又用不到它时，写 `schema.load`；内容可能写错时，写 `schema.wrong`。例子见 [`@yumg/yuemermaid`](../mermaid/README.md)。

```ts
schema: {
	toView: (block) => draw(block.props.code) ?? source(block), // 库还没到时先显示这个
	load: (block) => (ready(block) ? undefined : import("big-library").then(use)),
	wrong: (block) => mistakeIn(block.props.code), // "Line 2: a bracket is missing"；没错是 undefined
}
```

- **`load(block)`** 返回一个 Promise，或 `undefined`（什么都不缺）。编辑器的预览和 `renderDocument` 先显示 `toView` 当时给的，到了再换掉那一块。没下载成功就停在原处，不影响别的块。编辑器里的视图由块自己画，也由它自己等。
- 服务端没有“稍后”，要先等：`await loadBlocks(blocks)`，从 `@yumg/yueditor/core` 或 `render-server` 引入。有几个没装上也不会抛错。
- **`wrong(block)`** 是给 AI 看的，写英文，写明在哪里、那里该是什么，它才改得对。助手和 MCP 写进文档之前会问；有错就整个不写，把这句话还给它。改动之前就有的错不算。人写的不拦，怎么显示由块自己决定。自己调用 `edit()`、按钮是人按的，就传 `{ asIs: true }`，照原样写进去。

#### 给 AI 的工具

块在 `schema.tools` 里声明，助手（`@yumg/yueagent`）和 [MCP](../mcp-rs/README.md#块自带的工具) 都会接上，不用在那边再写。

```ts
schema: {
	tools: [
		{
			name: "vote", // 在所有工具里不能重名
			title: "Vote",
			about: "Choose one of the answers.", // 给模型看，参数长什么样写在第一句
			fields: { for: { type: "string" } }, // JSON Schema
			required: ["for"],
			begins: true, // 可以新建一块
			change: (props, args) => (args.for ? { ...props, [args.for]: true } : "Say `for`."),
		},
	],
}
```

`change(props, args)` 返回改好的整份 `props`，新建时收到的 `props` 是 `null`；`read(props, args)` 返回要告诉它的数据，`args.today` 是用户那里的日期。不对的地方都返回一句话，整个不改。`block`（哪一块）、`new`、`after`、`why` 自动加上，不用写。`said` 是助手里那一步显示的文案，写 `messages` 里的名字。函数只算不写：要不要先审阅由使用的一方决定。**不能用 DOM**，MCP 在服务器上也运行它们。

**里面的数据人和模型都读不懂的块**（笔迹、坐标），在 `schema` 里写 `describe(block)`，返回几句英文 `[{ id?, text }]`。AI 助手和 MCP 读到的是这几句，而不是整段 JSON；原样写回来，块不变。返回空的就照常给 Markdown。

**要把东西放到某几个字旁边的工具**写在 `schema.pageTools`，只给浮着的块、只在有页面的地方用（AI 助手）。和 `tools` 不同的是多一个 `page`：

```ts
pageTools: [{
	name: "pin", title: "Pin", about: "Pin a card beside words.",
	fields: { near: { type: "object", properties: { block: {…}, text: {…} } } }, // 长这样的地方，助手会自动加上“标记几”
	around: ({ near }) => [near.block], // 先量哪几块附近
	run({ near }, page, mine) {
		const box = page.place({ w: 20, h: 8 }, near); // 单位是正文宽度的百分之几。放不了时返回一句话
		if (typeof box === "string") return box;
		const at = page.words(box.block, near); // 存进 props，以后用 follow 跟着字走
		return { added: [{ beside: box.block, props: { …, at }, parts: [] }] };
	},
}]
```

`near` 可以是：

- `{ block, text }`：几个字；不写 `text` 是整块。
- `{ block, cell: "B2" }`：表格的格子，空的也行，放在它里面。
- `{ block, page: true }`：那一块的高度上，整页的宽度。
- 一个 `Box`：已经知道的地方。

`page.place` 的第三个参数里，`side` 是哪一边（`"above"`）、哪个角（`"top right"`）或正中（`"center"`）；放不到那一边时，返回的 `missed` 是原来要的。`page: true` 配四个角而角上有东西时，放在它旁边最近的空处，并带 `corner`：那个角本来的位置，可以用 `layout.covers` 查出那里是什么。`exact: true` 是就放在那里，不找空地方。`page.at(y)` 是这个高度上的块。

`page.layout` 能查字在哪、会压住什么，`page.line(块)` 是新的块从哪条线画起，`page.width` 是正文宽度。`mine` 是文档里已有的这种块。改已有的，返回 `changed`。放好以后，助手会自己量一遍，告诉模型压住了什么。现成的例子：`packages/board/src/page/draw.ts`。

工具要讲究才用得好时，加上 `skill`：一篇教模型怎么做好的说明，太长，不适合每次都带。助手把它当成自带的技能，模型用到时才取，用户能看、能改、能关掉：

```ts
skill: {
	name: "fine-drawing", // 小写字母、数字和连字符
	title: "pageInk.skill", hint: "pageInk.skillHint", // 给人看的，文案的键
	description: "How to draw a finished little picture. Load it before you draw.", // 给模型看的
	load: () => import("./skill"), // { body: Markdown, files?: [{ path, text }] }
},
```

**含文字的块**设 `schema.content: true`，不用写 `render`：文字由编辑器画，输入法、格式、跨块选择都和内置的块一样。外观用 `className`、`placeholder` 和[插槽](#插槽)：

```ts
defineBlock({
	type: "aside",
	schema: { content: true, toMarkdown: (block, ctx) => `~ ${ctx.inline(block.content)}` },
	className: () => "my-aside",
	placeholder: () => "旁注",
	slash: { label: "旁注", turnInto: true }, // turnInto：别的文本块可以转换成它
});
```

不写 `toMarkdown` 时，文字和格式也会无损保存在 JSON 里。只想改内置的块，见[扩展已有的块](#扩展已有的块)；除了块还要加按钮、面板时，写成[插件](#插件)。

现成的例子：画板 [`@yumg/yueboard`](../board/README.md)用 `defineBlock(boardBlock())` 就能加进来，文档里显示静态图，点开后全屏手写、贴便笺、画流程图。

#### 浮着的块

有的块在文档里有位置，但不占地方，画在文字上面或旁边，例如自由摆放的贴纸、画在文字上的笔迹。在 `schema` 里说一声：

```ts
schema: {
	floats: (block) => block.props.place === "free", // 也可以总是 true
	toHtml: () => `<div class="floats" style="position:relative;height:0">…</div>`,
}
```

- 编辑器当它不在正文里：不打断有序列表的编号；退格、删除和上下键越过它；虚拟滚动不等它的高度；预览不在它那里把列表切成两段。
- 自己画成高度 0。HTML 的最外层写 `class="floats"`，预览和只读渲染器的列表间距靠它认。
- 看得见的那部分（外面包一层也行）标上 `data-float-box`，审阅、版本对比和批注的框、滚动到它，都按它的大小。
- **跟着字走**：正文宽度不同，换行就不同，只记位置的东西到手机上会偏。放下时用 `openCover` 给的 `words({ index, line }).at(box, over)` 问“这里标的是哪几个字”，把结果原样存进 `props`；`over` 是“它可能标在字上”（圈、划线），否则取旁边最近的字。画的时候在 `render` 返回的对象里写 `follow(words)`：第一次画完、以及以后正文有任何变化时都会叫到，`words.follow(at, bounds)` 说现在该挪到哪（`x * sx + dx`，`y * sy + dy`）；那几个字断成几行时返回几个，各管原来的 `from` 到 `to` 那一段。都是字号 16 时的像素，从块的那条线、正文的左边算起。预览、只读渲染器和测量用 `schema.follow(element, block, words)`，`element` 是你的 `toHtml`。没有脚本的 HTML 不会叫到，`toHtml` 自己要过得去。
- 看得见的每样东西标上 `data-id`，量位置时就能一样一样地说；看得穿的加 `data-open`（不算压住字），线写 `data-open="line"`。
- 要放到某个高度，用 `openCover` 给的 `floatAt(y)`，它说该插在哪一块前面、从哪条线画起，见[盖住正文](#盖住正文)。

#### 关于整页的块

块说的是整页的事，例如背景，在 `schema` 里返回要加在整页上的类名：

```ts
schema: {
	floats: () => true, // 它自己不占地方
	pageClass: (block) => (block.props.pattern === "dots" ? "my-dots" : ""),
	toHtml: () => "",
}
```

- 编辑器和预览加在滚动的那个元素上（`.fo-scroller`），只读渲染器和 `renderToHtml(…, { shell: true })` 加在根元素上（`.folio-view`），样式写一份就都一样。源码那一栏不加。
- 类名来自文档，只返回自己认得的几种，不要把 `props` 里的字直接拼进去。
- 同一种块有几个时，以最后一个为准。
- 插件盖住正文并放大时（`page.magnify`），变大的是 `.fo-page`，滚动区不变。背景要跟着放大，就在 `.fo-scroller[data-zoomed]` 时改画在 `.fo-page::before` 上，位置用 `--fo-ground-x`、`--fo-ground-y`、`--fo-ground-width`，写法见 `packages/paper/src/style.css`。
- 自己写外层时，用 `pageClassOf(blocks)`（`core` 和 `render-server` 都有）取同样的类名。

#### 块里的图片

块里存了图片地址的，在 `schema` 里说有哪些、怎么换掉一张。图床一类的插件就能把它们传走，不用认识这种块：

```ts
schema: {
  pictures: {
    of: (block) => block.props.photos,
    // 没有这张就返回 null
    swap: (block, from, to) =>
      block.props.photos.includes(from)
        ? { photos: block.props.photos.map((src) => (src === from ? to : src)) }
        : null,
  },
}
```

- 要存一张新的图片，用 `editor.storeImage(file)`，和文档里的图片去同一个地方。
- 还没存好、先放一张小图顶着的，不要在 `of` 里说出来，否则会被当成真的图传走；但 `swap` 要认得它，存好后用 `editor.replacePicture(小图, 地址)` 换掉。
- 图片块自己也是这样声明的。

### 只用核心

```ts
import { EditorStore, parseMarkdown, serializeHtml } from "@yumg/yueditor/core";

const html = serializeHtml(parseMarkdown(markdown));   // 服务端渲染文章
const store = new EditorStore(parseMarkdown(markdown)); // 带撤销栈的文档状态
store.subscribeChanges((change) => console.log(change.origin)); // { revision, origin, blockIds? }
store.getMarkdown();  // 按需生成，只重新序列化改过的块
store.getStats();     // { words, chars, minutes }，按块缓存
store.getOutline();   // 标题列表；没有标题变化时返回同一个数组
```

- `store.caret` 是光标所在的块和位置。撤销和重做用它把光标放回改动的地方，自己写视图时要在光标移动后更新它；完整编辑器已经做了。光标已经去了没有改动的块时，回到改动的块。
- 位置的类型是 `FocusPosition`：文字偏移、`"start"` / `"end"`、一段 `{ start, end }`，表格里是 `{ cell: [行, 列], start, end }`。`store.focus(blockId, position)` 用的也是它。
- 选中整块时撤销或重做，仍然选中整块：先恢复那次改动之前选中的，它们已经不在时保持现在选中的，都不在才取消。跨块的文字选区会取消。
- `commands.duplicateBlocks(store, ids, select = true)` 在下方复制这些块并选中副本；`select` 传 `false` 时不动光标和选区。

## 插件

插件是一个普通对象，把一个功能要加的东西写在一起：新的块、对已有块的改动、按钮、面板、`/` 菜单项、快捷键、输入规则、文案。交给 `plugins` 选项就生效，原生和 React 用法相同：

```ts
import { createEditor, definePlugin, type FolioAPI } from "@yumg/yueditor";

const review = definePlugin({
	name: "review",
	messages: { zh: { review: { mark: "待确认" } }, en: { review: { mark: "To review" } } },
	// 给已有的正文块加一个标记：写进 Markdown、读回来、画出来
	extend: {
		paragraph: {
			toMarkdown: (markdown, block) => (block.props.review ? `${markdown} (?)` : markdown),
			fromMarkdown: (block) => {
				const runs = block.content ?? [];
				const last = runs[runs.length - 1];
				if (!last?.text.endsWith(" (?)")) return block;
				const content = [...runs.slice(0, -1), { ...last, text: last.text.slice(0, -4) }];
				return { ...block, content, props: { ...block.props, review: true } };
			},
			className: (block) => (block.props.review ? "is-review" : ""),
		},
	},
	buttons: [
		{
			key: "review",
			title: "review.mark",
			icon: '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.7"><circle cx="12" cy="12" r="8"/></svg>',
			active: (editor) => editor.getTargets().some((block) => block.props.review),
			onClick: toggle,
			in: { toolbar: { after: "link" }, keyboard: { after: "bold" }, menu: true },
		},
	],
	keys: { "Mod-Shift-r": { label: "review.mark", run: toggle } },
});

function toggle(editor: FolioAPI) {
	const on = editor.getTargets().every((block) => block.props.review);
	editor.updateBlocks(
		editor.getTargets().map((block) => block.id),
		{ props: { review: on ? undefined : true } }, // undefined 去掉这一项
	);
}

createEditor("#editor", { plugins: [review] });
```

现成的例子：待办插件 [`@yumg/yuetodo`](../todo/README.md)（日期、重要、步骤、收起已完成）只用了这里的接口，源码可以照着写；要加一种全新的块，看课程表 [`@yumg/yuetimetable`](../timetable/README.md)。为什么这样设计见[设计文档](../../docs/design/2026-12-24-plugins.md)。

**插件对象只创建一次**，放在模块里，不要写在组件里面：编辑器按对象本身判断插件有没有换过，每次渲染都是新对象的话，会不断卸载再重装。外面的数组可以每次新建；`plugins` 可以在打开之后增减。

### 一个插件能有什么

| 字段 | 作用 | 说明 |
| --- | --- | --- |
| `name` | 名字 | 必填，不能和别的插件相同 |
| `blocks` | 新的块类型 | 每一项和 `defineBlock` 的参数相同（见[自定义块](#自定义块)） |
| `inline` | 夹在文字里、不能拆开的东西，例如公式 | 见[夹在文字里的一个东西](#夹在文字里的一个东西) |
| `extend` | 改已有的块类型 | 见[扩展已有的块](#扩展已有的块)；键是类型名，`"*"` 表示所有类型 |
| `blockStyle` | 一段自己没有写时，它的对齐和行高实际是多少：`(block, editor) => { align?, lineHeight? }` | 工具栏和手机面板显示这个值；选回同样的值时不在那一段留记号 |
| `textStyles` | 编辑器自己没有的文字样式，例如字体：`{ key: "x-font", css, read, draw?, merge?, title, reset, choices, current?, toolbar?, palette? }` | 工具栏多一个菜单（有 `palette` 时是一个图标加色板），手机“Aa”面板多一排，见[插件加文字样式](#插件加文字样式) |
| `sizes` | `(editor) => { size, label }[]`：有名字的字号，如“四号” | 排在原来的字号前面 |
| `messages` | 各语言的文案 | `{ zh: { … }, en: { … } }`，用 `t("分组.键")` 读取；宿主的 `messages`、`translate` 优先，没有当前语言时用英文 |
| `buttons` | 按钮 | 见[按钮](#按钮) |
| `settings` | 编辑器的设置面板最下面加几行，`{ label, value?(editor), visible?(editor), open(editor) }`：名字、现在是什么（一两个词）、现在要不要这一行、点了打开自己的设置。面板先关上。不是往文档里加东西的，放这里，不要放进 `/` 和“＋” | 只有几个选项时不用另开面板：写 `{ label, visible?, choices: [{ value, label }], value(editor), choose(editor, value) }`，两个选项排在名字右边，和“页面宽度”一样；三个以上排在名字下面，撑满面板的宽度、每格一样宽；`value` 在每次文档改动后重新问。例子见 [`@yumg/yuepaper`](../paper/README.md) |
| `panels` | 面板 | 见[面板](#面板) |
| `slash` | 做一件事的 `/` 菜单项 | `{ id, label, icon, keywords, group, hint, run(editor) }`，也在手机的“＋”面板里。执行时打的 `/…` 已经去掉，光标在原处。插入块的菜单项不写在这里，由块自己的 `slash` 提供。`group` 写 `"structure"`（整理长文档的东西，如目录、题注）时，手机的“＋”面板分成“常用、结构、内容”三组，见[手机的“＋”面板](#手机的面板分组) |
| `inputRules` | 打字时的转换 | 见[输入规则](#输入规则与粘贴) |
| `keys`、`keyHelp` | 快捷键，和它在帮助里的分组 | 见[快捷键](#快捷键) |
| `readPasted(data, tools)` | 自己读剪贴板，在编辑器之前 | 见[输入规则与粘贴](#输入规则与粘贴) |
| `transformPasted(blocks, editor)` | 改将要粘贴的块 | 见[输入规则与粘贴](#输入规则与粘贴) |
| `transformCopied(copied, blocks, editor)` | 改复制给别的程序的内容 | 见[输入规则与粘贴](#输入规则与粘贴) |
| `forHtml(blocks, editor)` | 把块变成 HTML 之前 | 用在预览、导出的 HTML、`getHTML()` 和复制到别处的内容上，复制时只有文档的一部分。把编辑器里画出来而没有存的东西（如编号）写成真的字；文档本身不变。返回同样多的块，`id` 不变；没有变化的返回原来的对象，长文档的预览只重做变了的部分。第一次调用可能早于 `setup`。只读渲染器 `render` 不经过它 |
| `loading(element, { label })` | 编辑器还没来时显示什么 | 见[加载时的画面](#加载时的画面) |
| `data` | 它存了哪几类数据，给导出和导入用 | 见[导出和导入](#导出和导入)；要存东西用 `editor.storage`，见[存储](#存储) |
| `onChange(change, editor)` | 每次修改文档后 | 参数和 `onChange` 选项相同 |
| `setup(editor)` | 每个编辑器一次 | 在第一次显示之前执行，这时 `editor.root` 已经有了；返回的函数在卸载、插件被移除时执行。计时器、事件监听写在这里 |

**哪些是整页的，哪些是这个编辑器的**：`blocks` 和 `extend` 里关于 Markdown、HTML 的部分对整个页面生效，也不会随插件移除而撤销，因为同一份文档在哪里读都应该是一个意思。其余的（外观、按钮、面板、快捷键……）只属于用了这个插件的编辑器。

页面上没有编辑器、只是转换或渲染文档时（服务端、只读页面），用 `installPlugin(plugin)` 登记它的块类型，从 `@yumg/yueditor/core` 引入，不依赖 DOM。

一个插件对象可以给几个编辑器用。要给每个编辑器各存一份状态时，用 `WeakMap`，键用 `editor.store`：`createEditor` 返回给宿主的对象和插件收到的 `editor` 不是同一个，`store` 是同一个。

### 插件之间互相帮忙

**每个插件都能单独装，少装哪个都不报错，先后顺序也不影响。** 插件不要引用另一个插件，也不要判断它装没装：

- 自己有什么，写在自己的对象里（块的 `tools`、`wrong`，文字里的 `inline`……），谁用得上谁来取。粘贴时想知道网页上的一个元素是不是公式，问编辑器 `tools.pieceOf(元素)`，不去认识公式插件。
- 交给别人的东西用编辑器本来就有的块。例如剪贴板插件把思源画好的图读成代码块，写明语言；装了图表插件，由它变成图，没装就是一段完整的代码。
- 文档里有块、却没装它的插件时，编辑器原样留着：能选中、移动、删除，数据不丢，装上插件又画出来。

想请别人做一件事，按**这件事的名字**找：

```ts
// 会这件事的插件
{ name: "my-agent", provides: { assistant: (editor) => ({ ask({ text, prompt }) { … } }) } }

// 要用的插件：画按钮、点按钮的时候去找
editor.use("assistant")?.ask({ text: "整理一下", prompt: "…" });
```

| 名字 | 做什么 | 谁会 |
| --- | --- | --- |
| `assistant` | `ask({ text, prompt? })`：交给助手一件事。`text` 给用户看，`prompt` 给模型 | [`@yumg/yueagent`](../agent/README.md) |

`provides` 里的函数每次用都会调用，返回 `undefined` 表示这个编辑器里不会；几个插件都会时用写在前面的。没有人会，`use()` 返回 `undefined`，这时不要画那个按钮。类型在 `Services` 里。为什么这样分见[设计](../../docs/design/2026-12-24-plugins.md#插件之间怎么联动)。

### 存储

插件要存的东西都放进 `editor.storage`，不要自己用 `localStorage` 或 IndexedDB：这样宿主能换地方、能同步、能导出，也能在删文档时一起删掉。

```ts
const notes = editor.storage.collection<Note>("review/notes", {
	doc: editor.storageKey, // 属于这一篇；不写就是对所有文档的
	read: (value) => (isNote(value) ? value : null), // 别的版本存的、坏了的：返回 null 跳过，不会删
});
await notes.put({ key: note.id, value: note }); // 几条一起给，要么全存要么全不存；存不下会 reject
const all = await notes.all(); // [{ key, value, at }]
await notes.remove(note.id);
const stop = notes.subscribe((changes) => {}); // 别的编辑器、别的标签页改了；自己改的不通知
```

- **名字写成“插件/东西”**，两段都以字母开头，否则报错。
- **一样东西一条**，不要把整个列表存成一条：两个标签页各改各的才不会互相盖掉。
- 值是 JSON 能表示的内容。密钥和密码加 `secret: true`，默认不进导出、不给同步。
- 没有 `storageKey` 的编辑器不知道是哪一篇，属于文档的东西就不要存，存了也找不回来。
- **丢了也不要紧的小事**（面板多宽、上次选的标签）用 `editor.storage.device.get(键)` 和 `set(键, 值)`：马上读得到，只在这台设备上，写不进去也不报错。

**宿主换地方存**：写一个驱动，交给 `storage` 选项。页面上的编辑器共用一个。

```ts
import { createEditorStorage, type StorageDriver } from "@yumg/yueditor/storage";

const driver: StorageDriver = {
	read: ({ name, doc, key }) => db.find({ name, doc, key }), // 没给的条件就是不限
	write: (records) => db.transaction((tx) => {
		for (const record of records) record.value === null ? tx.delete(record) : tx.put(record); // 键是 name + doc + key
	}),
	subscribe: (listener) => db.onRemoteChange(listener), // 可选：别处改了
	database: (name) => db.openKV(name), // 可选：正文、版本、同步进度（KVStore）。不写就还在浏览器里
};
const storage = createEditorStorage(driver);
createEditor("#editor", { storageKey: note.id, storage });
await storage.forgetDocument(note.id); // 笔记删了：插件存的一起删。正文和版本由你删
```

`storage.records()` 列出全部（默认没有密钥），`storage.subscribe()` 听到每次改动，`storage.merge(records)` 收下别处来的，同一条以后改的为准：同步和备份用这三个。`memoryDriver()` 只放在内存里，适合测试。为什么分成这几层见[设计文档](../../docs/design/2026-12-28-storage.md)。

### 导出和导入

`@yumg/yueditor/transfer` 把数据写成一个文件、再读回来。它没有界面：有哪些数据、会改掉什么由它说，问用户由你来问。

```ts
import { copyId, createTransfer, documentsOf, readArchive, settingsOf } from "@yumg/yueditor/transfer";

const transfer = createTransfer({
	storage: editor.storage,
	plugins, // 它们的 data 说明存了哪几类
	documents: documentsOf(editor), // 一个编辑器自己存的那一篇。应用有很多篇时，自己写 DocumentSource
	own: [settingsOf(editor)], // 编辑器的设置；应用自己的设置也放这里
	records: [stickers], // 可选：应用存在别处的一条条的东西，见下
	t: editor.t,
});

// 导出
const { parts } = await transfer.list(); // [{ id, title, count, secret, chosen }]
const file = await transfer.pack({ parts: ["document/text", "agent/memory"], password }); // Blob；密码可以不给

// 导入
const archive = await readArchive(file, password); // 不对时抛 ArchiveError，看 code
const found = await transfer.inspect(archive); // 每一类能怎么导入，各会加、改、留、去掉几条。不写任何东西
const { undo } = await transfer.unpack(archive, {
	parts: { "agent/memory": "merge", "document/text": "add" }, // 没写的不导入
	documents: { [id]: copyId() }, // 可选：存成一篇新的（要自己写的 DocumentSource）；null 是不要这一篇
});
await undo(); // 整个撤回；加进来的版本留在历史里
```

- **三种方式**：`merge` 两边都留，同一条后改的算；`add` 只加这里没有的；`replace` 变成文件里的样子，只有这里有的会去掉。正文只有 `add` 和 `replace`，版本历史只有 `add`。`modes` 的第一项最稳妥。
- **不写 `parts` 就导出 `chosen` 的那些**。密钥（`secret`）默认不选，没有密码时不让导出。
- **`ArchiveError` 的 `code`**：`format` 不是这种文件，`newer` 是更新的版本做的，`locked` 要密码，`password` 密码不对或文件被改过，`unsealed` 有密钥却没给密码，`insecure` 页面不是 https、不能加密。
- 坏掉的部分跳过，`archive.skipped` 说有几处。导入中途失败，已经写的会还原。
- 导入说明、技能、外部工具会影响助手怎么做，**文件是别人给的就先提醒用户**。
- `documentsOf` 只管一篇：文件里的那篇编号不同时，用 `documents: { [文件里的编号]: editor.storageKey }` 对上。正文通过编辑器改，也能用撤销退回。

- `transfer.list({ documents })` 和 `pack` 一样可以只算某几篇，例如不算回收站里的。

**应用自己的东西**，不在 `editor.storage` 里的，有两种给法：

- **不能拆开的**（设置）放 `own`：只能整个换掉。
- **一条一条的**（贴纸、提醒）放 `records`：和插件的数据一样能合并、只加没有的、覆盖、撤回，这些都不用自己写。

```ts
const stickers: RecordSource = {
	name: "app/stickers", // 也是这一类的 id。写进文件里，定了就不要改
	title: "贴纸",
	read: async () => (await db.stickers()).map(({ id, ...value }) => ({ key: id, value })), // 可以带 doc、at
	write: async (records) => {
		// 只有要改的那几条；value 是 null 就是去掉。内容来自文件，要自己检查
		for (const { key, value } of records) value === null ? await db.remove(key) : await db.put(key, readSticker(value));
	},
};
```

- 不知道什么时候改的就不给 `at`：合并时留下这里的那一份。
- 写到一半失败，会再用原来的内容调一次 `write`，别的几类也退回。所以同一条写两次要没有问题。
- `secret`、`optional` 和插件的一样。

插件这样声明，读写和对比都不用自己做。`id` 写进文件里，定了就不要改：

```ts
data: [
	{ id: "review/notes", title: "review.data.notes", records: [{ name: "review/notes" }] },
	// keys：只要以这些开头的。secret：没有密码不能导出。optional：一开始不选
],
```

没有声明的数据归成“其余”一类，用插件的名字，不会漏掉。

### 加载时的画面

React 组件在读草稿时显示一个占位。插件可以用 `loading` 接管它：

```ts
definePlugin({
	name: "hello",
	loading(element, { label }) {
		element.textContent = label; // “正在加载编辑器…”，按界面语言
		return {
			ready(editor) {}, // 编辑器来了，element 已经不在了
			destroy() {}, // 到这里必须收拾干净
		};
	},
});
```

- 只在浏览器里，超过 0.3 秒才调用；更快就什么也不显示。服务端输出的仍是 `fallback`。
- `element` 盖满占位，不接收点击。返回 `null` 表示不管，轮到下一个插件；都不管时显示 `fallback` 或自带的转圈。报错也当作不管，编辑器照常出现。
- `ready` 在所有插件的 `setup` 之后、第一次显示之前执行。想在编辑器上面再演一会儿，把自己的元素放到别处。
- `destroy` 在编辑器卸载时执行，可能不止一次。
- 读屏软件用的文字由编辑器放好，插件不用管。
- 编辑器自己的代码还没下载时，插件也不在，这一段只能由宿主处理。`createEditor` 同步挂载，没有占位，不会调用 `loading`。

现成的例子是加载动画 [`@yumg/yueloading`](../loading/README.md)。

### 扩展已有的块

`extend` 里每个类型可以写下面这些，全都可以省略。不用插件、只想在整页改一种块时，直接调用 `extendBlock(type, { … })`，返回撤销它的函数；只改数据不改外观用 `extendSchema(type, { … })`（在 `core` 里）。类型可以在扩展之后才定义。

| 字段 | 作用 |
| --- | --- |
| `defaults()` | 新建这种块时多出来的 props |
| `toMarkdown(markdown, block, ctx)` | 收到它原来写出的 Markdown，返回改过的。列表项收到的是一项的文字，不含前面的 `- ` |
| `fromMarkdown(block)` | 刚从 Markdown 读出来的块；把 `toMarkdown` 写进去的取回来。返回新的块，不要改原来的 |
| `toHtml(html, block, ctx)` | 导出 HTML 和复制时用；没有写 `toView` 时，预览和只读渲染器也用 |
| `toView(html, block, ctx)` | 只给预览和只读渲染器：`html` 是这个类型画的，返回改好的。写了它，那里就不再问 `toHtml`。`ctx.locale` 是语言，`ctx.blocks`、`ctx.index` 是它在哪些块中间 |
| `plainText(text, block)` | 算作它的文字的内容，用于字数和标题 |
| `split(created, from)` | 在末尾按回车时新的一块要带上哪些 props。不写时只继承级别和对齐，**不会**带上插件自己的 props |
| `tasks` | 只对 `todo` 有用：给待办加了日期这类内容时，告诉 AI 工具怎样列出它们、怎样听懂说的日期（类型 `TaskRules`，从 `@yumg/yueditor/edit` 导出）。没有插件写它，助手就没有待办的工具 |
| `className(block)` | 加在整块上的类名 |
| `placeholder(block)` | 空的文本块里的提示：文案的键或文字 |
| `slots` / `components` | 画在块周围的内容，见下 |

几个扩展改同一种块时，按登记的顺序接着改：后一个收到前一个的结果。

#### 插槽

| 插槽 | 位置 |
| --- | --- |
| `prefix` | 文字前面，代替原来的圆点、数字、勾选框（文本块） |
| `end` | 文字后面，和第一行同一行（文本块） |
| `below` | 块的下面，左边和文字对齐 |
| `after` | 块后面单独一行；块被隐藏时它还在，适合放“还有 3 项”这类按钮 |

`slots` 用纯 DOM，写法和自定义块的 `render` 一样；`components` 用 React 组件，收到 `{ block, index, ordinal, readOnly }`。没有内容的插槽不占地方。

```ts
import { type DomBlockContext, extendBlock } from "@yumg/yueditor";

extendBlock("todo", {
	slots: {
		below: {
			render(el, ctx) {
				const draw = ({ block, editor }: DomBlockContext) => {
					const next = editor.getBlocks()[editor.store.indexOf(block.id) + 1];
					el.textContent = next ? "" : "最后一项";
				};
				draw(ctx);
				return { update: draw }; // 也可以返回 destroy()
			},
			// 除了自己的块，还用到了别的：返回值变了就重画
			watch: (editor, block) => editor.getBlocks().at(-1)?.id === block.id,
		},
	},
});
```

- 块自己变化、只读状态变化时总会重画。用到别的块、插件自己的设置时才需要 `watch`；它在每次修改后都会执行，要快，返回字符串、数字或布尔值。
- 文档以外的东西变了（设置、日期），调用 `editor.refresh()`，所有 `watch` 和按钮会重新算一次。
- `ctx` 是 `{ block, readOnly, editor, update(props), select(), openPanel(name, anchor?, data?) }`。
- 在插槽里按下按钮不会让正文失去光标，手机键盘不会收起。插槽里放输入框时可以正常打字。
- 列表项的 `below` 对齐到文字左边，靠的是 CSS 变量 `--fo-lead`（标记占的宽度）；自己换了 `prefix` 的宽度时，把它也改掉。

### 按钮

和 `toolbar`、`header` 里的自定义按钮（`CustomItem`）相同，多一个 `in` 说明出现在哪里：

| `in` 的字段 | 位置 | 取值 |
| --- | --- | --- |
| `keyboard` | 手机键盘工具栏 | `true`，或 `{ before?, after?, instead?, contexts? }`。`contexts` 不写时是 `text`、`selection`、`list`、`block` |
| `toolbar` | 格式工具栏 | `true`，或 `{ before?, after?, instead? }` |
| `header` | 顶栏 | `true`，或 `{ before?, after? }` |
| `corner` | 右上角，给打开[侧面板](#一直开着的侧面板)这类按钮。有顶栏时排在顶栏最后，编辑器不宽于 980px、按钮放不下时它留在原处，别的按钮在它左边滑，切掉的地方渐隐；没有顶栏时在格式工具栏的最右端；工具栏也没有、或工具栏在底部时，单独在右上角。手机这样窄的地方也一样，宿主不用自己再放一个；它不进键盘工具栏。页面在右上角有自己的按钮时，要给它让出位置。`"start"` 是左上角，规则一样，有顶栏时排在顶栏最前 | `true` 或 `"start"` |
| `inline` | 选中文字时的浮动工具栏 | `true` |
| `image` | 选中图片时的浮动工具栏，这时 `editor.getTargets()` 就是那张图片 | `true`，或 `{ before?, after?, instead? }` |
| `block` | 单独选中这几种块时的浮动工具栏，不管是哪个插件的块，`"image"`、`"sticker"` 也行。原来没有工具栏的会多出一条，见[选中一个块时的工具栏](#选中一个块时的工具栏) | `{ types, before?, after?, instead? }` |
| `menu` | 手柄菜单 | `true`，菜单里显示 `label`，没有时显示 `title` |

`before`、`after` 写内置项的名字或别的按钮的 `key`；没写、或那一项不在时放在最后。

`instead` 写一个内置项的名字，按钮就顶替它：做的事比它多时用，工具栏不会变长。按钮的 `visible` 返回 `false` 时，内置的那个会回来；宿主的列表里没有那一项时，按钮也不出现。

#### 选中一个块时的工具栏

块自己的写在 `toolbar` 里，不写就没有：

```ts
blocks: [{
	type: "math", /* … */
	toolbar: { items: ["math-edit", "|", "math-copy"], frame: ".my-view" },
}],
buttons: [{ key: "math-edit", title: "编辑", icon, in: {}, onClick: (editor) => open(editor.getTargets()[0]) }],
```

- `items` 是按钮的 `key`，自己的或别的插件的都行，`"|"` 是分隔线。按钮的 `state`、`visible`、`disabled` 照常。
- `frame` 是块里的一个选择器，工具栏贴着它；不写就贴着整块。
- 单独选中这一块、不是只读时才出现。移动、复制、删除别处已经有，不要放进来。

#### 手机的面板分组

有插件提供了 `group: "structure"` 的项，“＋”面板底部才多出三个标签，没有的话和原来一样：

- **常用**：最近插入过的 8 样；还没用过时先列出“结构”里的，再是图片、表格、待办、代码块。面板开着时顺序不变，下次打开才更新。
- **结构**：`group` 是 `"structure"` 的。
- **内容**：其余所有的，和没有分组时一样多。

停在哪个标签、最近插入了什么，记在这台设备上（`localStorage` 的 `folio:insert`），关掉面板或重新打开页面都还在。标签放在底部，是因为各组行数不同，面板从底部长出来，放在上面会跟着跳。

| 按钮的字段 | 说明 |
| --- | --- |
| `key` `title` `icon` `label` | 标识、提示文字（文案的键或文字）、图标、显示在图标旁边的字 |
| `onClick(editor, event)` | 点按 |
| `panel` | 点按时打开的面板名；再点一次关闭。可以和 `onClick` 同时有 |
| `active(editor)` `disabled(editor)` | 高亮、不可用；编辑器状态变化时重新计算 |
| `state(editor)` | 现在的样子和平时不同时，返回 `{ icon?, title?, label?, progress? }`，没写的照旧；返回 `null` 就是平时的样子。见下 |
| `visible(editor)` | 返回 `false` 时不出现，例如光标不在相应的块里 |

**图标的大小**由放它的地方定：`/` 和“＋”菜单里和内置图标一样大、对齐在同一条线上，SVG 上写的 `width`、`height` 不算数。画的时候用 `viewBox="0 0 24 24"`、1.7 的圆头线条，和内置的就是一套；画法见[浮岛的图标规范](../../docs/design/float-glass-ui.md#7-图标)。

**图标跟着状态变**：不用为每种状态各做一个按钮，再用 `visible` 换来换去。`progress` 把图标换成进度圈：0 到 1 是走了多少，`true` 是一直转，用在不知道要多久的事情上。

```ts
const upload = {
	key: "upload", title: "上传", icon: cloud, in: { image: true },
	state: (editor) =>
		job.failed ? { icon: cloudOff, title: "没传上去，再试一次" }
		: job.running ? { progress: job.done, title: `正在传，${Math.round(job.done * 100)}%` }
		: null,
	disabled: () => job.running, // 能不能按由它决定；想让人按一下停止，就不写
	onClick: (editor) => job.start(),
};
job.onChange = () => editor.refresh(); // 插件自己的状态变了，叫编辑器重新算
```

- 所有画按钮的地方都认它：各条工具栏、顶栏、角上、手柄菜单。宿主自己放的按钮（`CustomItem`）也能用。
- 有进度圈时按钮不变淡，读屏软件会听到 `aria-busy` 和当时的 `title`。设置了“减少动态效果”时转得慢。
- `state` 每次更新都会执行，要快；进度一秒来几十次的，自己先合并再 `refresh()`。

**宿主决定顺序**：在 `toolbar`、`header` 或 `keyboardToolbar` 的列表里直接写按钮的 `key`，它就出现在那个位置，不再看插件写的 `in`：

```ts
createEditor(el, {
	plugins: [todoPlugin()],
	keyboardToolbar: { list: ["todo", "todoDue", "todoImportant", "format", "undo", "redo"] },
});
```

### 面板

从按钮打开的小窗口。`panels: { 名字: { title, render } }`，`render(el, ctx)` 用纯 DOM，返回 `{ update?(ctx), destroy?() }`；或者写 `component`，用 React 组件，props 就是 `ctx`。

| `ctx` | 说明 |
| --- | --- |
| `blocks` | 它要改的块：打开时指定的，没指定就是光标所在或选中的，光标移动后跟着变 |
| `data` | `openPanel` 传来的内容 |
| `editor`、`close()` | 实例方法、关闭 |

编辑器决定它出现在哪里，插件不用管：

- **手机键盘工具栏在的时候**，和“插入”“文字样式”一样是工具栏的面板：按 `keyboardPanels` 顶替键盘或浮在工具栏上方，从按钮处长出来，关闭后键盘回来。选中整块时没有键盘，同样可用。
- **`floats: true` 的面板**总是浮在按钮旁边，手机上键盘先收起：给和光标所在的地方无关、关于整个页面的面板用，例如“更多”菜单和目录。
- **`follows: true` 的面板**用来打字、改旁边那个东西，例如公式的源码。打开后焦点在第一个输入框；旁边的东西变大变小、页面滚动，它都跟着；手机上贴在键盘上，和屏幕一样宽，正在改的东西留在它上面看得见。不管怎么关都会调用 `destroy`，在那里把写的存下来。旁边的东西可能很高时，用 `var(--fo-following-room)` 限制高度，它是面板旁边还剩多少。
- **其他时候**浮在按钮或 `anchor` 旁边。点外面、按 `Esc` 或再点按钮关闭；用键盘打开时，焦点进入面板，关闭后回到按钮。

面板里的按钮不会让正文失去光标。面板里要放输入框的话，手机上只在 `keyboardPanels: "popover"` 时合适；顶替键盘的面板会被自己叫出来的键盘盖住，所以尽量只用按钮。样式写在自己的类名下，颜色用 `--fo-*` 变量，外层的 `.fo-plugin-panel[data-panel="名字"]` 可以用来定宽度。

从别处打开：`editor.openPanel(name, { anchor?, blockIds?, data? })`，或插槽里的 `ctx.openPanel(name, anchor)`，后者自动带上所在的块。`anchor` 可以写成函数，给 `follows` 的面板用：那个元素可能会重新画出来。

### 菜单

几件事里选一件，不用自己画：给按钮和菜单项，位置、关闭、按键和外观由编辑器负责，换了 `skin` 也跟着变。宿主也能用。

```ts
const close = editor.openMenu({
	anchor: button, // 从哪个按钮打开
	label: "更多", // 读屏软件念的名字
	items: [
		{ label: "导入", icon: "<svg …>", run: () => {} },
		{ label: "删除", danger: true, run: () => {} },
	],
	onClose: () => {}, // 不管怎么关都会调用，在 run 之前
});
```

| 菜单项 | 说明 |
| --- | --- |
| `label` | 文案的键，或直接写文字 |
| `icon` | SVG 源码，在 React 里也可以是元素 |
| `danger`、`disabled` | 红字；不能选 |
| `run()` | 选了它。这时菜单已经关上，光标在原处 |

- **位置**：在按钮下方，放不下就到上方，总在屏幕内；比屏幕高时在里面滚动。页面滚动或窗口变了大小，它跟着按钮走；按钮滚出屏幕就关闭。
- **关闭**：点外面、`Esc`、`Tab`、再点同一个按钮、选了一项。点在正文里只关菜单，不会同时点开下面的东西；点工具栏的按钮则立刻有反应。
- **按键**：上下键选，跳过不能选的，到头了绕回来；关闭后焦点回到原来的地方。不按上下键时焦点不动，光标留在正文里。
- **同时只有一个**。按钮在插件的面板里时，点菜单不会把面板关掉，`Esc` 也只关菜单。
- 触屏上每行至少 44px 高。打开时按钮上写 `aria-expanded="true"`，关闭后是 `"false"`。
- 手机的返回键：把返回的函数交给宿主，按返回时调用。
- 有输入框、分段控件这类别的内容时，用[面板](#面板)。

### 夹在文字里的一个东西

公式、脚注、提到某人：在文字中间，但不是一个字一个字打的。光标一步走过去，退格一次删掉，点一下打开。

```ts
inline: [{
	key: "x-math",           // 文字上的标记，要以 x- 开头
	starts: "$",             // 在 Markdown 里可能以哪些字符开头
	read: (src, at) => null, // src[at] 开始的是一个，就返回 { text: 源码, end: 在哪里结束 }
	write: (text, { before, after }) => `$${text}$`, // 写成 Markdown；旁边的字也给你，免得连在一起读错
	view: (text) => html,    // 画出来的样子：编辑器、预览、只读渲染用同一个，要自己转义
	html: (text) => html,    // 复制和导出，那边没有你的样式；不写就用 view
	css: "…",                // view 的样式：编辑器里画在 shadow root 中，页面的样式进不去
	fromHtml: (el) => null,  // 粘贴的网页里，这个元素是一个，就返回源码
	wrong: (text) => undefined, // 同块的 wrong
	open(editor, piece) {},  // 点它，或 editor.openPiece("x-math")
}]
```

- `view` 返回的 HTML 原样放进页面，里面的换行不动；只有文字自己的换行才变成 `<br>`。
- 粘贴的纯文字里有它，整段就按 Markdown 读，不用自己写 `readPasted`。
- **存的就是一段文字**：内容是源码，带着你的标记。查找、字数、同步、版本都不用懂它；没装插件的编辑器显示源码，不会丢。
- 打字打到 `read` 认得的结尾时自动变成它，撤销一次回到打的字。普通文字里本来就像它的，写成 Markdown 时前面加反斜线。
- `open` 收到的 `piece`：`text`、`blockId`、`element`，`draft(text)` 只改显示、不动文档，`write(text)` 写进去（一步撤销，`""` 是删掉），`leave()` 把光标放回它后面。
- `editor.openPiece(key)`：光标旁有就打开，选中了文字就变成它，都没有就新建一个；不在写字时返回 `false`。
- 例子见 [`@yumg/yuemath`](../math/README.md)，为什么这样画见[设计](../../docs/design/2026-12-30-math.md#行内公式要补的核心接口)。

### 输入规则与粘贴

```ts
inputRules: [
	{ match: /\(c\)/, apply: () => ({ text: "©" }) },
	// 行首“!! ”变成危险提示框
	{ match: /^!! /, types: ["paragraph"], apply: () => ({ type: "callout", props: { variant: "danger" } }) },
],
```

每次打字后，看光标前的文字是不是以 `match` 结尾，不用自己写 `$`。`apply(match, block)` 返回 `{ text?, type?, props?, after? }`：匹配到的文字换成 `text`（不写就删掉），块换成 `type`、`props`；返回 `null` 什么都不做。`after(editor, id)` 在变好以后执行，例如打开这一块的面板。用输入法打的字在上屏之后检查，撤销一次回到打的原文。规则在内置的 `# `、`- ` 之前执行，`markdownShortcuts: false` 时也有效。

剪贴板有三个接口，都可以只写一个：

```ts
// 1. 自己读：在编辑器之前拿到剪贴板里的所有格式
readPasted: ({ html, text, files, getData }, tools) => {
	if (!text.startsWith("BEGIN:VEVENT")) return null; // 不认识，交给下一个插件，最后是编辑器
	return { blocks: [tools.createBlock("paragraph", {}, [{ text: titleOf(text) }])] };
},
// 2. 改已经读好的块
transformPasted: (blocks, editor) => blocks.filter((block) => block.type !== "divider"),
// 3. 改复制给别的程序的内容
transformCopied: ({ text, html }, blocks, editor) => ({ text, html: withStyles(html) }),
```

- `readPasted(data, tools)`：按 `plugins` 的顺序问，第一个返回内容的说了算。返回 `{ blocks }`，或 `{ text }`（插进光标所在的行，选中文字时粘贴网址会变成链接）；`null` 或空的内容表示不处理。`html`、`text` 没有时是 `""`，`getData(类型)` 读别的格式。手机键盘一次输入多行文字时也会问，这时只有 `text`。从编辑器复制的块不问，原样粘贴。
- `tools` 是做块要用的东西：`createBlock`、`parseMarkdown`（认得这个编辑器里的所有块类型）、`isMarkdown(text)`（有没有列表符号以外的 Markdown 语法，包括插件的：`parsers` 的 `sign` 和夹在文字里的东西）、`toRuns(blocks)`（把块变成表格单元格那样只能放文字的内容）、`marksOf(style)`（编辑器自己的 `span` 上的颜色和字号）、`pieceOf(element)`（网页上的这个元素是不是[夹在文字里的一个东西](#夹在文字里的一个东西)，例如公式；是就把返回的放进文字，里面的不用再读）、`editor`。
- `{ blocks, plain }`：有一部分是猜的时，`plain` 放没猜的样子。编辑器先插入 `plain`，再换成 `blocks`，各是一步撤销：猜错了，撤销一次就是 `plain`。光标在表格的单元格里时只用 `plain`；替换跨块选区或整块时只有一步撤销。
- `transformPasted(blocks, editor)` 收到粘贴内容转换成的块，返回要插入的块，所有插件依次执行。粘贴一行普通文字、网址和文件时不经过它。
- `transformCopied(copied, blocks, editor)`：`Ctrl/⌘ + C`、剪切和“复制全文”时执行。`text` 平时是 Markdown，“复制全文”时是不带符号的文字；编辑器自己的格式不经过它。“复制为 Markdown”也不经过，要的就是源码。

完整的例子是剪贴板插件 [`@yumg/yueclipboard`](../clipboard/README.md)，为什么这样分见[设计文档](../../docs/design/2026-12-27-clipboard.md)。

### 快捷键

```ts
keys: {
	"Mod-Shift-r": { label: "review.mark", run: toggle }, // 有 label 就列在快捷键帮助里
	"Alt-ArrowRight": (editor, event) => (canGo(editor) ? go(editor) : false),
}
```

修饰键有 `Mod`（苹果设备是 ⌘，其他是 Ctrl）、`Ctrl`、`Meta`、`Alt`、`Shift`，用 `-` 连接，最后是 `KeyboardEvent.key` 的名字，不分大小写。必须和按下的修饰键完全一致。它们在编辑器自己的快捷键之前执行，所以可以替换内置的；返回 `false` 表示这次不处理，交回给编辑器。输入法组字时和只读时不执行。

有 `label` 的默认列在帮助的“通用”里。键比较多的插件用 `keyHelp` 要一个自己的分组，排在 Markdown 之前：先是 `keys` 里有 `label` 的，再是 `items`。`items` 只是说明，不会执行，用来列出插件的卡片、面板自己处理的键：

```ts
keyHelp: {
	title: "agent.keys.title", // 文案的键，或直接写字
	items: [{ keys: "Mod-Enter", label: "agent.keys.now" }], // keys 也可以是几个
}
```

`getShortcuts()` 里这一组的 `id` 是 `plugin:` 加插件的名字。按钮的 `title` 和某个快捷键的 `label` 相同时，鼠标停在按钮上会带出那个键，例如“对话  ⌘J”；读屏软件读到的名字不变。

### 隐藏块

`editor.setHidden(owner, ids)` 让一些块不显示，用来做折叠、过滤：

- 块仍在文档里，Markdown、预览、导出、字数都不变，也不产生撤销步骤。
- 光标所在的块总是显示，离开后才隐藏。上下键越过隐藏的块，上移、下移也越过它们。
- 查找到隐藏的块、撤销后光标要回到那里时，会先显示出来。
- 每个 `owner`（用插件的名字）各有一份名单，再次调用是替换；传空数组全部恢复。插件被移除时自动清空。
- 跨过隐藏块选中文字再删除，中间隐藏的也会删掉，可以撤销。
- 删掉一些块之后，光标放到前面（没有就后面）看得见的一块，不放进隐藏的块；看得见的都删完了，就新建一个空段落。

### 在文字旁边显示东西

批注、校对、标记这类插件用。都**不写进文档**：Markdown、导出、字数、撤销都不受影响，正文也不会因为它们移动。

**一处**（类型 `DocPlace`）只有三种说法：

| 种类 | 是什么 |
| --- | --- |
| `{ kind: "text", block, from, to }` | 一块里的几个字；代码块里是代码的第几个字到第几个字 |
| `{ kind: "block", block }` | 整块：图片、附件、画板，或选中的块 |
| `{ kind: "cells", block, from: [行, 列], to: [行, 列] }` | 表格的一格或一片，两头都算 |

**`editor.getRange()`** 说出现在选中了哪里：一块里、跨几块、整块、表格的格子、代码，都是 `{ places, rect }`，没有选中时是 `null`。跨几块时每块一处，空的块跳过。`rect` 是它在窗口里的位置。`getSelection()` 只管编辑器自己的选择，一块里的选择是浏览器的，那时是 `null`，所以要用这个。

**`editor.placeAt(x, y)`** 说出窗口里的一点是哪里：正文是那个字（`from` 和 `to` 相同），表格是一格，代码是一行，其他是整块；点在块左右的空白处算那一块。

**`editor.annotate(owner, list)`** 显示一组，换掉这个 `owner`（用插件的名字）上次给的，传 `[]` 去掉。插件被移除时自动去掉。

```ts
editor.annotate("notes", [
	{
		id: "n1",
		places: [{ kind: "text", block, from: 4, to: 12 }], // 可以有几处，不必相连
		look: "mark", // 默认；"hint" 只有虚下划线，"none" 不画字，例如原来的字已经没有了
		label: "1", // 编号，在第一行末尾的右上角；不写就没有编号
		title: "备注 1", // 读屏念的，鼠标停在编号上也显示
		current: true, // 正在处理的那一个：颜色更深、下划线是实线、卡片在最前、有线连着
		line: false, // 不是正在处理的，也画出它的线
		news: false, // 编号右上一个蓝点
		busy: false, // 正在做：那几段外面转一圈虚线框
		status: "正在想", // 一句进度。底部只放得下一张卡片时，别的缩成写着它的小条，点了是 onOpen
		joins: [block], // 这几段有等着决定的改动时，说明和 ✕ ✓ 放进这张卡片，不另外有一张
		onOpen: () => toggle("n1"), // 点编号
		card: {
			render(element, { editor, where }) {
				// 往 element 里放自己的内容；where 是 "beside"（正文右边）或 "below"（底部）
				return { update() {}, destroy() {} };
			},
		},
	},
]);
```

- 紫色（`--fo-mark`），红、绿、黄、蓝已经是审阅的意思。两处叠在一起的字颜色更深。字用 CSS Highlight API 画；没有它的旧浏览器用垫在上面的淡色方块。表格的空格子、图片这类没有字的画虚线框。
- 编号在正文右边的空白里，几个挨着时往下排；手指能按的范围比看见的大。
- 卡片的外框、连线、互相让开、拖动由编辑器管，和[审阅](#审阅改动)的卡片在**同一列**里。正文右边不够宽时，只显示 `current` 的那一张，放在底部，键盘出来时在键盘上面，并把它说的那几个字滚到看得见。审阅的操作条也在时，排在它上面，审阅自己的那张卡片先让开。
- `joins`：审阅的部分在上，插件画的在下，中间一条细线。同一段写在几张卡片里的，放在 `current` 的那张，没有就放在第一张。底部有 `joins` 又不在做的不出小条，因为审阅自己的卡片在那里。
- 卡片的内容**只画一次**：再次调用 `annotate()` 只会叫 `update()`，里面的输入框、光标、正在组的字都不断。窗口变宽变窄、要从右边换到底部时才 `destroy()` 再 `render()`，所以写到一半的字要存在卡片外面。
- 卡片里打字、按键、点击、粘贴都不传给文档。按住卡片能拖，按钮、输入框和写了 `data-held` 的部分除外。
- 正文改了以后，**位置要插件自己跟着改**：在 `onChange` 里算好新的 `places`，再 `annotate()` 一次。正在组字的时候不重画，画着的会自己跟着字走。
- 那一块正显示成提议的改动时，不画字，编号留在旁边：两层颜色叠在一起没法读。
- 长文档只画看得见的，滚到了再画。这一部分的代码第一次用到时才下载；在 `setup` 里先调用一次 `annotate(名字, [])`，会趁空闲时先下好，第一张卡片马上就能打字。

**`editor.pick({ onPoint, onSelect, onLeave })`** 让人**只指不写**，传 `null` 结束：

- 点一下给出 `onPoint(place)`；拖选给出 `onSelect(range)`，选完就取消选中，好接着指下一处。手指选的停 0.8 秒没有再动才算，因为两头还可以拖。
- 这期间不能打字、粘贴、剪切，手机不弹键盘，点链接、勾待办、点图片都没有原来的作用。复制、滚动照常。
- 按 `Esc` 是 `onLeave()`，要不要结束由插件决定。

### 接着写的建议

停笔时用浅色字显示后面的话，由人决定要不要。什么时候问、怎么画、怎么接受都由编辑器管，插件只管给字：

```ts
setup(editor) {
	return editor.suggestWith({
		pause: () => 600, // 停多久算停笔，毫秒，每次都问
		async suggest({ blockId, text }, signal) {
			return (await ask(text, signal)) || null; // 没有就给 null
		},
		onAccept(part, whole) {}, // whole：全部接受了；否则是一个词
		onDismiss(why) {}, // "written"：自己打出了一样的字；"left"：不要
		arrow: () => false, // 可选：→ 也全部接受
		goesOn: () => false, // 可选：全部接受以后马上再问
	});
}
```

- **只在刚写过字、光标在一块文字的末尾时问**。输入法拼字时、表格的单元格里、只读时、`/` 菜单打开时不问。字数太少、标题里要不要，由插件决定，给 `null` 就行。
- `Tab` 全部接受，`⌘→`（`Ctrl→`）只要一个词，`Esc` 或写别的就是不要；触屏上点一下浅色字。没有建议时这几个键还是原来的作用。
- 打的字和建议开头一样时，建议变短，不重新问。写了别的、光标移走、切到后台、撤销或别处改了这一段，就消失，还没回来的 `signal` 会中止。
- **不是文档的一部分**：不保存、不计字数、不复制，`getMarkdown()` 里也没有。接受以后才写进去，是单独的一步撤销，但不会触发下一次提问。
- 同时只有一个，后来的换掉前面的；返回的函数去掉自己的。
- **`editor.suggestNow()` 马上问一次**，给按钮用：光标移到这一段的末尾，等的时候显示“…”，空的段落也行。插件的 `suggest` 收到 `wanted`，已经显示着一句时 `wanted.insteadOf` 是那一句，意思是换一个。返回 `"shown"`、`"nothing"`（没有给）、`"failed"`（`suggest` 抛了错）、`"nowhere"`（光标不在能接的地方）、`"left"`（等的时候人已经走开）。`pause()` 返回 `Infinity` 就是只有按按钮才问。
- **手机上**点一下浅色字是全部接受。用 `suggestNow` 要来的，键盘工具栏从按下时起换成四个图标按钮：✓ 全部、带虚线的小勾是一个词、转圈是换一个、✕ 不要（图标名 `Check`、`TakeWord`、`Another`、`Close`，外观可以替换）；等的时候前三个是灰的，“不要”可以取消。“一个词”能连着点。接着打字、全部接受或不要，原来的按钮就回来。停笔时自动给的不换，免得一直变；这时再调一次 `suggestNow`，是换出这四个按钮，不是换一句。刚换出来的 0.3 秒里按下去不算。`suggest` 旁边写 `another()`，“换一个”就由你去问，好说明为什么没有成。
- 换颜色：`.fo-rich[data-suggestion]::after`，默认是 `--fo-text-3`。

助手的[自动预测](../agent/README.md#设置)就是这样做的，为什么见[设计](../../docs/design/2026-12-29-prediction.md)。

### 正文两边的位置

插件在正文旁边放自己画的东西，又不是一个面板时（例如目录），先要地方：

```ts
editor.setRoom("outline", { right: 288 }); // 离编辑器的边多少 px，正文不进来
editor.setRoom("outline", null); // 不要了
const off = editor.subscribeRoom(({ width, cards }) => { /* 放得下什么 */ });
```

- 正文留在中间，只要两边够；不够就往旁边移，最后才变窄。移过去是动画（380ms），正文只排一次版。
- 几个插件都要时，每一边取最多的。插件拆掉时自动还回去。
- `width` 是编辑器的宽度，不算停在右边的侧面板。`cards`：正文右边有没有审阅、备注的卡片要显示，它们从正文的右边起要 312px，放不下就去底部。
- 东西自己画，放进 `editor.root`，位置自己定。对照视图和紧凑布局里没有地方，要了也不留。
- 样式里能读到 `--fo-left`、`--fo-right`（现在留了多少）。

### 一直开着的侧面板

对话、批注列表这类要一边写一边看的，用 `editor.openSide(panel)`。它和 `panels` 不同：点外面不会关，写字时一直在。

```ts
const chat: SidePanel = {
	name: "chat", // 插件的名字，或 "chat:别的"。插件被移除时自动关
	title: "chat.title", // 读屏念的，文案的键或文字
	header(element, side) {}, // 可选：顶上一行，在编辑器自己的按钮前面
	render(element, side) {
		// 往 element 里放内容；返回收拾的函数
		return () => {};
	},
	from: () => button, // 可选：从哪个按钮打开的，浮起时从那里长出来
	onClose() {}, // 可选：关了，不管怎么关的
};
const side = editor.openSide(chat);
side.look; // "docked" | "floating" | "sheet"
side.subscribe(() => {}); // 样子变了
side.close();
editor.getSide(); // 开着的是哪个；没有是 null
```

一次只有一个，再开另一个就换掉。传同一个对象是同一个面板：开着时什么也不做，正在收起时从当前位置回来。`panel` 对象要自己留着，不要每次新建。

| 样子 | 什么时候 | 大小和位置 |
| --- | --- | --- |
| 停靠 `docked` | 第一次；编辑器至少 740 px 宽 | 贴着编辑器右边，从上到下。360 px 宽，拖左边改成 300 到 640 px，正文至少留 440 px |
| 浮起 `floating` | 点顶行的按钮换过来；或者放不下停靠时自动（换样子的按钮这时不显示），变宽了自己回去。`layout: "compact"` 总是浮起 | 360 × 560，按住顶行拖，四边四角改大小，最小 300 × 280，离窗口的边至少 12 px |
| 升起 `sheet` | 窗口 ≤ 720 px 宽，或横着的手机 | 从底部升起，占屏幕高度的 58%，30% 到 92% |

- 连点两下边：回到第一次的大小。停靠的那条边能用 Tab 选中，`←` `→` 每次 16 px。
- 样子、大小、位置按 `name` 记在 `localStorage`（`folio:side:名字`），存不了时关掉页面就忘。窗口变小，浮起的跟着挪回来；记着的还是原来的位置，窗口变大就回去。
- **停靠时正文一次让开**，面板再滑进来，不逐帧重新折行；收起时面板滑完，正文才回来。正文先往左挪，给旁边的卡片留出位置（312 px），挪完了才变窄。因为折行变了，正在看的那一段会自己滚回原来的高度；已经在最上面的不滚。
- 编辑器放在一个跟着滚动的页面里时，停靠的面板一直在看得见的地方（`position: sticky`；不支持 `overflow: clip` 的 Safari 15 停在编辑器顶上）。
- **手机上手柄和 ✕ 分开**：顶上 24 px 高的整条都是手柄，只调高度，拖到底也停在 30%，不会关；轻点在 58% 和 92% 之间换；对读屏它是滑块，`↑` `↓` 每次 10%。✕ 只管关，44 px。拖动时没有动画，松手停在那里。
- **手机底部同一时间只有一样**：面板开着，审阅的操作条、状态栏、底部的卡片、选中整块时的工具栏不显示，不结束；选中的还选中着，关上面板工具栏就回来。在面板里打字，面板停在键盘上面；去正文里打字，面板先不显示，把地方让给键盘和工具栏，键盘收起后回来。
- 历史和修改记录打开时盖住它，关掉后还在。
- **页面自己放在编辑器右边上方的按钮**会被停靠的面板盖住。编辑器的 `onSide(width)` 在占的宽度变了时告诉页面，`0` 是没有停靠的，照着往左挪就行。用 `@yumg/float-glass` 时再写 `--ui-side-top`（例如 `11px`），面板的顶行就和这些按钮在一条线上；不写时从 `--ui-room-top` 以下开始。
- **内容只画一次**：换样子、窗口变化都不重画，输入框里的字、光标和滚到的位置都留着。面板的代码第一次用到时才下载，所以 `render` 可能晚一点才被叫到；收起时等动画走完才收拾，正在收起又打开的不重画。
- 打开时不动焦点，正文的光标还在；内容要焦点就在 `render` 里自己取。关掉时焦点若在面板里，电脑上回到正文原来的光标处，没有就回到 `from()` 的按钮；触屏只收起键盘。
- `Esc` 先给内容：内容处理了（`preventDefault` 或停止传播）就不关，没人处理才收起。组字时不算。
- 面板里的按键不触发插件的 `keys`，不管停靠还是浮起；要在里面也能用的键，内容自己监听。
- 按下顶行、手柄、边都不会让正文失去光标。内容里的按钮要自己拦 `mousedown`。
- `render` 的 `element` 是一列 flex，自己会滚，滚到头不带动页面；要固定输入框在底部，就在里面放一个 `flex: 1; min-height: 0; overflow: auto` 的列表。

| 动画 | 打开 | 收起 |
| --- | --- | --- |
| 停靠、升起 | 滑进来 360 ms，不过头 | 滑出去 240 ms |
| 浮起 | 从 `from()` 的按钮长出来 260 ms；没有按钮从右上角 | 缩回去 160 ms |

只动 `transform` 和 `opacity`，走到一半反过来就从当前位置往回。系统设了减少动态效果时只淡入淡出 150 ms。

顶栏里、工具栏里的按钮都有 `data-item="按钮的 key"`，`from()` 可以用它找到自己的按钮：`editor.root?.querySelector('[data-item="chat"]') ?? null`。按钮的 `active: (editor) => editor.getSide() === "chat"` 就有“开着”的样子，面板打开、收起时会重新算。

### 盖住正文

插件要暂时接管整页时，例如在文字上画，用 `editor.openCover(cover)`。文字留在原处、看得见，但写不了；插件的元素盖在全文上，跟着滚动；底部换成插件自己的工具栏。

```ts
const cover: Cover = {
	name: "pen", // 插件的名字，或 "pen:别的"。插件被移除时自动关
	title: "pen.title", // 读屏念的，文案的键或文字
	render(element, page) {
		// element 和编辑器一样宽、和全文一样高，所有的按下都给它。返回收拾的函数
		return () => {};
	},
	bar(element, page) {}, // 可选：底部的工具栏，自己没有样子，只有里面的东西接点击
	key: (event) => false, // 可选：按键。返回 true 表示用掉了
	back: () => false, // 可选：Esc 或返回键。返回 true 表示只关了里面的一样东西
	onClose() {}, // 可选：关了，不管怎么关的
};
const page = editor.openCover(cover); // 只读，或没有所见即所得模式时是 null
page.text; // 放着所有块的元素，和正文一样宽
page.scroller; // 滚动的元素
page.floatAt(y); // { index, line }：窗口高度 y 处的浮着的块插在第几个、从哪条线画起
page.words({ index, line }); // 那条线附近的字：某处标的是哪几个、它们现在在哪，见“浮着的块”
page.magnify(2, { x, y }); // 把文字画大，1 到 8 倍；窗口里的这一点不动，不写是中间
page.zoom; // 现在放大到几倍
page.scrollBy(x, y); // 滚动正文；到头了返回 false
page.close();
editor.getCover(); // 开着的是哪个；没有是 null
```

- 一次只有一个，再开另一个就换掉。在别的模式里打开，会先换到所见即所得。
- 打开时收起选区、菜单和手机上的侧面板，光标和键盘离开正文。文字不移动。
- 格式工具栏变淡、不能点；在底部的，以及手机底部的工具栏、状态栏、审阅的按钮，让出位置。顶栏照常能用。
- 正文和工具栏是 `inert`。插件的快捷键（`keys`）和编辑器的照常，先问 `cover.key`；输入框里打字不问。
- 会自己关：`Esc`、宿主的返回键（选项 `cover.onOpen` 给的 `close`）、换模式、变成只读、插件被移除。
- **触摸滚动要自己做**：元素上是 `touch-action: none`，手指的移动都给插件，用 `page.scrollBy` 滚。鼠标滚轮照常滚。
- **放大**：`page.magnify` 只是把文字画大，不重新折行；放大后上下左右都能滚。盖在上面的元素跟着变成一样大的范围，但它自己不放大，里面的线条、小条保持原来的粗细，插件按 `page.text` 的 `getBoundingClientRect()` 算位置就对。长文档一样能用。关闭时自动还原，正中间的那一段还在正中间。
- 工具栏等键盘收完再出现，460 ms 弹上来；离开时 160 ms 淡出，这时已经不能点。只动 `transform` 和 `opacity`；减少动态效果时只淡入。它里面的按钮不会拿走焦点，按键一直给 `cover.key`。
- 编辑器随内容长高、由外面的页面滚动时，工具栏贴着窗口底部（不支持 `overflow: clip` 的 Safari 15 停在编辑器末尾）。
- 工具栏给底部安全区留了位置，用 `--fo-safe-bottom`。
- 长文档里 `page.text` 只有看得见附近的块，`floatAt` 照样对。

现成的例子：[`@yumg/yueboard/page`](../board/README.md#直接在文字上画)。

## 构建

```bash
pnpm build
```

| 产物 | 内容 |
| --- | --- |
| `dist/index.js`、`dist/react.js`、`dist/core.js` 及分出的文件 | ESM，React 为 peer 依赖；完整编辑器按需加载的部分是单独的文件 |
| `dist/folio.standalone.js` | 内置 React 的单文件 ESM，不分包 |
| `dist/modular.js`、`dist/modular-react.js`、`dist/vue.js`、`dist/load-full.js`、`dist/features/*` | 模块化入口 |
| `dist/folio.iife.js`、`dist/folio.umd.js`、`dist/folio.umd.cjs` | 模块化 DOM 底座，浏览器全局接口是 `window.Folio.createModularEditor` |
| `dist/folio.full.iife.js`、`dist/folio.full.umd.js` | CDN 完整编辑器，内置 React 和 CodeMirror，不分包，暴露 `window.Folio.createEditor` 等接口 |
| `dist/folio.render.iife.js` | CDN 只读渲染器，内置分段渲染、高亮器和看大图，不分包，暴露 `window.Folio.renderDocument` 等接口 |
| `dist/style.css`、`dist/render.css`、`dist/modular.css`、`dist/toolbar.css`、`dist/counter.css` | 样式，JS 不会自动导入 |
| `dist/types` | 类型声明 |

## 模块化入口

`@yumg/yueditor/modular` 是另一套编辑器，不是完整编辑器的拆分版：基于浏览器的 contentEditable 和原生格式命令，**不依赖 React、React DOM 或 Vue**，没有块模型、标题、拖动手柄、浮动工具栏、斜杠菜单和 Markdown 快捷输入，内容是规范化的 HTML。只有页面里完全不能有 React、又只需要加粗列表这类基础格式时才用它；评论框等场景一般用完整编辑器的 `layout: "compact"`。

| 宿主 | 导入 | 依赖 |
| --- | --- | --- |
| 原生页面 | `@yumg/yueditor/modular` 的 `createModularEditor` | 无 |
| React | `@yumg/yueditor/modular-react` 的 `FolioModular` | 宿主的 React |
| Vue 3 | `@yumg/yueditor/vue` 的 `FolioVue` | 宿主的 Vue，不需要 React |
| 需要时再换成完整编辑器 | `@yumg/yueditor/load-full` 的 `mountFullEditor` | React、React DOM 和 `style.css` |
| 原生 `<script>` / CDN | `folio.iife.js` 或 `folio.umd.js` 的 `window.Folio.createModularEditor`，见 [CDN 引入](#cdn-引入) | 无，只有 DOM 底座 |
| Node CommonJS | `require("@yumg/yueditor/umd")` 的 `createModularEditor` | 可加载模块，挂载时需要 DOM |

### 功能和界面分开选择

不传 `extensions` 就是纯文本输入框，不请求任何可选代码。功能和界面是两层，都要显式选择：只装加粗不装工具栏时，仍可以用 `Ctrl/⌘ + B` 或 `await editor.run("bold")`；只装工具栏不装功能时，按钮调用的命令不存在。

```ts
import { createModularEditor } from "@yumg/yueditor/modular";
import { formatting } from "@yumg/yueditor/features/formatting";
import { toolbar } from "@yumg/yueditor/features/toolbar";
import "@yumg/yueditor/modular.css";          // 可选：输入区边框和占位文字
import "@yumg/yueditor/features/toolbar.css"; // 用默认工具栏时才需要

const editor = createModularEditor("#comment", {
	label: "评论正文",
	placeholder: "写下你的想法…",
	extensions: [
		formatting(["bold", "italic"]),
		toolbar([
			{ command: "bold", label: "加粗" },
			{ command: "italic", label: "斜体", appearance: "text" },
		]),
	],
	onChange: ({ text, html }) => form.setBody(html),
});
await editor.ready;
```

| 子路径 | 参数 | 作用与下载时机 |
| --- | --- | --- |
| `features/formatting` | `formatting(marks = ["bold", "italic", "strike"])`，可选 `underline` | 只注册所列格式，支持 `Ctrl/⌘ + B/I/U`；第一次使用时下载实现 |
| `features/lists` | `lists(kinds = ["bulletList", "orderedList"])` | 无序、有序列表；第一次使用时下载 |
| `features/links` | `links()` | `run("link", url)`、`run("unlink")`，只接受 http、https、mailto；没有输入框，地址由宿主提供 |
| `features/markdown` | `markdown()` | `await run("exportMarkdown")` 返回 Markdown；调用时下载序列化器。不是 Markdown 输入模式 |
| `features/snapshots` | `snapshots()` | `saveSnapshot`、`restoreSnapshot`、`compareSnapshot`，参数是快照名；快照只存在当前实例的内存里，对比时才下载对比算法 |
| `features/toolbar` | `toolbar(items)` | 顶部工具栏（不是选中浮动栏），挂载时下载 |
| `features/counter` | `counter(label = "characters")` | 编辑区下方的字符数，挂载时下载 |

工具栏的每一项是 `{ command, label, value?, appearance? }`：`command` 是已安装的命令名，`label` 是无障碍名称和提示，`value` 是固定传给命令的参数（如链接地址），`appearance` 默认用内置图标，`"text"` 显示文字；没有内置图标的命令显示文字，暂不支持传自定义图标，需要完全自己画的界面时不装工具栏，用自己的按钮调用 `editor.run()`（`mousedown` 时 `preventDefault()`，避免编辑区失去选区）。

`@yumg/yueditor/extensions` 统一导出了以上所有功能，方便但会把它们都打进同一个依赖图；在意首屏体积时用单独的子路径，并且只导入真正要用的功能。

### 选项与实例方法

| 选项 | 说明 |
| --- | --- |
| `extensions` | 功能和界面，挂载时确定，更换需要重新挂载（先 `getHTML()` 保存，换 `key` 后作为初值传回） |
| `label` | 编辑区的无障碍名称，默认 `"Editor"` |
| `placeholder`、`readOnly` | 编辑区为空时的提示文字（默认不显示，`false` 或空字符串也不显示）、只读；运行中可用 `update()` 修改 |
| `text`、`html` | 原生入口的初始内容，`html` 优先；纯文本模式会去掉格式 |
| `onChange({ text, html })` | 用户编辑后回调；初始化、`setText()` 和默认的 `setHTML()` 不回调 |

React 的 `FolioModular` 另有 `value`（受控 HTML）、`defaultValue`、`className`、`onReady(editor)`、`onError(error)`；Vue 的 `FolioVue` 支持 `v-model`、`defaultValue`，事件为 `update:modelValue`、`change`、`ready`、`error`，组件引用上也有 `editor`。

| 方法 | 说明 |
| --- | --- |
| `ready` | 扩展装好后 resolve；工具栏、字数统计下载失败时 reject |
| `getText()`、`getHTML()`、`getContent()` | 读取纯文本、规范化 HTML、`{ text, html }` |
| `setText(value)`、`setHTML(value, { notify? })` | 替换内容；`notify: true` 时触发 `onChange` |
| `update({ label?, placeholder?, readOnly? })`、`focus()` | 修改这三项、聚焦 |
| `hasCommand(name)`、`run(name, value?)` | 检查、执行命令；`run` 返回 Promise，命令实现下载失败时 reject，再次调用会重新下载 |
| `registerCommand(name, run)`、`mount("before" \| "after", node)`、`subscribe(listener)` | 写自定义扩展用：注册命令、在编辑区前后插入元素、订阅内容变化；都返回取消函数 |
| `destroy()` | 移除事件和 DOM，执行扩展的清理函数 |

自定义扩展是 `{ id, rich?, setup(editor) }`：`id` 在同一编辑器里唯一，`rich: true` 表示需要富文本（没有任何扩展设为 `true` 时编辑区是纯文本），`setup` 可以是异步的，返回的函数在销毁时调用。

### 样式

样式文件都要宿主自己导入，也可以完全不用，自己给 `.fo-m-surface`、`.fo-m-toolbar` 写样式。只改颜色时覆盖变量：输入区 `--fo-modular-border`、`--fo-modular-focus`、`--fo-modular-min-height`（默认 `5.5em`），工具栏 `--fo-toolbar-bg`、`--fo-toolbar-active-fg`、`--fo-toolbar-active-bg`、`--fo-toolbar-active-border`。

### 加载与失败

模块化入口没有自己的加载提示：命令实现下载失败时 `run()` reject，工具栏或字数统计下载失败时 `ready` reject，由宿主提示用户。注意只有宿主按需导入（例如用户选了“公告”才 `import("@yumg/yueditor/features/lists")`）才真正按需；静态导入了所有功能的页面会把它们都放进首屏。

格式命令依赖浏览器的 `execCommand`，目前有 Chromium 和 WebKit 的构建产物测试。前端的 HTML 白名单不能代替服务端校验。

### 看分包效果

```bash
pnpm --dir packages/folio build
python3 -m http.server 4178 --directory packages/folio
# 打开 http://localhost:4178/examples/modular.html
```

打开开发者工具的 Network 面板：不勾选任何模块时只请求 DOM 底座和一小块 HTML 规范化代码；勾选工具栏后请求界面，第一次点“加粗”时才请求格式命令。`e2e/modular.spec.ts` 对这些请求做了断言。

### 发包

首次建立公开包后，在 npm 包设置绑定 GitHub Trusted Publishing：
`yumengjh` / `editor-start` / `npm-publish.yml`。不配置长期 npm Token。
升级 `packages/folio/package.json` 版本并合入 `main` 后，打与之对应的版本 tag。
正式版本走 `latest`；预发布走 `next`。现有 GitHub Pages 工作流已取消，演示站由 Vercel 部署。

插件是另一个流程，手动触发：改好各自 `package.json` 的版本，合入 `main`，在 Actions → 发布插件 里写上文件夹名，勾上“发布到 npm”。不勾就只构建和试装：打好的包连同 npm 上的编辑器装进一个新项目，构建，在浏览器里打开。npm 上已经有的版本会跳过。第一次发一个新的包要用仓库 Secrets 里的 `NPM_TOKEN`，之后可以在 npm 上给它绑定 Trusted Publishing（`npm-plugins.yml`）。插件用到编辑器新加的接口时，先发编辑器，再发插件，并改插件的 `peerDependencies`。
