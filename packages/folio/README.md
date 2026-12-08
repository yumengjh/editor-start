# @folio/editor

极简、基于块的 Markdown 编辑器，支持所见即所得、双栏对照、源码、预览四种模式。

- **任何页面都能用**：`createEditor(element, options)` 不需要宿主使用任何框架；React 项目用 `<FolioEditor />`。
- **样式全部隔离**：类名带 `fo-` 前缀，CSS 变量带 `--fo-` 前缀，只作用于编辑器根元素和它的浮层，不依赖、也不影响宿主样式（不需要 Tailwind）。
- **同一页面可以放多个编辑器**：状态、菜单、快捷键、文案都按实例隔离。
- **内置中英文案**，可以逐条覆盖，也可以接入你自己的 i18n。
- **可配置**：顶栏、工具栏、斜杠菜单、块类型、主题、存储、图片上传都能配置或替换。
- **核心不依赖框架**：`@folio/editor/core` 只有文档模型、Markdown 转换、状态和撤销栈，可以在 Node 或 Worker 里使用，也可以接自己的视图层。

```
packages/folio/src
├── core.ts / index.ts / react.ts   三个入口：纯逻辑 / 原生挂载 / React 组件
├── model/  markdown/  store/  i18n/  blocks/schemas.ts    ← 纯 TypeScript，不含 React
├── blocks/*.tsx  ui/  dom/                                 ← 视图层（内部使用 React）
├── FolioEditor.tsx  vanilla.tsx  define.tsx  options.ts   ← 组件、原生挂载、自定义块、配置类型
└── style.css                                               ← 唯一的样式文件
```

## 安装与引入

```bash
pnpm add @folio/editor react react-dom   # 原生用法也需要 react / react-dom（作为运行时）
```

```ts
import "@folio/editor/style.css";
```

编辑器默认撑满父元素高度（`height: 100%`，最小 18rem），请给容器一个高度。

### 原生 JS（不使用任何框架）

```ts
import { createEditor } from "@folio/editor";
import "@folio/editor/style.css";

const editor = createEditor("#editor", {
	defaultValue: "# 你好\n\n开始写作…",
	locale: "zh",
	onChange: (markdown) => save(markdown),
});

editor.getMarkdown();
editor.setMode("split");
editor.update({ theme: "dark" });  // 运行时修改任意配置
editor.destroy();
```

不经过构建工具时，可以直接引入已打包 React 的单文件版本：

```html
<link rel="stylesheet" href="/folio/style.css" />
<div id="editor" style="height: 600px"></div>
<script type="module">
	import { createEditor } from "/folio/folio.standalone.js";
	createEditor("#editor", { locale: "zh" });
</script>
```

### React

```tsx
import { FolioEditor, type FolioAPI } from "@folio/editor/react";
import "@folio/editor/style.css";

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
				onChange={(md) => setDraft(md)}
			/>
		</div>
	);
}
```

服务端渲染时组件只输出一个占位容器（可以用 `fallback` 指定占位内容），挂载到客户端后才创建编辑器，所以不需要再包一层 `lazy` 或 `ClientOnly`。

## 配置项

| 配置 | 说明 | 默认 |
| --- | --- | --- |
| `defaultValue` / `value` | 初始 Markdown / 受控 Markdown（变化时会更新文档，保留撤销历史） | — |
| `defaultBlocks` | 用块数组作为初始文档 | — |
| `onChange(md, editor)` | 每次修改后回调 | — |
| `onReady(editor)` | 挂载完成 | — |
| `mode` / `defaultMode` / `onModeChange` | 视图模式：`wysiwyg` `split` `source` `preview` | `wysiwyg` |
| `modes` | 模式切换中提供哪些模式 | 全部四种 |
| `theme` / `defaultTheme` / `onThemeChange` | `light` `dark` `auto` | `auto` |
| `settings` | 初始显示设置：`width` `font` `outline` `focusMode` `typewriter` `syncScroll` `toolbar` `inlineToolbar` | — |
| `locale` | `zh`、`en` 或用 `registerLocale` 注册的语言 | `en` |
| `messages` | 覆盖任意文案（部分对象即可） | — |
| `translate(key, vars)` | 接入外部 i18n，返回 `undefined` 表示使用内置文案 | — |
| `placeholder` | 空段落的占位文字 | 内置 |
| `header` | 顶栏：`true`（默认项）/ `false` / 自定义项数组 | `true` |
| `toolbar` | 格式工具栏：`true` / `false` / 自定义项数组 | `true` |
| `statusbar` | 底部状态栏 | `true` |
| `logo` | 顶栏 Logo：SVG 字符串 / React 元素 / `false` | 内置 |
| `readOnly` | 只读 | `false` |
| `slashMenu` | `/` 菜单；传 id 数组只提供这些块，如 `["paragraph","h1","bulleted"]` | `true` |
| `inlineToolbar` | 是否提供选中文字时的浮动工具栏（用户还可以在“显示设置”里开关，设置会持久化） | `true` |
| `blockHandles` | 块左侧的拖动手柄和 `+` | `true` |
| `markdownShortcuts` | 行首 `# ` `- ` `> ` 等自动转换 | `true` |
| `shortcuts` | 编辑器级快捷键（`Ctrl+S` `Ctrl+/` `Ctrl+Shift+1–4`），只在编辑器内生效 | `true` |
| `dropImport` | 拖入 `.md` 文件导入 | `true` |
| `storageKey` | 用 localStorage 自动保存文档、模式、设置和主题；不传则由你通过 `onChange` 自行保存 | — |
| `onSave(md, editor)` | `Ctrl/⌘+S` | 有 `storageKey` 时保存到本地 |
| `uploadImage(file)` | 粘贴、拖入、选择的图片如何变成 URL | 转为 data URL |
| `confirm(message)` | 新建、导入前的确认，可返回 Promise | `window.confirm` |
| `className` / `style` | 根元素的类名 / 样式（`style` 仅 React） | — |

## 实例方法（`FolioAPI`）

React 中通过 `ref` 获取，原生用法由 `createEditor` 返回（另有 `update` 和 `destroy`）。

| 方法 | 说明 |
| --- | --- |
| `getMarkdown()` / `setMarkdown(md, { history? })` | 读写 Markdown；`history: false` 同时清空撤销栈 |
| `getBlocks()` / `setBlocks(blocks)` | 读写块数组 |
| `getHTML()` / `getTitle()` | 导出 HTML / 文档标题（第一个标题或第一行） |
| `getMode()` / `setMode()`、`getTheme()` / `setTheme()`、`getSettings()` / `setSettings()` | 视图状态 |
| `focus("start" \| "end")`、`undo()`、`redo()` | 编辑 |
| `insertBlock(type, props?)`、`setBlockType(type, props?)`、`toggleMark("bold")` | 和工具栏按钮相同的操作 |
| `download("md" \| "html")`、`openImport()`、`openHelp()` | 文件与帮助 |
| `subscribe(listener)` | 监听文档变化，返回取消函数 |
| `store` | 底层 `EditorStore`，需要更细的控制时使用 |

## 自定义

### 文案

```ts
createEditor(el, {
	locale: "zh",
	messages: { blocks: { h1: "大标题" }, placeholder: { paragraph: "写点什么…" } },
});

// 新增语言：传入完整的文案表（以内置 en 为模板）
import { en, registerLocale } from "@folio/editor";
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

### 顶栏与工具栏

两者都接受数组：内置项用字符串，`"|"` 是分隔线，顶栏里的 `"spacer"` 把后面的项推到右侧。自定义按钮的 `icon` 用 SVG 字符串（React 中也可以传元素）：

```ts
import { DEFAULT_HEADER, DEFAULT_TOOLBAR } from "@folio/editor";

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
			disabled: (editor) => editor.getMarkdown().trim() === "",
		},
	],
});
```

内置工具栏项：`insert` `undo` `redo` `painter` `clearFormat` `blockType` `fontSize` `bold` `italic` `strike` `code` `color` `highlight` `align` `bulleted` `numbered` `indent` `outdent` `lineHeight` `todo` `link` `quote` `callout` `codeBlock` `table` `image` `divider`，`"|"` 为分隔线。

### Markdown 里的样式

Markdown 没有颜色、字号、对齐的语法，Folio 用两种在其他渲染器里也安全的写法保存，可无损往返：

- 文字颜色 / 背景色 / 字号：`<span style="color: #245bdb; background-color: #ffd00059; font-size: 19px">文字</span>`
- 对齐 / 行高 / 正文缩进：写在块末尾的注释里，`正文 <!-- indent: 1; align: center; line-height: 2 -->`，其他渲染器不会显示它。
内置顶栏项：`logo` `title` `mode` `undo` `redo` `toolbar` `outline` `focus` `file` `settings` `help` `theme`。

### 自定义块

`defineBlock` 同时注册数据结构、Markdown 转换、视图和斜杠菜单项，原生用法和 React 用法都适用。视图可以用纯 DOM 渲染：

```ts
import { defineBlock } from "@folio/editor";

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

也可以用 React 组件（从 `@folio/editor/react` 引入）：`defineBlock({ type, component: MyBlock })`，组件接收 `{ block, readOnly }`，通过 `useStore().updateProps(block.id, …)` 修改数据。

Markdown 转换：不写 `schema.toMarkdown` 时，块会以 ```` ```block:video ```` 加 JSON 的形式无损保存；需要自定义语法时，提供 `schema.toMarkdown`、`schema.toHtml` 和 `schema.parsers`。含行内文本的块设 `schema.content: true`，再用 `registerTextBlock` 复用富文本编辑器。

### 只用核心

```ts
import { EditorStore, parseMarkdown, serializeHtml } from "@folio/editor/core";

const html = serializeHtml(parseMarkdown(markdown));   // 服务端渲染文章
const store = new EditorStore(parseMarkdown(markdown)); // 带撤销栈的文档状态
```

## 构建

```bash
pnpm build   # dist/{index,react,core}.js（React 为 peer）、dist/folio.standalone.js（内置 React）、dist/style.css、dist/types
```
