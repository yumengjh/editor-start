# 分包、按需加载与加载失败的处理

本文给维护者看：编辑器包拆成了哪些文件，每部分什么时候下载，哪些是自动的、哪些能配置，网络慢或下载失败时界面怎样反应，以及怎样确认这些边界没有退化。使用者需要的配置写在 [包 README](../../packages/folio/README.md)。

## 两套编辑器

`@yumg/yueditor` 里有两套互相独立的编辑器，分包方式不同。

**完整编辑器**（`@yumg/yueditor`、`@yumg/yueditor/react`）是块模型的 Markdown 编辑器，内部用 React 渲染，原生页面通过 `createEditor()` 使用，React 页面用 `<FolioEditor />`，Vue 等其他框架用 `createEditor()` 包一层。评论框、公告编辑这类场景也用它，靠配置关掉不需要的界面（`layout: "compact"`、`header: false`、`blockHandles: false`、`inlineToolbar: false` 等）。分包由编辑器自己决定，使用者不用写 `import()`。

**模块化入口**（`@yumg/yueditor/modular`、`/modular-react`、`/vue`、`/features/*`）是另一套基于 contentEditable 和浏览器原生命令的最小编辑器，不依赖 React，没有块模型、拖动手柄、浮动工具栏和斜杠菜单。它的每个功能是一个单独的子路径，宿主选了哪些就打包哪些，命令实现在第一次调用时才下载。

两套之间没有依赖：模块化入口不会把完整编辑器带进来，完整编辑器也不使用模块化入口的代码。`@yumg/yueditor/load-full` 是模块化页面在需要时再加载完整编辑器的入口。

## 完整编辑器的分包

ESM 构建（`dist/index.js`、`dist/react.js`）首次下载 29 个文件，约 616 KB，gzip 后约 195 KB（不含 React，2026-12-25 实测）。以下几部分拆成单独的文件，文件名按内容命名，方便在 Network 面板里辨认：

| 部分 | 文件 | 大小（gzip） | 什么时候下载 | 怎样关掉 |
| --- | --- | --- | --- | --- |
| 版本控制器（自动保存、IndexedDB、块级对比） | `versionsRuntime-*.js`、`compare-*.js` | 约 12 KB | 挂载后立即开始；此前调用 `saveVersion()` 等方法会等它下载完 | `versions: false` |
| 版本历史面板与对比视图 | `VersionsOverlay-*.js`、`inlineDiff-*.js` | 约 20 KB | 第一次打开历史时；鼠标移到历史按钮上或按钮获得焦点时提前下载 | 不打开历史，或 `versions: false` |
| 虚拟滚动 | `virtualRuntime-*.js`、`VirtualList-*.js` | 约 7 KB | 文档超过 200 块时提前下载，超过 300 块启用 | `virtualize: false`；`layout: "compact"` 默认不启用 |
| 源码与双栏视图 | `SourceViews-*.js` | 约 5 KB | 第一次切换到源码或双栏模式时；鼠标移到模式按钮上或按钮获得焦点时提前下载 | `modes` 里不放 `source` 和 `split` |
| 大文档源码编辑器 | `CmSource-*.js`；ESM 构建里 `@codemirror/*` 是外部依赖，由应用的打包工具放进这个按需分包 | 约 6 KB，加上 CodeMirror 约 73 KB（演示站实测） | 超过 1000 块（`virtualSource: "auto"`）的文档进入源码或双栏模式时；鼠标移到源码或双栏按钮上时提前下载 | `virtualSource: false`，或文档不超过 1000 块 |
| 分段预览 | `VirtualPreview-*.js` | 约 6 KB | 文档超过 300 块（`virtualPreview: "auto"`）时提前下载 | `virtualPreview: false`，或文档不长 |
| 查找面板 | `FindPanel-*.js` | 约 2 KB | 第一次按 `Ctrl/⌘ + F` 时 | `shortcuts: false` |
| 表情面板与表情数据 | `EmojiPanel-*.js` | 约 9 KB | 第一次打开表情面板时 | `emojis: false` |
| 裁剪图片的页面 | `openSheet-*.js`、`CropFrame-*.js` | 约 5 KB | 第一次点“裁剪和旋转”时 | 不打开就不下载 |
| 键盘工具栏 | `KeyboardToolbar-*.js` | 约 10 KB | 触屏设备上挂载后开始；下载失败时保留原来的工具栏 | `keyboardToolbar: false`；非触屏设备不下载 |

所以按需加载分两类。一类完全自动：历史面板、源码视图、查找面板在用户第一次用到时才下载，虚拟滚动按文档长度决定，使用者不需要任何设置。另一类由配置决定是否存在：关掉对应的选项，那部分代码就不会被下载。没有"全部提前下载"的选项，也没有公开的预加载 API；需要时可以让用户先打开一次对应功能。

版本控制器是唯一挂载后立即下载的部分，因为自动保存从挂载时就开始计时。它和历史面板分开：只用自动保存、从不打开历史的页面不会下载面板。

虚拟滚动的代码在下载期间不画正文，超过 0.3 秒显示加载提示，到了直接画眼前的部分（2027-01-01 改）。原来不超过 1000 块时先完整渲染，到了再换成虚拟列表：画一遍只为了换掉，比等那 7 KB 还慢，换的时候滚动位置也会丢。从刷新到看见正文，在鱼忘里量（毫秒，手机是把电脑的处理器限慢 4 倍）：

| 块数 | 电脑，原来 | 现在 | 手机，原来 | 现在 |
| --- | --- | --- | --- | --- |
| 290 加示例 20 | 456–602 | 85–110 | 1099–1168 | 177–197 |
| 700 | 1064–1131 | 89–110 | 2636–2656 | 184–211 |
| 3000 | 141–305 | 125–136 | 285–303 | 284–318 |

代码也在第一次渲染时就开始下载，不等渲染完。两种情况仍然完整渲染：页面上本来就画着大半的文档，写着写着超过了 300 块（正在写的地方不能消失）；下载失败，且不超过 1000 块。

300 块以内仍然每次完整渲染，默认没有改。手机上 230 块就要 0.9 秒，宿主可以用 `virtualize: { after: 60 }` 提前，鱼忘就是这样。

`dist/folio.standalone.js` 是可以自托管的单文件 ESM，内置 React（约 428 KB gzip）。普通 `<script>` 可改用 CDN 完整版 `dist/folio.full.iife.js` 或 `dist/folio.full.umd.js`（各约 380 KB gzip）。这三份产物都内联 React、CodeMirror 和异步模块，浏览器首次下载整个脚本。

### 实现位置

懒加载的入口都放在主包里一个很小的文件中，重的部分只通过 `import()` 引用：

| 部分 | 主包里的入口 | 被懒加载的模块 |
| --- | --- | --- |
| 版本控制器 | `ui/versions/host.ts`（`VersionsHost.connect`） | `versions/integration/versionsRuntime.ts` |
| 历史面板 | `ui/versions/entry.tsx`（`HistoryButton`、`VersionsOverlay`） | `ui/versions/VersionsOverlay.tsx` |
| 虚拟滚动 | `ui/virtual/useBlockHeights.ts`（`useVirtualRuntime`）、`ui/BlockList.tsx` | `ui/virtual/virtualRuntime.ts` |
| 源码与双栏 | `ui/sourceViewLoader.ts`、`FolioEditor.tsx` 的 `Body` | `ui/SourceViews.tsx` |
| 查找 | `ui/find/Find.tsx` | `ui/find/FindPanel.tsx` |

主包里的代码不能静态导入这些模块，连只为了一个常量也不行，否则打包工具会把整个模块并回主包。只需要类型时用 `import type`。

## 网络慢和下载失败

懒加载的部分都通过 `ui/LazyPart.tsx` 显示加载状态：

- 下载在 0.3 秒内完成时不显示任何东西，避免闪一下。
- 超过 0.3 秒，在那部分原本出现的位置显示"正在加载版本历史…"（`role="status"`）。历史面板盖在编辑区上，源码视图占满视图区，查找提示浮在右上角，长文档提示在块列表里。
- 超过 6 秒，改为"版本历史还在加载，网络似乎较慢"，并给出"关闭"。
- 下载失败显示"版本历史加载失败，请检查网络后重试"（`role="alert"`），带"重试"和"关闭"。源码视图点关闭回到所见即所得。
- 编辑区和其他功能始终可用，文档内容不受影响。失败原因用 `console.error` 输出（"Folio: a part of the editor failed to load"），方便排查。

文案在 `lazy` 下（`lazy.loading`、`lazy.slow`、`lazy.failed`、`lazy.retry`、`lazy.close`、`lazy.parts.*`），跟随 `locale`，可以用 `messages` 覆盖。样式类是 `.fo-load-notice` 和 `.fo-load-card`，颜色用编辑器的 CSS 变量，跟随主题。

### 重试为什么要换地址

浏览器会记住下载失败的模块：同一个地址再 `import()` 会直接报错，不发请求，直到刷新页面。所以只是重新调用 `import()` 并不能重试。`ui/lazyImport.ts` 的 `retryableImport` 在第一次失败时从错误信息里取出模块地址（Chrome 和 Firefox 的错误信息里有），重试时在地址后加 `?folio-retry=N`，浏览器会当成新模块重新下载。错误信息里没有地址时，重试退回到再调用一次原来的 `import()`。Safari 的错误信息不带地址，这条退路在 Safari 上能否重试还没有验证。

各部分的重试接在不同的地方：

- **历史面板、源码视图、查找面板**：用 `lazyPart(load)` 包装的 React 懒组件，外面套 `LazyBoundary`（错误边界加 `Suspense`）。React 会一直记住失败的懒组件，所以 `lazyPart` 在失败后登记自己，点重试或重新打开那部分时换成新的懒组件。
- **版本控制器**：`VersionsHost` 记下失败（`view.failed`），`retry()` 重新下载。失败期间打开历史显示失败提示，`saveVersion()` 等方法以这个错误 reject。
- **虚拟滚动**：`useVirtualRuntime` 返回 `{ runtime, failed, retry }`。不超过 1000 块时失败也不影响，改成完整渲染；超过 1000 块时显示失败提示和重试。

### 编辑器本身的加载

编辑器自己的 JS 和 CSS 还没下载时，编辑器的代码不在页面上，什么也显示不了，这一段只能由宿主处理：给容器放一个骨架或提示，或者用 `React.lazy` 的 `fallback`。演示站首页在页面里写一小段脚本，先放加载动画，见[加载动画](2026-12-27-loading.md)。

代码到了以后，React 组件 `<FolioEditor />` 第一次渲染只输出占位容器 `.folio-loading`，挂载到浏览器后才创建编辑器；设置了 `storageKey` 时，从 IndexedDB 读草稿期间也显示这个占位。占位默认在 0.3 秒后显示转圈和"正在加载编辑器…"，`fallback` 可以换成别的内容，`fallback={null}` 不显示任何东西，插件的 `loading` 可以把它们都换掉。占位按 `layout` 预留高度：`page` 至少 18rem，`compact` 是文字区最小高度加上工具栏（有工具栏时），和挂载后的高度基本一致，页面不会跳动。

服务端渲染时也是这样：服务端只输出这个占位，不渲染正文，也不访问 `window`，所以不需要包 `ClientOnly`。需要把正文输出给搜索引擎时，在服务端用 `@yumg/yueditor/core` 的 `serializeHtml(parseMarkdown(markdown))` 生成 HTML。`createEditor()` 是浏览器 API，同步挂载，没有占位阶段。

## 模块化入口的分包

```text
宿主页面 ── @yumg/yueditor/modular（DOM 编辑底座，约 2 KB gzip）
   │            ├── modular-react / vue：框架适配，框架依赖只在各自入口
   │            └── extensions: [...]：宿主选择的功能
   │
   ├── features/formatting、lists、links、markdown、snapshots
   │       注册命令；第一次 run() 时才下载命令实现
   └── features/toolbar、counter
           界面；挂载时下载，CSS 另行导入
```

- `createModularEditor` 只负责编辑区、输入、选区、命令注册、HTML 规范化和销毁，不静态依赖框架、界面、默认 CSS 或完整编辑器。
- 功能扩展在 `setup` 里只注册命令名，实现放在 `modular/plugins/*`，第一次调用该命令时下载。加粗、斜体、删除线、下划线共用一个实现文件，不是每个按钮一个请求。快照的对比算法在第一次 `compareSnapshot` 时再单独下载。
- 工具栏和字数统计在挂载时下载。工具栏只负责显示按钮，点击时调用 `run()`，命令仍需要对应的功能扩展。
- 样式是独立文件（`modular.css`、`features/toolbar.css`、`features/counter.css`），JS 不会自动导入，宿主可以不用。
- IIFE 和 UMD 构建（`dist/folio.iife.js`、`dist/folio.umd.js`）只有 DOM 底座，暴露 `window.Folio.createModularEditor`。

按需的前提是宿主自己按需导入：页面如果静态导入了所有 `features/*`，打包工具会把它们都放进首屏，只是不调用而已。

模块化入口没有内置的加载提示，因为它没有自己的界面层。命令实现下载失败时 `run()` 以错误 reject，工具栏或字数统计下载失败时 `editor.ready` reject，由宿主决定怎样提示。下载同样经过 `retryableImport`：再次调用命令会重新下载；挂载阶段失败时重新挂载即可。

## 只读渲染器的分包

渲染器只显示文档，不带编辑功能，四个入口各自独立，互不引用：

| 入口 | 用途 | 首次下载（gzip，含静态依赖） | 按需下载 |
| --- | --- | --- | --- |
| `@yumg/yueditor/render` | 原生 DOM，`renderDocument` | 约 31 KB | 分段渲染核心约 10 KB（文档超过 300 块时）；看大图约 6 KB（指针移到图片上时，`images: false` 不下载）；高亮器约 9 KB（文档里有代码块且 `highlight` 不为 `false` 时） |
| `@yumg/yueditor/render-react` | `<FolioView>`，支持服务端渲染和接管 | 约 36 KB，不含 React | 同上 |
| `@yumg/yueditor/render-vue` | Vue 组件 | 约 31 KB，不含 Vue | 同上 |
| `@yumg/yueditor/render-server` | `renderToHtml`，同步生成 HTML，只在服务端用 | 约 41 KB | 无，高亮器静态打包进来 |
| `@yumg/yueditor/render.css` | 正文排版与主题，看大图的样式也在里面 | 约 7 KB | — |

- `renderToHtml` 放在单独的 `render-server` 入口，是因为它要同步高亮，必须静态引入高亮器。如果把它从 `render` 导出，浏览器端只要引入渲染器就会下载高亮器。
- 浏览器端的三个入口都不能静态依赖高亮器、分段渲染核心和看大图，`e2e/chunks.spec.ts` 会检查这一点。
- 渲染器不包含编辑器、工具栏、版本控制和 CodeMirror。

CDN 版 `dist/folio.render.iife.js` 面向直接用普通 `<script>` 的页面，将分段渲染核心、代码高亮器和看大图内联到同一个文件（约 40 KB gzip）。这样长文档和含代码块的文档只需要一个 JS 文件，CSS 仍单独引入。长文档仍仅渲染视口附近的分段。完整编辑器和模块化底座的 IIFE 也采用单文件输出，三个入口通过 `output.extend: true` 共用 `window.Folio`。

## 怎样确认边界没有退化

| 检查 | 内容 |
| --- | --- |
| `e2e/chunks.spec.ts` | 沿 ESM 静态 `import` 检查重功能仍按需下载，并检查单文件版不引用相对路径的分包。 |
| `e2e/lazy-loading.spec.ts` | 在演示站上用 `page.route` 拖慢或中断各部分的文件：历史面板、源码视图、查找、长文档的加载提示、失败提示、重试和关闭，以及下载很快时不出现提示。 |
| `e2e/compact.spec.ts` | 紧凑布局的高度变化；服务端渲染的占位和挂载后的高度基本一致。 |
| `e2e/modular.spec.ts`、`e2e/modular-adapters.spec.ts` | 模块化入口的实际请求：空底座不请求框架、功能和完整编辑器；界面在挂载时、格式命令在第一次使用时下载；React 和 Vue 适配器能挂载和销毁。 |
| `e2e/cdn.spec.ts` | 用纯 HTML 页面检查 CDN 编辑、源码模式、版本历史、代码高亮和分段渲染，验证 IIFE 共存及无额外 JS 请求。 |
| `scripts/check-npm-artifacts.mjs` | 检查 ESM 导出、CDN 默认入口、IIFE 全局合并、UMD 全局和 CommonJS 导出，以及只读 IIFE 的 React 边界。 |

在浏览器里看：打开开发者工具的 Network 面板，按上表的文件名观察什么时候出现；网速选 Slow 4G 可以看到加载提示，勾选 Offline 可以看到失败提示和重试。演示项目 `yueditor-examples` 的"文档编辑与按需加载"一节把这些按钮和下载记录放在了一起。

## 新增一个懒加载部分

1. 把重的代码放进单独的模块，用默认导出或命名导出暴露组件或函数。
2. 在主包里写一个很小的入口：`const importX = retryableImport(() => import("./X"))`；React 组件再用 `lazyPart(() => importX().then((m) => m.default))` 包装，渲染时套上 `LazyBoundary`，指定 `part` 和提示的位置 `kind`。
3. 在 `i18n/en.ts` 和 `i18n/zh.ts` 的 `lazy.parts` 里加上这部分的名字。
4. 在 `e2e/chunks.spec.ts` 的 `lazyParts` 里登记一个只在这部分代码里出现的字符串，在 `e2e/lazy-loading.spec.ts` 里加一条慢网和失败的用例。
5. 在包 README 的"分包与按需加载"表格和本文的表格里补上一行。

## 已知限制

- 重试在 Chrome 中验证过；Safari 的错误信息不带模块地址，重试能否成功还没有验证，最坏情况下需要刷新页面。
- 没有公开的预加载 API，也没有"全部提前下载"的选项。
- 完整编辑器内部用 React 渲染，Vue 等其他框架的页面使用它时同样会下载 React。
- CDN IIFE、UMD 和单文件 ESM `folio.standalone.js` 首次下载所选入口的完整脚本。

## 下载完之后同步渲染

`React.lazy` 的组件第一次渲染时一定会挂起，即使模块已经下载完；React 会把挂起之后的提交推迟到加载占位出现后约 300 ms。实测 1000 块文档第一次切到分段预览要 320 ms，其中分包下载只有约 3 ms，其余几乎都是这段等待。所以 `lazyPart` 记住已经下载完的组件：之后挂载时直接渲染它，不经过 `lazy`。是否同步在挂载时决定一次，组件类型不会在挂载期间改变。配合上表的提前下载，这几部分第一次打开时通常也不用等。
