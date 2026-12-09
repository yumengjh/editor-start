# @yumg/yueditor

极简、基于块的 Markdown 编辑器，支持所见即所得、双栏对照、源码、预览四种模式。

- **任何页面都能用**：完整版 `createEditor(element, options)` 不要求宿主是 React 项目，但内部由 React 渲染；React 宿主也可直接用 `<FolioEditor />`。完全不带 React 时使用模块化入口。
- **样式全部隔离**：类名带 `fo-` 前缀，CSS 变量带 `--fo-` 前缀，只作用于编辑器根元素和它的浮层，不依赖、也不影响宿主样式（不需要 Tailwind）。
- **同一页面可以放多个编辑器**：状态、菜单、快捷键、文案都按实例隔离。
- **内置中英文案**，可以逐条覆盖，也可以接入你自己的 i18n。
- **可配置**：顶栏、工具栏、斜杠菜单、块类型、主题、存储、图片上传都能配置或替换。
- **核心不依赖框架**：`@yumg/yueditor/core` 只有文档模型、Markdown 转换、状态和撤销栈，可以在 Node 或 Worker 里使用，也可以接自己的视图层。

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
pnpm add @yumg/yueditor react react-dom   # 原生用法也需要 react / react-dom（作为运行时）
```

```ts
import "@yumg/yueditor/style.css";
```

编辑器默认撑满父元素高度（`height: 100%`，最小 18rem），请给容器一个高度。

### 原生 JS 宿主（挂载 React 渲染的完整版）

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

服务端渲染时组件只输出一个占位容器（可以用 `fallback` 指定占位内容），挂载到客户端后才创建编辑器，所以不需要再包一层 `lazy` 或 `ClientOnly`。

## 配置项

| 配置 | 说明 | 默认 |
| --- | --- | --- |
| `defaultValue` / `value` | 初始 Markdown / 受控 Markdown（变化时会更新文档，保留撤销历史；受控时每次修改都要生成整篇 Markdown，超大文档建议用 `defaultValue`） | — |
| `defaultBlocks` | 用块数组作为初始文档 | — |
| `onChange(change, editor)` | 每次修改文档后回调。`change` 为 `{ revision, origin, blockIds? }`，不带 Markdown（见下文“文档变化”） | — |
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
| `storageKey` | 自动将文档按块保存到 IndexedDB，模式、设置和主题保存在 localStorage。首次加载时会导入同键的旧草稿。保存会在停止输入约 0.5 秒后调度。不传则由你通过 `onChange` 自行保存 | — |
| `onSave(editor)` | `Ctrl/⌘+S`；用 `editor.getMarkdown()` 读取全文 | 有 `storageKey` 时保存到本地 |
| `uploadImage(file)` | 粘贴、拖入、选择的图片如何变成 URL | 转为 data URL |
| `confirm(message)` | 新建、导入前的确认，可返回 Promise | `window.confirm` |
| `versions` | 版本历史（见下文“版本历史”）：`true` / `false` / `{ auto: false }`（不自动保存，只保留手动保存的版本） | `true` |
| `layout` | `page`：撑满容器高度的文档工作台；`compact`：评论、回复等短内容用的输入框样式，自带边框、留白小，高度随内容在 `--fo-min-height`（默认 `6rem`）和 `--fo-max-height`（默认不限）之间变化，默认不虚拟滚动 | `page` |
| `className` / `style` | 根元素的类名 / 样式（`style` 仅 React） | — |

### 按场景开关功能

完整编辑器的每块界面都可以单独开关，不必为评论框另换编辑器。下面两份配置分别对应评论区和公告编辑，原生、React、Vue 写法见演示项目 `yueditor-examples`。

| 功能 | 配置 | 评论区 | 公告编辑 |
| --- | --- | --- | --- |
| 布局 | `layout` | `compact` | `page`（给容器固定高度） |
| 顶栏 | `header` | `false` | `["title", "spacer", "mode", "spacer", "undo", "redo", "\|", "history"]` |
| 格式工具栏 | `toolbar` | `["bold", "italic", "strike", "code", "\|", "link", "bulleted", "numbered", "quote"]` | 加上块类型、颜色、对齐、图片、表格等 |
| 左侧拖动手柄和 `+` | `blockHandles` | `false` | `true` |
| 选中文字浮动工具栏 | `inlineToolbar` | `false`（格式都在工具栏里） | `true` |
| `/` 斜杠菜单 | `slashMenu` | `false` | 传 id 数组只给需要的块 |
| Markdown 快捷输入 | `markdownShortcuts` | `true` | `true` |
| 状态栏（字数） | `statusbar` | `false` | `true` |
| 版本历史 | `versions` | `false` | `{ auto: true }` |
| 模式 | `modes` | 只用默认的所见即所得 | `["wysiwyg", "preview"]` |

这些开关都能在运行中修改：原生用 `editor.update({ blockHandles: false })`，React 改 props，不需要重新挂载。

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
	toolbar: ["bold", "italic", "strike", "code", "|", "link", "bulleted", "numbered", "quote"],
});
// 发布：comment.getHTML() 或 comment.getMarkdown()，然后 comment.setMarkdown("", { history: false }) 清空
```

### 按需加载

ESM 构建（`@yumg/yueditor`、`@yumg/yueditor/react`）把较重的部分拆成单独的文件，关掉的功能不下载，开着的功能第一次用到时才下载。配置和 API 不变，不需要额外设置。

| 部分 | 什么时候下载 | 不会下载的情况 |
| --- | --- | --- |
| 版本控制器（自动保存、IndexedDB） | 编辑器挂载后；此前调用 `saveVersion()` 等会等它加载完 | `versions: false` |
| 版本历史面板与对比 | 第一次打开历史时，鼠标移到历史按钮上会提前下载 | 不打开历史 |
| 虚拟滚动 | 文档超过 200 块时提前下载，超过 300 块启用 | 文档一直不长，或 `virtualize: false` |
| 源码 / 双栏视图 | 第一次切换到这两种模式时 | `modes` 里没有 `source` 和 `split` |
| 查找面板 | 第一次按 `Ctrl/⌘+F` 时 | `shortcuts: false` |

网络慢或断开时：下载超过 0.3 秒会在原位置显示“正在加载…”，超过 6 秒提示网络较慢；下载失败显示原因和“重试”按钮，编辑器其余部分照常可用，内容不受影响。浏览器会记住下载失败的模块，重试时会带上新的查询参数重新下载。提示文案在 `lazy` 下，可以用 `messages` 覆盖。

首次下载（不含 React）从 463 KB 降到 352 KB，gzip 后从 135 KB 降到 105 KB。`folio.standalone.js` 仍是一个文件，这些部分都打在里面。`e2e/chunks.spec.ts` 检查它们没有回到首次下载里，`e2e/lazy-loading.spec.ts` 模拟慢网络和下载失败。

完整编辑器内部用 React 渲染，Vue 等其他框架的页面同样会加载 React。只要一个不带 React 的最小输入框、不需要拖动手柄和浮动工具栏时，用下文的模块化入口。

## 实例方法（`FolioAPI`）

React 中通过 `ref` 获取，原生用法由 `createEditor` 返回（另有 `update` 和 `destroy`）。

| 方法 | 说明 |
| --- | --- |
| `getMarkdown()` / `setMarkdown(md, { history? })` | 读写 Markdown。`getMarkdown()` 按需拼接全文，复用未改动且列表上下文相同的块文本。生成结果缓存到下次修改。`history: false` 同时清空撤销栈 |
| `getBlocks()` / `setBlocks(blocks)` | 读写块数组 |
| `getHTML()` / `getTitle()` | 导出 HTML / 文档标题（第一个标题或第一行） |
| `getMode()` / `setMode()`、`getTheme()` / `setTheme()`、`getSettings()` / `setSettings()` | 视图状态 |
| `focus("start" \| "end")`、`undo()`、`redo()` | 编辑 |
| `insertBlock(type, props?)`、`setBlockType(type, props?)`、`toggleMark("bold")` | 和工具栏按钮相同的操作 |
| `download("md" \| "html")`、`openImport()`、`openHelp()` | 文件与帮助 |
| `saveVersion(name?)`、`listVersions()`、`openHistory()`、`restoreVersion(id)` | 版本历史：保存版本（可命名）、列出版本（新的在前）、打开历史面板、恢复版本（算一个撤销步骤；文档已经和这个版本相同时返回 `false`）。关闭了版本历史时，异步方法都会 reject |
| `updateVersion(id, { name?, note?, pinned? })`、`deleteVersion(id)`、`exportVersion(id)` | 管理版本：命名、备注、保留（空字符串清除名称或备注；返回更新后的版本，不存在时为 `undefined`），删除任意版本，把版本导出为 Markdown 文本 |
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
- **自动版本**：停止编辑 5 分钟后保存；一直在编辑时，每 30 分钟保存一次；页面隐藏时（比如切换标签页）也保存。内容和最新的版本相同时不重复保存。
- **安全点**：以下操作之后，立即把操作之前的文档存成一个版本：整篇替换（`setMarkdown`、`setBlocks`、受控 `value` 的外部变化、导入、新建文档）、一次改动超过 200 个块（比如删除或粘贴一大段，源码模式里的一次修改也算）、恢复版本。
- **存储**：设置了 `storageKey` 时存在 IndexedDB（按 `storageKey` 分库），刷新后还在；不设置时只存在内存里，关闭页面就没有了。块按内容去重，只保存改动过的部分。手动版本、命名过的版本和标记为保留的版本一直保留；其余自动版本一天之内的全部保留，更早的每小时（一周内）、每天（30 天内）、每周各留最新的一个。
- **历史面板**：版本按天分组，新的在前；连续的（未命名、未保留的）自动版本折叠在一起。可以保存当前文档（可命名），按名称和备注搜索，按“全部 / 已命名 / 自动 / 已保留”筛选。每个版本（自动版本也一样）都可以命名、写备注、保留（不会被自动清理）、导出为 Markdown、设为对比基准、删除；“多选”可以一次删除多个版本。给自动版本命名后，它和手动版本一样一直保留。
- **对比**：默认把选中的版本和当前文档对比，也可以和上一个版本对比；把另一个版本“设为对比基准”后，对比这两个版本（旧的在左），“交换左右”对调两边。有两种布局，按编辑器记住上次的选择（存在 `localStorage`，键为 `<storageKey>:versions:prefs`）：
  - **双栏**：左边是旧的一边，右边是新的一边，两栏顶部写着版本名和时间，按块逐行对齐、一起滚动。新增的块左边留空、右边标 `+`，删除的块右边留空、左边标 `−`，修改的块两边都标 `~`（左边标出删掉的文字，右边标出新加的文字），移动的块两边标 `↕` 并写出移到 / 移自第几块。宽度不到 900px 时自动改成单栏并提示。
  - **单栏**：新增的块标绿、`+`，删除的块标红并加删除线、`−`，修改的块标 `~` 并在行内标出增删。
  - 两种布局里，属性变化（标题级别、待办勾选、代码语言等）显示为标签，表格标出变化的单元格；连续未变化的块折叠成一行，可以展开；勾选“仅看改动”则完全隐藏未变化的块。用“上一处 / 下一处”或 `Alt/⌥+↑/↓` 在改动之间跳转。
- **恢复**：“恢复此版本”把整篇文档恢复成这个版本，算一个撤销步骤，撤销一次就回到恢复之前。和当前文档对比时，每个改动的块上还有“恢复此块”：放回删掉的块，把修改过的块恢复原样，删掉新加的块，把移动过的块放回原处。
- **只读**：`readOnly` 时可以查看、对比和导出版本，不能保存、恢复、命名、保留或删除。

```ts
const version = await editor.saveVersion("提交审阅前");
const versions = await editor.listVersions(); // [{ id, createdAt, kind, name, note, pinned, trigger, blocks, characters }, …]
await editor.updateVersion(version.id, { note: "已发给法务", pinned: true });
const markdown = await editor.exportVersion(version.id);
await editor.restoreVersion(version.id);
await editor.deleteVersion(versions[versions.length - 1].id);
```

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

内置工具栏项：`insert` `undo` `redo` `painter` `clearFormat` `blockType` `fontSize` `bold` `italic` `strike` `code` `color` `highlight` `align` `bulleted` `numbered` `indent` `outdent` `lineHeight` `todo` `link` `quote` `callout` `codeBlock` `table` `image` `divider`，`"|"` 为分隔线。

### Markdown 里的样式

Markdown 没有颜色、字号、对齐的语法，Folio 用两种在其他渲染器里也安全的写法保存，可无损往返：

- 文字颜色 / 背景色 / 字号：`<span style="color: #245bdb; background-color: #ffd00059; font-size: 19px">文字</span>`
- 对齐 / 行高 / 正文缩进：写在块末尾的注释里，`正文 <!-- indent: 1; align: center; line-height: 2 -->`，其他渲染器不会显示它。
内置顶栏项：`logo` `title` `mode` `undo` `redo` `toolbar` `outline` `focus` `file` `history` `settings` `help` `theme`。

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

Markdown 转换：不写 `schema.toMarkdown` 时，块会以 ```` ```block:video ```` 加 JSON 的形式无损保存；需要自定义语法时，提供 `schema.toMarkdown`、`schema.toHtml` 和 `schema.parsers`。含行内文本的块设 `schema.content: true`，再用 `registerTextBlock` 复用富文本编辑器。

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

## 构建

```bash
pnpm build   # dist/{index,react,core}.js（React 为 peer）、dist/folio.standalone.js（内置 React）、dist/style.css、dist/types
```

## 按需装配：原生 DOM / React / Vue

> 这是另一套轻量编辑器（基于浏览器的 contentEditable 原生命令），不是完整编辑器的拆分版：没有块模型、标题、拖动手柄、浮动工具栏、斜杠菜单和 Markdown 快捷输入。需要这些时用完整编辑器并按上文“按场景开关功能”配置。

完整参数和操作见[配置与使用手册](https://github.com/yumengjh/editor-start/blob/main/docs/modular-editor-configuration.md)，实现与分包边界见[设计与改动记录](https://github.com/yumengjh/editor-start/blob/main/docs/design/modular-editor.md)。

`@yumg/yueditor/modular` 是独立的 DOM 入口：只负责编辑、选区和扩展生命周期，
**不要求 React、React DOM 或 Vue**。评论框只是空扩展数组的一种用法。
功能和控件是两层。例如，只装加粗但没有工具栏，宿主仍可通过
`await editor.run("bold")` 或 Ctrl/⌘+B 做格式化。

```ts
import { createModularEditor } from "@yumg/yueditor/modular";
import "@yumg/yueditor/modular.css"; // 可选，也可以全部用宿主样式

const editor = createModularEditor("#comment", {
  label: "评论",
  placeholder: "写下你的想法…",
  onChange: ({ text, html }) => { /* 交给宿主表单保存 */ },
});
await editor.ready;
// editor.getText() / editor.getHTML() / editor.destroy()
```

想加功能和 UI 时，各自显式引入：

```ts
import { formatting } from "@yumg/yueditor/features/formatting";
import { toolbar } from "@yumg/yueditor/features/toolbar";
import "@yumg/yueditor/features/toolbar.css"; // 只有用工具栏才需要
const extensions = [
  formatting(["bold", "italic"]),
  toolbar([{ command: "bold", label: "加粗" }]),
];
// 将 extensions 传给 createModularEditor、FolioModular 或 FolioVue。
```

顶部工具栏只渲染配置中列出的命令，需要对应的功能扩展。常见格式有内置 SVG 图标与选区状态；
可用 `appearance: "text"` 改成文字按钮，自定义命令默认显示文字。省略工具栏扩展及其 CSS 即可不加载这套 UI。

| 独立入口 | 能力及加载时机 |
| --- | --- |
| `features/formatting` | 加粗、斜体、删除线、下划线可按配置选择，命令实现首次调用时载入 |
| `features/lists` / `features/links` | 列表、链接分别加载；`run("link", "https://…")` 可配自己的 URL 控件 |
| `features/markdown` | `run("exportMarkdown")` 时才载入序列化器 |
| `features/snapshots` | `saveSnapshot` / `restoreSnapshot` 为实例内存快照；只有 `compareSnapshot` 才载入差异算法 |
| `features/toolbar` / `features/counter` | UI 独立选择，挂载时载入；样式也可单独选 |
| `load-full` | `await mountFullEditor(el, options)` 时才加载现有完整编辑器；需要 React / React DOM 和完整 `style.css` |

`@yumg/yueditor/extensions` 是方便的统一导出；需要直接浏览器 ESM 或最小的依赖图时，
优先用上面的单模块子路径。一个命令可有自己的 UI，也可以没有 UI。
宿主可用 `EditorExtension.setup(editor)`、`registerCommand`、`mount("before" | "after", el)`
接自定义功能；返回清理函数会在销毁时执行。受控数据是规范化 HTML，初始内容也可用纯文本；
外部更新不重复触发写入回调。扩展配置在挂载时确定，更换配置请重新挂载。

**React（只依赖 React 宿主）**

```tsx
import { FolioModular } from "@yumg/yueditor/modular-react";
<FolioModular value={html} onChange={({ html }) => setHtml(html)} extensions={extensions} />;
```

**Vue 3（无 React 依赖）**

```vue
<script setup>
import { ref } from "vue";
import { FolioVue } from "@yumg/yueditor/vue";
import "@yumg/yueditor/modular.css";
const html = ref("");
</script>
<template><FolioVue v-model="html" label="反馈" /></template>
```

模块版不是完整编辑器的皮肤：它不加载虚拟滚动、持久化版本库、双栏长文档引擎，
这些仍在原完整入口。模块版自带浏览器输入、基础格式及可选内存快照；保存、上传、
权限和长文档交给宿主或完整入口。发布评论时，服务端仍应校验输出。
浏览器原生命令依赖 `execCommand`，当前有 Chromium 和 WebKit 的构建产物回归测试。

### 看分包效果

从仓库根目录：

```bash
pnpm install --frozen-lockfile
pnpm --dir packages/folio build
python3 -m http.server 4178 --directory packages/folio
# 打开 http://localhost:4178/examples/modular.html
```

开始不勾选任何模块，打开 DevTools → Network，刷新只会请求 DOM 入口和一小块
HTML 规范化代码；勾选工具栏后，再点「加粗」，可以分别看到 UI 与格式命令的请求。
`e2e/modular.spec.ts` 会对实际请求做断言。


### IIFE 与 UMD

`@yumg/yueditor` 的 ESM 子路径保留按需拆包。普通 HTML 不想用构建工具时，可直接给
`<script>` 引入包内 `dist/folio.iife.js`（或 `dist/folio.umd.js`），两者提供
`window.Folio.createModularEditor(...)`。它们只有 DOM 核心，不会把 React 或全部功能塞进来。
需要可选功能时，用 `import()` 加载相应 ESM 子路径，再把扩展配置传给同一个挂载 API。
CommonJS 环境可 `require("@yumg/yueditor/umd")`；挂载仍需要浏览器 DOM。

### 发包

首次建立公开包后，在 npm 包设置绑定 GitHub Trusted Publishing：
`yumengjh` / `editor-start` / `npm-publish.yml`。不配置长期 npm Token。
升级 `packages/folio/package.json` 版本并合入 `main` 后，打与之对应的版本 tag。
正式版本走 `latest`；预发布走 `next`。现有 GitHub Pages 工作流已取消，演示站由 Vercel 部署。
