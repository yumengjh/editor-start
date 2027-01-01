# Folio

**通用的富文本编辑器组件**，原生 JavaScript、React、Vue 都能用。小到评论框，大到几百万字的长文档，都是同一个编辑器。

**在线体验：<https://yueditor.yumg.cn/>**，不用注册，手机上也能打开。

<p align="center"><a href="docs/images/editor.webp"><img src="docs/images/editor.webp" width="640" alt="编辑器：上面一排工具，左边是大纲，正文里有图片、待办和表格，选中的字上方浮着格式按钮"></a></p>

- **一行代码就能用**：工具栏、`/` 菜单、大纲、查找、自动保存、版本历史都已经装好，不要的逐个关掉。
- **十万块也不卡**：约 500 万字的文档 0.6 秒打开，按键到显示约 5 毫秒，滚动 60 帧。见[性能](#性能)。
- **和 AI 一起改文档**：在正文里指出哪里要改，AI 的改动用红绿标在原处，接受了才算数。用自己的模型和密钥。见[人机协同编辑](#人机协同编辑)。
- **再复杂的改动也看得清**：文字比到字，表格比到格，代码按行，图片并排；换位置、互相矛盾、要一起决定的，都有各自的显示方式。
- **功能用插件加**：AI、长文档和 Word、待办、画板、粘贴增强各是一个包，整套外观也能换。见[插件](#插件)。
- **下载得少**：首次约 195 KB（gzip，不含 React），其余用到才下载；只显示文档时约 31 KB。
- **数据在自己手里**：默认只存在浏览器里；要多设备同步，就接进自己的后端，还可以端到端加密。
- **手机上也好写**：键盘上方的工具栏跟着光标变，跨段选字、拖动选格、双指调图片都能用。

[在线体验](#在线体验) · [用起来](#用起来) · [插件](#插件) · [编辑和版本](#编辑和版本) · [人机协同编辑](#人机协同编辑) · [功能](#功能) · [接入的细节](#接入的细节) · [参与开发](#仓库里有什么) · [已知限制](#已知限制)

## 在线体验

打开以后可以试试：

- **看 AI 怎么改**：右上角“⋯” → “审阅和试用 AI” → “模拟 AI 连着改几处”，改动一处处出现在正文里，逐处点 ✓ 或 ✕。
- **和 AI 对话**：点右上角的星光。默认是一个假的模型，不花钱，也不外发，只用来看过程。
- **在原处叫它改**：选中几个字，点工具栏的“标记”，写一句要怎么改。
- **换成真的模型**：点对话顶上的“假的模型” → “加一个连接…”，粘贴自己的 API key。密钥只存在这个浏览器里，由网页直接连模型的服务，不经过演示站；费用由那家服务收。在公用的电脑上，打开“关掉页面就忘掉密钥”。
- **换样子**：“⋯”里可以换主题（浅色、深色、跟随系统）、外观（浮岛、默认）和语言（中文、英文）。

写的内容保存在自己的浏览器里；想重来，点“审阅和试用 AI”里的“换回示例文档”。别的演示页见[演示站的其他页面](#演示站的其他页面)。

## 用起来

```bash
pnpm add @yumg/yueditor react react-dom   # 原生和 Vue 页面也需要 react、react-dom 作为运行时
```

```ts
import { createEditor } from "@yumg/yueditor";
import "@yumg/yueditor/style.css";

createEditor("#editor", { storageKey: "my-doc" }); // 自动保存在浏览器里，带版本历史
```

内容由块组成，标题、列表、待办、表格、代码、图片都是块；读写都是 Markdown。不同的场景这样用：

| 场景 | 用什么 |
| --- | --- |
| 评论框、公告、短表单 | 编辑器本身，`layout: "compact"`，关掉用不到的按钮 |
| 笔记、知识库 | 默认配置，设了 `storageKey` 就自动保存，自带版本历史；多设备同步接 [`packages/server`](packages/server/README.md) 或 [Rust 版](packages/server-rs/README.md)。笔记应用[鱼忘](https://github.com/yumengjh/yuwang)就是这样做的 |
| 论文、报告这类长文档 | 加文档插件：标题编号、题注、引用、分页、导出 Word 和 PDF |
| 让 AI 参与修改 | 加 AI 插件：标记、对话、逐处审阅，见[人机协同编辑](#人机协同编辑) |
| 审阅别人的修改 | 编辑器自带，`editor.review.show()` |
| 只显示、不编辑 | 只读渲染器 `@yumg/yueditor/render`，首次下载约 31 KB，可以在服务端生成 |

## 插件

编辑器自带写作要用的基本功能，其余的是一个个插件，用哪个装哪个，不装的不下载：

```ts
const todo = todoPlugin(); // 每个插件只创建一次
const agent = createAgent();

createEditor("#editor", { plugins: [todo, agent], skin: floatGlass });
```

| 包 | 加上什么 |
| --- | --- |
| [`agent`](packages/agent/README.md) | **AI**：在正文里标记、在右边对话，改动逐处审阅；在网页里直接连自己的模型。能加技能（SKILL.md）和说明（AGENTS.md），会记住你说过的事，能上网搜、生图、连外部的 MCP 工具，也能在停笔时用浅色字接着写（默认关） |
| [`document`](packages/document/README.md) | **长文档**：标题自动编号、题注、跟着编号变的引用、目录、改一处全文都变的样式、分页预览和 PDF、打开和存成 Word。演示站还没有装，当前情况见[设计](docs/design/2026-12-26-document.md) |
| [`todo`](packages/todo/README.md) | **待办**：日期、重要、步骤进度、收起已完成，还能取出文档里的所有待办；Markdown 用 Obsidian Tasks 的写法 |
| [`timetable`](packages/timetable/README.md) | **课程表**：周表和一天的课，单双周、大节、撞课提醒；自己填，把教务系统的课表贴进来，或者交给 AI 整理；还能取出“下一节在哪” |
| [`math`](packages/math/README.md) | **数学公式**：打 `$x^2$` 就是行内公式，`$$` 是单独一行；边写边看，写错说在哪里；手机上有一排常用符号。编辑器、预览和公开网页画出来一样 |
| [`mermaid`](packages/mermaid/README.md) | **图表**：用 Mermaid 写流程图、时序图、思维导图、甘特图等，从现成的小图开始改，边写边画；没有图的文档不下载引擎 |
| [`paper`](packages/paper/README.md) | **页面背景**：点阵、方格、横线或空白，在显示设置里选；存在文档里，编辑器、预览和公开网页一样 |
| [`outline`](packages/outline/README.md) | **目录**：宽窗口里在正文右边，收起后是一列短横，指针移过去像波浪一样变长，旁边出卡片；手机上是从左边或右边滑出来的抽屉。宿主自己的页（如别的笔记）也能放进来 |
| [`place`](packages/place/README.md) | **续读**：长文档再打开，就在上次离开的地方；别的设备后来又读过，提示一下，点了才过去。关闭、这台设备、所有设备，在显示设置里选 |
| [`images`](packages/images/README.md) | **图床**：图片传到自己的 GitHub 仓库或 S3，文档里只留地址；先存在文档里，传好再换，不会丢图；能看有哪些图、清理没人用的 |
| [`clipboard`](packages/clipboard/README.md) | **粘贴和复制**：认得网页、AI 对话、Word、Excel、VS Code 和手机 app 各自的写法，写成文字的 HTML 也变成内容；复制出去的表格、代码带样式 |
| [`board`](packages/board/README.md) | **无限画布**：手写、便笺、形状、连线、文本和图片，风格类似 iOS 的无边记。作为一个块放进文档，也能单独使用（原生、React、Vue、CDN）。同一个包里还有插件 `pageInk()`：像 Apple 备忘录那样直接在文字上画，也能贴便笺、形状、文字和图片，见[直接在文字上画](packages/board/README.md#直接在文字上画) |
| [`loading`](packages/loading/README.md) | **加载动画**：等编辑器时光标写出两行，来了以后停到标题后面；0.3 秒内加载完就不出现。约 4 KB |
| [`float-glass`](packages/float-glass/README.md) | **整套外观“浮岛”**：毛玻璃、细线条图标、从按钮里长出来的面板，开头那张图用的就是它。从笔记应用[鱼忘](https://github.com/yumengjh/yuwang)抽出来，也能单独用来做应用界面 |
| [`emoji`](packages/emoji/README.md)、[`fonts`](packages/fonts/README.md) | **字体**：让各种设备上的 emoji 看起来一样；给手机用的宋体、仿宋、楷体。用到哪些字才下载哪些 |

画板是一种块，浮岛是一套外观，字体只有样式；其余的都只用公开的[插件接口](packages/folio/README.md#插件)，你也可以照着写：新的块、对已有块的改动、按钮、面板、`/` 菜单项、快捷键、输入规则和文案，写在一个对象里就行。这些包都还没有发布到 npm，要从仓库的 `packages/` 里取。

## 编辑和版本

<table>
<tr>
<td width="50%" valign="top"><a href="docs/images/versions.webp"><img src="docs/images/versions.webp" alt="版本历史的双栏对比：左边是评审前，右边是当前文档，表格、文字和代码的差异逐行对齐"></a><br><b>版本对比，双栏</b>：先找出增删改移的块，再标出字词的差异，左右对齐着滚动</td>
<td width="50%" valign="top"><a href="docs/images/versions-single.webp"><img src="docs/images/versions-single.webp" alt="版本历史的单栏对比，只留下改过的五处"></a><br><b>单栏，仅看改动</b>：没变的收起来；可以整篇、单块或逐处恢复</td>
</tr>
<tr>
<td width="50%" valign="top"><a href="docs/images/split-dark.webp"><img src="docs/images/split-dark.webp" alt="深色主题下的双栏对照：左边是 Markdown 源码，右边是渲染的结果"></a><br><b>源码和结果并排</b>：滚动和光标互相跟着；深色、浅色和两种外观随时换</td>
<td width="50%" valign="top"><a href="docs/images/board.webp"><img src="docs/images/board.webp" alt="画板：便笺、流程图和手写"></a><br><b>画板</b>：在文档里插入一块无限画布，手写、便笺、形状和连线；也能单独使用</td>
</tr>
</table>

## 人机协同编辑

编辑器的一种用法是**面向复杂文档的人机协同编辑系统**（Human-AI Collaborative Editing）：人在正文里指出哪里要改，AI 提出改动，改动按红删绿加显示在原来的位置，由人一处一处决定。没有接受之前，文档一个字都不变。装上 [`packages/agent`](packages/agent/README.md) 就有。

让 AI 改一篇有表格、代码和几十个小节的文档，难的不是生成文字，而是**看清它改了什么、只留下想要的、不弄坏别的**。这里的做法是把 AI 当成提议的人，不是动手的人。

| 步骤 | 人 | AI |
| --- | --- | --- |
| 1. 指出 | 选中几个字、一格或一整块，附一句话；也可以直接在右边说 | 按标记的范围工作，不碰别处 |
| 2. 提议 | 照常写自己的，不用等 | 读全文、列计划、分步改，过程看得见，随时能停下或补一句 |
| 3. 审阅 | 逐处接受或拒绝，也能直接改它提议的字 | 改动显示在正文里，附上理由 |
| 4. 接着来 | 说“再短一点”，或撤回刚才的决定 | 在自己提的那一版上再改，新的换掉旧的 |

### 审查复杂的改动

一次改动常常同时动了文字、表格、代码和先后次序，还可能来自几个人。每一种都用合适的方式对比，直接显示在正文里（点图看大图）：

<p align="center"><a href="docs/images/review.webp"><img src="docs/images/review.webp" width="640" alt="一篇技术方案同时有两个人的提议：文字标到字，表格标到格，删掉一行，代码按行标出增删，旁边的卡片写着谁改的和为什么"></a></p>

<table>
<tr>
<td width="50%" valign="top"><a href="docs/images/review-code.webp"><img src="docs/images/review-code.webp" alt="代码里加了两行，改了一行，改过的部分颜色更深"></a><br><b>代码</b>：按行对比，行内再标出改了哪几个字</td>
<td width="50%" valign="top"><a href="docs/images/review-table.webp"><img src="docs/images/review-table.webp" alt="表格里加了一列，删了一行，改了两格"></a><br><b>表格</b>：加的列、删的行整条标出，其余标到格</td>
</tr>
<tr>
<td width="50%" valign="top"><a href="docs/images/review-conflict.webp"><img src="docs/images/review-conflict.webp" alt="同一段有两种改法，卡片里列出来让人选；下面一段的原文后来又改过，现在的和提议的并排"></a><br><b>互相矛盾</b>：两个人改了同样的字，或原文后来又变了，列出来选一种</td>
<td width="50%" valign="top"><a href="docs/images/review-group.webp"><img src="docs/images/review-group.webp" alt="接口改名涉及的三段都亮着，卡片上写着一起决定"></a><br><b>一起决定</b>：漏一处就会出错的，绑在一起接受或拒绝</td>
</tr>
<tr>
<td width="50%" valign="top"><a href="docs/images/review-move.webp"><img src="docs/images/review-move.webp" alt="两段换了位置，新旧位置写着同样的编号，用虚线连着"></a><br><b>换位置</b>：两头都标出来，写同样的编号，用线连着；又移又改的两样都标</td>
<td width="50%" valign="top"><a href="docs/images/review-picture.webp"><img src="docs/images/review-picture.webp" alt="旧的结构图是红底，新的结构图是绿底，左右并排"></a><br><b>图片</b>：新旧并排</td>
</tr>
</table>

- **一处一处决定**：每处有 ✕ ✓ 和理由，按住可以处理全部；要单独选的冲突不会被“全部接受”带过去。
- **三种看法**：“编辑”照常写字，“对照”看红绿，“改后”看全部接受以后的样子。
- **后来又改了原文也不怕**：改的是不同的字就自动合并，改到同样的字才停下来让人选。
- **能反悔**：接受是一个撤销步骤，撤回只退那一次决定，后来写的字都在。
- **有记录**：谁改的、为什么、怎么决定的，可以在修改记录里查。

这部分是编辑器自带的，和 AI 无关：同事的建议、旧版本也用它显示。接口是 `editor.review.show()`，见[审阅改动](packages/folio/README.md#审阅改动)。

### 叫 AI 改

<table>
<tr>
<td width="50%" valign="top"><a href="docs/images/marks.webp"><img src="docs/images/marks.webp" alt="正文里标了几处，编号贴着字；右边的卡片里一处正在改，显示着步骤，另一处已经改好等着决定"></a><br><b>在原处</b>：选中几个字按 <code>⌘⇧M</code>，在卡片里写一句“改短”。过程、回答和决定都在这张卡片上，最多 3 处同时做</td>
<td width="50%" valign="top"><a href="docs/images/collab.webp"><img src="docs/images/collab.webp" alt="左边是正文，AI 的三处改动用红色标出；右边是对话，列着计划、检查和用量"></a><br><b>在对话里</b>：对整篇说要求，看它列计划、分步改、对照要求再检查一遍</td>
</tr>
<tr>
<td width="50%" valign="top"><a href="docs/images/agent-start.webp"><img src="docs/images/agent-start.webp" alt="助手第一次打开的三个瞬间：光沿着窗口流动，中间一颗星；光往下收，内容显出来；星星落进发送按钮，荡开一圈光"></a><br><b>启动动画</b>：第一次打开时才下载对话的代码，等待时是一颗星；到了以后，光收成输入框，星星落进发送按钮。0.3 秒内就到的不显示，也可以关掉</td>
<td width="50%" valign="top"><a href="docs/images/phone.webp"><img src="docs/images/phone.webp" alt="手机上的两个画面：正文里的红绿对照，底部是上一处、下一处、拒绝和接受；对话从底部升起，上面仍看得到正文"></a><br><b>手机上</b>：对照和决定都在底部，拇指够得到；对话从下面升起，正文仍看得见</td>
</tr>
</table>

- **标记不写进文档**：不改 Markdown，正文前后改动时跟着原来的字走；同一段有几处要改时自动排队。
- **自己的模型和密钥**：在网页里直接连，不经过服务器；密钥只留在自己的设备上。
- **要求严格的，用“做到底”**：先列计划，一处一处改，改完再对照要求检查一遍，漏了的接着改。
- **能扩展**：技能（SKILL.md）、说明（AGENTS.md）、记忆、联网、生图、外部 MCP 工具。
- **长文档不整篇塞给模型**：超过四万字时先给大纲和附近的几节，别的由它自己去读。

用法见 [packages/agent/README.md](packages/agent/README.md)，为什么这样设计见[设计文档](docs/design/2026-12-26-agent.md)。网页之外的 agent 也能参与：[`packages/mcp-rs`](packages/mcp-rs/README.md) 让它们通过 MCP 读文档、提改动，每把密钥可以设成只能提议或能直接改。

> 图里的“假的模型”是演示站自带的，在网页里自己回答，不花钱，也不外发，点模型的名字可以换成自己的密钥。文档内容都是编的。这里的协同是**人和 AI**：几个人同时编辑同一篇的实时协作还没有，见[已知限制](#已知限制)。

## 功能

编辑器自带的功能。插件加上的见[插件](#插件)。

| 类别 | 内容 |
| --- | --- |
| 模式 | 所见即所得、双栏对照（源码 ⇄ 渲染，滚动与光标双向同步）、源码（高亮 + 行号）、预览；`Ctrl/⌘ + ⇧ + 1–4` 切换，换过去还在原来的地方；源码里的图片和附件只显示大小；专注模式、打字机滚动 |
| 块类型 | 正文、标题 1–6、无序 / 有序 / 待办列表（可嵌套）、引用、提示框（4 种，插入时选）、代码块（选语言、字号可改、GitHub 配色的语法高亮、自动换行、行号、行高亮、折叠、一键复制）、表格（合并单元格、单元格背景色、表头底色和外边框可选）、图片、附件、分割线 |
| 行内格式 | 粗体、斜体、下划线、删除线、行内代码、链接、文字颜色、背景色、字重、字号（列表和待办换行后沿用）；选中文字出现浮动工具栏 |
| 工具栏 | 顶部固定工具栏：块类型、行内格式、列表 / 引用、插入表格 / 图片 / 附件 / 表情 / 分割线；源码模式下插入 Markdown 语法；项目可配置、可加自定义按钮 |
| 手机 | 键盘上方的工具栏跟着光标变化（正文、选中文字、列表、表格、代码、图片），插入、文字样式、表格和表情面板代替键盘显示，按钮可配置；点按钮、点输入框不会放大页面（`touchZoom` 配置）；把系统选择手柄拖出一个块即可跨块精确选字，点“选择块”扩展为占到的所有整块，也可以拖圆点增减，再一起移动、转换、复制或删除；拖单元格角上的圆点选中多个单元格；适配手机键盘的回车、退格、组合输入和 iPhone 智能标点 |
| Markdown 快捷输入 | 行首 `# ` `- ` `1. ` `[] ` `> ` `!> `，回车触发 ```` ``` ````，空行里输入 `---` 直接变成分割线；行内 `**粗体**` `*斜体*` `` `代码` `` `~~删除~~` |
| 块操作 | `/` 斜杠菜单、`+` 插入、拖动手柄排序、块菜单（转换类型 / 复制块 / 复制为 Markdown / 移动 / 删除，选中多块时一起生效）；选整块：点手柄、`Esc`、从正文左右的空白处拖，用 `⇧` + 点击或 `⇧ ↑↓` 扩选；选中整块时，粗体、颜色、字号等格式和快捷键对块里的全部文字生效 |
| 跨块选区 | 在文字上拖过块边界、`⇧` + 方向键越过块首尾、`⇧` + 点击另一个块，都得到字符级的跨块选区；删除、回车、输入（含输入法）、复制剪切粘贴、加粗等格式作用于整段选区，可一步撤销；按 `Esc` 或点其中任一块的手柄，变成整块选中占到的所有块 |
| 超大文档 | 超过 300 块自动只渲染视口附近的块（`virtualize` 配置），光标、输入法、选区端点和菜单所在的块始终保留；大纲跳转、拖动、键盘移动可跨越未渲染的部分；`Ctrl/⌘ + F` 在全文查找，包括未渲染的块；源码与双栏模式超过 1000 块时改用只渲染视口附近行的 CodeMirror 编辑器（`virtualSource` 配置），预览超过 300 块时分段渲染（`virtualPreview` 配置），10 万块时三种模式都能流畅编辑和滚动 |
| 版本历史 | 停止编辑 5 分钟、连续编辑每 30 分钟、页面隐藏时自动存版本，整篇替换或一次改动超过 200 块之前先存一个安全点；也可在历史面板手动保存命名版本（`Ctrl/⌘ + Alt + ⇧ + H` 打开）；对比分双栏对照与单栏两种布局，`+` `−` `~` 标出增删改，块内标出字词差异，可只看改动；任意两个版本互相对比；重命名、备注、星标保留、删除与批量删除、筛选搜索、导出 Markdown；整篇、单块或回到正文逐处恢复。块按内容去重，版本只多存变化的块；宿主可以把所有文档的版本存进自己的数据库；自动版本按时间逐级稀疏保留 |
| 源码模式 | 在源码里修改时，没改到的块保留原来的 id，版本对比和撤销不会错位 |
| 同步（可选） | 接入文档服务核心后按块增量同步：停止输入约 1 秒后推送改动的块，获得焦点、页面可见时和每 30 秒拉取；离线编辑与刷新不丢；按块检测冲突（改同一块、改与删），默认保留两个版本；远程修改不进撤销栈；状态栏显示同步状态；版本历史可存在服务端，几台设备共享；也可以同步一个应用的全部文档，不只是打开着的那一篇；可以端到端加密（服务端用 Rust 版） |
| 图片与附件 | 粘贴、拖入、选择文件或填自己的地址，可一次多个；存放方式由宿主的 `uploadImage` / `uploadFile` 决定，显示上传状态，失败可重试；图片可拖四角或双指调大小，可对齐、写替代文字、更换、裁剪、旋转和翻转；看大图时可以缩放、左右翻看，工具栏可配置；存进文档的大图先压缩 |
| 表情 | 工具栏或 `/` 菜单打开，中英文搜索、最近使用，可换成自己的列表，也可以统一用安卓的样式（`emojiFont`），读者在“显示设置”里能换回系统的 |
| 贴纸（可选） | 接上自己的贴纸包（`stickers`）后，表情面板里多出“贴纸”：独占一行，或自由摆放在文字上面、下面，可缩放、旋转、翻转；添加时可以裁剪、抠图、压缩，GIF 保留动画；自动抠图可以接系统能力或自己的服务（`cutout`） |
| 剪贴板 | 选中块复制为 Markdown + HTML，全文可以带格式复制或复制成 Markdown，`http` 页面也能用；粘贴 HTML、Markdown 和多行文字时变成对应的块；手机键盘输入的没有格式的文字，能认出一部分标题、表格和代码（要有编号、单独成段等），猜错时撤销一次变回原文；粘贴图片和其他文件；粘贴链接到选区即生成链接；表格粘进单元格会往右往下填 |
| 审阅改动 | `editor.review.show()` 把提议的改动显示在正文里：文字和单元格红删绿加，代码按行，图片新旧并排；接受是一个撤销步骤，撤销后重新询问；原文后来改过时自动合并，合不了的单独处理 |
| 其他 | 自动保存（IndexedDB，每个块一条记录，只写改动的块）、撤销 / 重做（连续输入合并为一步）、大纲、字数 / 字符 / 阅读时间统计、专注模式、打字机滚动、宽屏、六种正文字体（可以再加）、标题字重、新表格的默认边框、段落首行缩进、导入 `.md`（支持拖入）、导出 Markdown / HTML |

完整快捷键：编辑器内按 `Ctrl/⌘ + /`。

## 接入的细节

- **框架和 React**：`createEditor()` 是普通函数，React 用 `<FolioEditor />`，三种接入方式用同一套配置，宿主不用写 React。但完整界面运行时需要 React（约 60 KB gzip），ESM 版通过 `react`、`react-dom` peer 依赖接入，可复用宿主的。见[关于 React 运行时](packages/folio/README.md#关于-react-运行时)。
- **完全不能有 React 时**：只需要基础格式，用[模块化入口](packages/folio/README.md#模块化入口)，一个约 2 KB、基于 contentEditable 的最小编辑器，功能按子路径单独导入；只需要显示，用只读渲染器。
- **支持 CDN 引入**：普通 `<script>` 可以直接加载完整编辑器、只读渲染器或模块化底座，通过 `window.Folio` 使用。CDN 版不分包，适合没有构建步骤的页面；有构建工具时推荐用 ESM，按需下载并共用宿主的 React。见 [CDN 引入](packages/folio/README.md#cdn-引入)。
- **开关功能**：顶栏、工具栏的每个按钮、拖动手柄、浮动工具栏、斜杠菜单、Markdown 快捷输入、状态栏、版本历史都能单独开关，工具栏按钮可以重排和自定义，`layout: "compact"` 变成评论框大小的输入框，见[按场景开关功能](packages/folio/README.md#按场景开关功能)。主题和语言可以运行中切换，见[主题与语言](packages/folio/README.md#主题与语言)。
- **按需下载**：ESM 版的版本历史、审阅改动、虚拟滚动、源码与双栏视图、CodeMirror、分段预览、查找面板、表情面板、制作贴纸的页面都是单独的文件，第一次用到才下载，键盘工具栏只在触屏设备上下载。鼠标移到模式按钮上或浏览器空闲时提前下载，切换时不闪加载提示；网络慢时显示提示，下载失败可以重试，其余部分照常可用；服务端渲染时只输出占位。启用阈值、提前下载的时机和视口外的渲染范围都能配置，见[分包与按需加载](packages/folio/README.md#分包与按需加载)。
- **只读渲染器**：`@yumg/yueditor/render`、`render-react`、`render-vue` 只负责显示文档，点图片可以全屏缩放和翻看，原生入口首次下载约 31 KB。长文档只把视口附近的段放进页面，10 万块首屏约 90 ms。`render-server` 在服务端同步生成 HTML，浏览器端直接接管，不重新渲染。正文样式可以单独引入 `render.css`（约 7 KB）。
- **同步**：编辑器的 `sync` 选项接上服务核心（客户端在 `@yumg/yueditor/sync` 子路径，不同步的页面不下载）：只推送改过的块，只拉取别人改过的块，断网照常编辑、恢复后补推，两边改了同一块时默认两个版本都保留；传 `versions: true` 后版本历史也存在服务端。见包文档的[同步到服务端](packages/folio/README.md#同步到服务端)和[服务核心设计](docs/design/2026-12-10-server-core.md)。笔记这类应用要把所有文档都同步到每台设备时，用同一个子路径里的 `createLibrarySync`，不需要打开编辑器，见[同步整个应用](packages/folio/README.md#同步整个应用)。内容可以先在设备上加密，服务端看不到，版本历史也能加密同步，见[端到端加密](packages/folio/README.md#端到端加密)；这时服务端要用 Rust 版。
- **安全默认值**：生成 HTML 时转义文字，内置块的属性先校验再输出，链接和图片地址过滤 `javascript:` 等协议，包括夹带空白和控制字符的写法。

接入前建议看一遍包文档的[注意事项](packages/folio/README.md#注意事项)：样式导入、整目录部署、服务端渲染、受控主题、`storageKey` 唯一、图片上传和服务端清洗。

原生 JavaScript、Vue、React 三种接入方式的完整示例（评论区、公告编辑、文档编辑与按需加载记录、主题和语言切换）在相邻的演示项目 `yueditor-examples` 里；同一项目的 `server/` 是 Hono + SQLite 参考服务，`sync.html` 用两个编辑器模拟两台设备演示同步、冲突和服务端版本。

## 演示站的其他页面

| 路径 | 是什么 |
| --- | --- |
| [`/`](https://yueditor.yumg.cn/)、[`/en`](https://yueditor.yumg.cn/en) | 首页，中文和英文，见[在线体验](#在线体验)。装了 AI、待办、剪贴板、加载动画、画板、文字上的画笔和浮岛 |
| [`/trial`](https://yueditor.yumg.cn/trial) | 给 AI 的标记和审阅它的改动，十一篇编的笔记，“⋯”里可以模拟 AI 接着改。只有中文，手机上也能试；笔记不保存，刷新就回到最初。首页没有链接过去 |
| [`/trial#mark`](https://yueditor.yumg.cn/trial#mark) | 其中专门试标记和对话的一篇，同样默认是假模型。别的直接打开也是 `#` 加名字：`meeting`、`since`、`polish`、`trip`、`moves`、`house`、`rewrite`、`code`、`two`、`long` |
| [`/board`](https://yueditor.yumg.cn/board) | 单独使用的画板；`?lang=en` 是英文 |
| [`/render`](https://yueditor.yumg.cn/render) | 只读渲染器，没有编辑器的代码；参数写在 `src/routes/render.tsx` 开头 |
| `/health` | 服务是否活着，返回 `{"status":"ok"}`，给测试和监控用 |

首页的参数：`?bench=100000` 载入一篇 10 万块的生成文档，不读写自己的文档，也不装 AI；`?readOnly=1` 只读；`?header=1` 显示编辑器自带的顶栏，不用首页的“⋯”（测试用）。`?skin=float-glass` 或 `?skin=default` 临时换外观，`/board`、`/render` 也认；`/trial` 固定用浮岛。

## 仓库里有什么

插件、外观和字体的包见[插件](#插件)，其余是：

- **`packages/folio/`**：编辑器本身，以 [`@yumg/yueditor`](https://www.npmjs.com/package/@yumg/yueditor) 发布到 npm，不依赖 TanStack、i18next 或 Tailwind。它提供原生挂载 API `createEditor()`、React 组件 `<FolioEditor />`、不含 UI 的核心 `@yumg/yueditor/core`，不依赖 React 的模块化入口 `@yumg/yueditor/modular`，以及只读渲染器 `@yumg/yueditor/render`（另有 `render-react`、`render-vue`、`render-server`）。用法、配置项和自定义方式见 [packages/folio/README.md](packages/folio/README.md)。
- **`packages/server/`**：文档服务核心 `@yumg/yueditor-server`，给编辑器提供增量同步、冲突检测、服务端版本与恢复。它不是一个后端应用，而是一组嵌进宿主后端的函数：Web 标准的 `Request → Response` 处理器，可挂到 Hono、Express 等框架上，存储可用内存、SQLite（`node:sqlite`）或 PostgreSQL，鉴权由宿主决定。接入方式见 [packages/server/README.md](packages/server/README.md)。
- **`packages/server-rs/`**：同一个文档服务核心的 Rust 实现 `yueditor-server`（尚未发布到 crates.io），协议和 SQLite 的表与上面相同，给 Rust 后端和内存小的服务器用。路由接在 axum 上，也可以不用 axum；还能存大文件（服务器的目录或 S3），端到端加密的同步要用它；还没有服务端版本和 PostgreSQL。见 [packages/server-rs/README.md](packages/server-rs/README.md)。
- **`packages/mcp-rs/`**：让 AI agent 通过 MCP 读文档的 Rust 包 `yueditor-mcp`（尚未发布到 crates.io），和上面的服务核心一起嵌进后端，每把密钥有自己的权限，文档加密时也能用。能读、能提出改动等人接受，也能用你的说明、记忆和技能。见 [packages/mcp-rs/README.md](packages/mcp-rs/README.md) 和[设计](docs/design/2026-12-25-mcp.md)。
- **`packages/render-rs/`**：在 Rust 后端里把文档变成一整页 HTML 的包 `yueditor-render`（尚未发布到 crates.io），给公开的页面用，不需要 Node 或浏览器。跑的是编辑器自己的渲染代码和样式，所以和编辑器里一个样子，有深色，页面里没有脚本。见 [packages/render-rs/README.md](packages/render-rs/README.md)。
- **`packages/script-rs/`**：上面两个 Rust 包共用的底层 `yueditor-script`：用 QuickJS 运行编辑器的脚本，有内存和时间的上限。见 [packages/script-rs/README.md](packages/script-rs/README.md)。
- **`src/`**：基于 TanStack Start 模板的演示站。它像普通项目一样通过 `@folio/editor/react` 引入编辑器（`src/components/EditorPage.tsx`；`@folio/editor` 是指向 `packages/folio/src` 的别名），并负责路由、SEO、页面主题和语言切换。中文站点在 `/`，英文站点在 `/en`；文档自动保存在浏览器的 IndexedDB。`/board` 是单独使用的画板（`src/routes/board.tsx`），编辑器的 `/` 菜单里也有画板。整站有两种外观：浮岛和编辑器自带的，首页在右上角“⋯”里的“外观”切换，别的页面是调色板按钮，选择记在浏览器里（`src/lib/skin.ts`，第一次打开用哪种是里面的 `FIRST_SKIN`）；网址加 `?skin=float-glass` 或 `?skin=default` 可以临时指定。

编辑器不使用组件库，图标全部为内联 SVG，样式完全隔离（类名带 `fo-` 前缀）。

## 架构

```
packages/folio/src/
├── core.ts         入口：纯逻辑（不含 React）
├── index.ts        入口：createEditor 原生挂载 + 核心
├── react.ts        入口：<FolioEditor /> + 写自定义视图需要的 hooks
├── model/          文档模型：Block / Run / Marks、行内运算、块 schema 注册表
├── markdown/       Markdown ⇄ 块（解析器由各块 schema 提供）、HTML 导出、源码行映射
├── core/           BlockTree：分块 B+ 树，维护块顺序、高度与偏移（虚拟滚动和大纲用）
├── storage/        统一的存储：记录、驱动、设备上的小事，以及导出和导入
├── store/          EditorStore（状态、撤销栈、按块缓存的 Markdown、订阅）、编辑命令、IndexedDB 自动保存
├── source/         源码修改与块的对齐（保留未改动块的 id）
├── review/         提议的改动：算出、应用、和后来的文档合并（@yumg/yueditor/review，不碰页面）
├── versions/       版本：块内容哈希、分页清单、块级 diff、自动保存策略、保留与清理、存储、恢复
├── sync/           同步客户端（@yumg/yueditor/sync）：createHttpSync、离线基准、冲突处理、服务端版本；createLibrarySync：同步应用的全部文档；端到端加密、大文件、createVersionSync：同步版本历史
├── i18n/           内置中英文案、翻译函数
├── blocks/         内置块：schemas.ts（纯逻辑）+ 视图（TextBlock、CodeBlock、TableBlock…）+ 斜杠菜单项
├── dom/            光标偏移、粘贴（paste.ts 选用剪贴板格式，pasteHtml.ts、pasteText.ts 转换成块，只有基础的）、复制（copyText.ts，http 页面也能用；blockText.ts 块变成文字）
├── ui/             RichText（contenteditable 核心）、BlockList、菜单、工具栏、各模式视图、实例上下文
│   ├── virtual/    虚拟列表：高度估计、渲染窗口、滚动锚定、保留块
│   ├── selection/  跨块选区：模型、输入接管、绘制
│   ├── find/       全文查找
│   ├── versions/   历史面板与对比视图（entry.tsx 在主包，面板按需下载）
│   ├── review/     在正文里显示改动（host.ts 在主包，其余按需下载）
│   ├── plugins/    插件：收集各项、面板、快捷键、按钮位置
│   ├── keyboard/   手机键盘工具栏：场景与按钮、面板、键盘高度（按需下载）
│   ├── LazyPart.tsx 按需下载部分的加载提示、失败提示与重试
│   └── lazyImport.ts 下载失败后可重试的 import()
├── modular/ features/  模块化入口：DOM 编辑底座与按子路径导入的功能、界面
├── FolioEditor.tsx 组件：配置解析、顶栏、存储、快捷键、实例方法
├── vanilla.tsx     createEditor()
├── plugin.ts       插件的类型与 installPlugin()（不含 React）
├── define.tsx      defineBlock()、extendBlock()：自定义块与扩展已有的块（React 组件或纯 DOM）
├── options.ts      配置项与 API 类型
└── style.css       全部样式（作用域内的变量与 reset）

packages/server/src/
├── core.ts         createServerCore：推送、拉取、冲突判断、导入、维护、版本与恢复
├── fetch.ts hono.ts  Web 标准处理器与 Hono 适配（不依赖 Hono 本身）
├── versions.ts     服务端版本：复用编辑器的版本存储，存储接口是 KVStore
├── order.ts cursor.ts validate.ts  排序键、游标、请求校验
└── storage/        存储：内存、SQL（SQLite / PostgreSQL）、node:sqlite 执行器、一致性测试套件

packages/server-rs/
├── src/core.rs     ServerCore：推送、拉取、冲突判断、清理
├── src/http.rs     axum 路由（feature `axum`）
├── src/blobs/      大文件：上传、下载、清理，存在目录或 S3（feature `s3`）
├── src/validate.rs canonical.rs order.rs cursor.rs  请求校验、块哈希、排序键、游标，结果与 TypeScript 核心一致
├── src/storage/    存储接口 DocStore，内存与 SQLite（feature `sqlite`）
├── examples/serve.rs  试用和对照测试用的小服务
└── conformance.test.ts  把同样的请求发给两个核心，比较回答

packages/todo/src/
├── plugin.ts       todoPlugin()：插件对象，状态按编辑器分开
├── tasks.ts dates.ts  入口 /tasks：从块里取出待办、分组、日期计算
├── markdown.ts     `📅 2026-12-30 ⏫` 的读写
├── finished.ts     哪些已完成的待办可以收起
├── panel.ts        日期面板
└── style.css       全部样式（`yt-` 前缀）

packages/timetable/src/
├── plugin.ts       timetablePlugin()：插件对象
├── schema.ts markdown.ts  存成 Markdown、HTML 和文字；MCP 也用，不碰界面
├── model.ts lessons.ts    入口 /lessons：周数、单双周、某一天的课、现在和下一节
├── import.ts       读教务系统的课表和校历
├── view.ts         周表、一天、换周、拖着选
├── card.ts settings.ts layer.ts  加课、设置和导入的卡片
└── style.css       全部样式（`tt-` 前缀）

packages/math/src/
├── plugin.ts panel.ts signs.ts  mathPlugin()：插件对象、写公式的面板、常用符号
├── engine.ts       唯一画公式的地方，入口 /reader 也用；不碰 DOM
├── format.ts schema.ts tools.ts  Markdown 读写、块和行内的定义、给 AI 的工具
├── paste.ts        从网页的公式里取回源码
└── math.css editor.css  公式的样子 / 编辑时才要的

packages/mermaid/src/
├── plugin.ts panel.ts view.ts samples.ts  mermaidPlugin()：插件对象、源码面板、块、九种现成的图
├── engine.ts       唯一画图的地方，也管颜色和安全设置；不碰 DOM
├── load.ts all.ts  用到时才下载 / 一次全装上（服务端）
├── format.ts schema.ts tools.ts  Markdown 读写、块的定义、给 AI 的工具
└── mermaid.css editor.css  图的颜色 / 编辑时才要的

packages/paper/src/
├── plugin.ts       paperPlugin()：插件对象、设置里的那一行、全选删除时留住背景
├── schema.ts       块的定义，入口 /reader 也用；不碰 DOM
└── style.css       三种图案（`yp-` 前缀）

packages/outline/src/
├── plugin.ts       outlinePlugin()：插件对象、按钮、设置里的两行
├── view.ts         一个编辑器里的全部：什么时候出现什么，谁开着
├── fit.ts rows.ts  多宽放什么、哪些标题列出来；只有数字，不碰 DOM
├── list.ts dashes.ts drawer.ts pages.ts  列表 / 短横和卡片 / 抽屉 / 宿主的页
├── go.ts prefs.ts  跳过去、闪一下 / 选了什么，存在哪里
└── style.css       （`yol-` 前缀）

packages/place/src/
├── plugin.ts       placePlugin()：插件对象、设置里的那一行
├── follow.ts       打开时去哪里、什么时候记、什么时候提示
├── kept.ts         记什么、怎么找回来、存在哪里；不碰 DOM
└── hint.ts style.css  底部的提示（`ypl-` 前缀）

packages/clipboard/src/
├── plugin.ts       clipboardPlugin()：插件对象
├── read.ts         剪贴板里用哪一种格式；代码编辑器
├── html.ts text.ts 网页、AI 对话、Word 的 HTML，和纯文字 → 块
├── table.ts        纯文字里的表格：制表符分隔的，和只选中一部分的 Markdown 表格
├── guess.ts        没有任何标记的文字里的标题、表格和代码；label.ts 代码上方的标题栏文字
├── source.ts       写成文字的 HTML
└── copy.ts         复制出去的样式

packages/loading/src/
├── index.ts        loadingPlugin() 和 beginLoading()
├── wait.ts         什么时候出现、盖在哪里、什么时候接上、怎么收掉
└── writing.ts      光标和两行：等待时的一轮，和移到标题后面

packages/document/src/
├── plugin.ts       documentPlugin()：插件对象，块、按钮、面板都从这里接上
├── state.ts        一个编辑器的编号和样式表，文档变了就重算
├── resolve.ts styles.ts markdown.ts  入口 /model：编号和检查、样式、读写，不碰 DOM
├── panels.ts side.ts  样式和引用的面板，右侧的“文档”
└── style.css       全部样式（`yd-` 前缀），引用用的零宽字体由 tools/zero-font.py 生成

packages/agent/src/
├── plugin.ts       createAgent()：插件对象，状态按编辑器分开
├── places.ts text.ts  位置、范围的级别、引用的原文、断句
├── follow.ts       正文改了以后标记在哪里
├── state.ts        标记的加、改、去掉，保存和合并
├── card.ts         卡片
├── picking.ts      连着标，底部那一条
├── panel.ts        对话放进编辑器的侧面板，第一次打开才下载
├── loading.ts      下载对话时的星光，单独下载
├── chat/           对话的界面：输入框、过程、回答、连接、历史、设置；只认 run/types.ts 里的 Talk
├── run/            不带界面的部分：talk.ts 总装，proposals.ts 进审阅，tools.ts context.ts 工具和给模型的话，
│                   schedule.ts log.ts 先后和记录，connect.ts services.ts 连接，pi.ts 循环（发出去时才下载），
│                   settings.ts 设置的存储，skills.ts mcp.ts web.ts pictures.ts 技能、外部工具、联网、生图，
│                   own.ts 只有助手有的工具，budget.ts 上下文放不下时去掉什么，
│                   predict.ts 自动预测
└── style.css chat.css  全部样式（`ya-` 前缀）

packages/board/src/
├── index.ts        入口：createBoard、openBoard、数据与导出
├── block.ts        入口：编辑器的画板块（点开时才下载画板）
├── page.ts         入口：直接在文字上画的插件（按下画笔才下载 page/mode.ts）
├── page/           画在文字上的东西：数据与 HTML、挂在哪一段、画的时候的手势，lay.ts 跟着字走，
│                   compare.ts 对照，hand.ts 手绘的圈和线，draw.ts 助手的工具
├── react.tsx vue.ts render.ts  入口：组件封装；只生成 SVG，不含编辑代码
├── open.ts         openBoard：全屏打开
├── core/           纯逻辑：数据模型与检查、笔迹、几何、文字换行、绘制图元、SVG、编辑、撤销栈
├── view/           scene.ts 和 arrange.ts 是画板和文字上共用的（选中、添加、写字、拖动、连线），其余是画布、输入、图片与保存
├── ui/             工具条、面板、菜单、图标、颜色；inspector.ts 是选中以后的小条，两边共用
└── style.css       全部样式（`yb-` 前缀）
```

要点：

- **扁平块列表**：文档是 `Block[]`，嵌套用 `props.indent` 表示。拆分、合并、移动、跨块选择都是数组操作。
- **行内内容是 `Run[]`**（文本 + marks），不是 HTML。每个文本块是一个独立的 contenteditable：普通输入走浏览器原生路径；需要改变格式的输入（例如关掉粗体后继续打字）由 `beforeinput` 接管，写入模型后重新渲染。输入法组合期间不干预。
- **按需工作**：Markdown 按块缓存，只在需要时（保存版本、导出、切换到源码）生成；变化通知带上改动的块 id，订阅按块 id 区分，打一个字只重绘一个块。
- **块级版本**：每个块按内容算哈希，版本是块哈希的分页清单，相同的块只存一份；对比时先比清单找出增删改移，再只对改动的块做字词级 diff。
- **Markdown 是一种序列化格式**：所见即所得侧的修改会重新生成 Markdown；源码侧的修改按原文保存并重新解析，同时尽量保留块 id。两侧都会产生“块 ⇄ 源码行”映射，供双栏对照同步使用。
- **按实例隔离**：斜杠菜单、浮动工具栏、链接输入、DOM 查询都通过实例上下文（`ui/context.ts`）完成，没有全局状态；菜单渲染进每个实例自己的浮层容器 `.folio-layer`。
- 演示站通过 `tsconfig.json` 的 `paths` 和 `vite.config.ts` 的 `alias` 把 `@folio/editor` 指向 `packages/folio/src`，和从 npm 安装的用法一致。

## 扩展一个自定义块

```ts
import { defineBlock } from "@yumg/yueditor";

defineBlock<{ src: string }>({
	type: "video",
	defaults: () => ({ src: "" }),
	render(el, { block }) {
		const video = document.createElement("video");
		video.controls = true;
		video.src = block.props.src; // 用属性赋值，不要拼进 innerHTML
		el.replaceChildren(video);
	},
	slash: { label: "视频", keywords: ["video", "视频"] },
});
```

画板就是这样接进来的，它在单独的包里，编辑器不依赖它：

```ts
import { boardBlock } from "@yumg/yueboard/block";
import "@yumg/yueboard/style.css";

defineBlock(boardBlock());
```

给已有的块加字段和外观，或者还要加按钮、面板、快捷键，写成插件，待办插件就是这样：

```ts
import { todoPlugin } from "@yumg/yuetodo";
import "@yumg/yuetodo/style.css";

createEditor(el, { plugins: [todoPlugin()] });
```

视图也可以是 React 组件；不提供 `toMarkdown` 时，块以 ```` ```block:<type> ```` 加 JSON 的形式无损保存在 Markdown 中。接口的完整说明见[包文档的“插件”](packages/folio/README.md#插件)。

## 在本地运行

```bash
corepack enable          # 或 npx pnpm@11.10.0
pnpm install --frozen-lockfile
cp .env.example .env
pnpm dev                 # http://localhost:3000
```

`pnpm-workspace.yaml` 中设置了 `nodeLinker: hoisted` 与 `packageImportMethod: copy`，因为在虚拟机共享目录上 pnpm 默认的符号链接 / 硬链接安装会报 `EIO`。如果项目放在普通磁盘上，可以删除这两行。

在手机和电脑上试同一篇：构建时设 `VITE_SYNC_URL`（例如 `/api/yueditor`），首页的文档就和那里的[服务核心](packages/server/README.md)同步，文字和画的都在内，每 3 秒取一次。不设时只存在各自的浏览器里，线上的演示站就是这样。演示站不带登录，这样构建的不要放到公网。

## 命令

| 命令 | 作用 |
| --- | --- |
| `pnpm dev` | 开发服务器 |
| `pnpm build` / `pnpm start` | 生产构建 / 运行 |
| `pnpm build:pages` | 静态构建到 `.output/public`，默认部署在 `/editor-start/` 子路径（`FOLIO_PAGES_BASE` 可改） |
| `pnpm bench` | 性能套件：1 千、1 万、10 万块的打开、输入、滚动和内存，结果写入 `bench/results/` |
| `pnpm test` | Vitest：Markdown 往返、行内运算、编辑命令、撤销与源码同步、BlockTree、虚拟列表、版本 diff 与存储、文案、自定义块 |
| `cd packages/folio && pnpm build` | 构建编辑器包（按需分包 ESM、单文件 ESM、CDN IIFE/UMD、样式和类型声明） |
| `cd packages/server && pnpm build` | 构建服务核心包（ESM 与类型声明；先构建编辑器包，类型声明要用它的） |
| `cd packages/board && pnpm build` | 构建画板包（ESM、CDN IIFE、样式和类型声明） |
| `cd packages/todo && pnpm build` | 构建待办插件（ESM、样式和类型声明） |
| `cd packages/timetable && pnpm build` | 构建课程表插件（ESM、样式和类型声明） |
| `cd packages/math && pnpm build` | 构建公式插件（ESM、样式、字体和类型声明） |
| `cd packages/mermaid && pnpm build` | 构建图表插件（按种类分开的 ESM、样式和类型声明） |
| `cd packages/paper && pnpm build` | 构建页面背景插件（ESM、样式和类型声明） |
| `cd packages/outline && pnpm build` | 构建目录插件（ESM、样式和类型声明） |
| `cd packages/place && pnpm build` | 构建续读插件（ESM、样式和类型声明） |
| `cd packages/images && pnpm build` | 构建图床插件（ESM、样式和类型声明） |
| `cd packages/clipboard && pnpm build` | 构建剪贴板插件（ESM 和类型声明） |
| `cd packages/loading && pnpm build` | 构建加载动画插件（ESM 和类型声明） |
| `cd packages/document && pnpm build` | 构建文档插件（ESM、样式和类型声明） |
| `cd packages/agent && pnpm build` | 构建标记和对话的插件（ESM、样式和类型声明） |
| `cd packages/float-glass && pnpm build` | 构建主题包（ESM、样式和类型声明） |
| `cd packages/server-rs && cargo test` | Rust 服务核心的单元测试；先 `cargo build --release --example serve`，`pnpm test` 就会连同与 TypeScript 核心的对照测试一起跑，否则跳过 |
| `cd packages/render-rs && node js/build.mjs && cargo test` | 重新打包 Rust 渲染用的脚本和样式，再测。改了渲染、浮岛的只读样式，或者课程表、待办、画板、文字上的笔迹、公式、图表、页面背景的样子以后都要做，先构建编辑器；结果一起提交。公式和图表还要先 `node js/fixture.mjs`，它用 Node 画出对照的样本 |
| `cd packages/script-rs && node js/build.mjs` | 重新打包 Mermaid，升级它或改了图表的 `engine.ts` 以后做；`mcp-rs` 的脚本用它自己的 `js/build.mjs` |
| `pnpm typecheck` | TypeScript 检查 |
| `pnpm check` | Biome 检查（格式化可用 `pnpm biome check --write`） |
| `pnpm test:e2e` | Playwright（需先 `pnpm exec playwright install chromium`），含 ESM 分包、CDN 单文件和慢网下载失败检查。默认测编辑器自带的外观，`E2E_SKIN=float-glass` 用浮岛再测一遍，`E2E_BROWSER=webkit` 用 Safari 的内核测（先 `pnpm exec playwright install webkit`） |

## 性能

生产构建，Apple M5，Chromium 151，视口 1280 × 720，用 `pnpm bench` 测量：

| 指标 | 1,000 块 | 10,000 块 | 100,000 块 |
| --- | ---: | ---: | ---: |
| 打开到可编辑 | 80 ms（改造前 238 ms） | 117 ms（改造前 2.5 s） | 584 ms（改造前 206 s） |
| 按键到下一帧 p95 | 4.6 ms（改造前 31 ms） | 4.5 ms（改造前 761 ms） | 5.1 ms（改造前无法完成） |
| 滚动 | 59.9 fps | 59.9 fps（改造前 9 fps） | 59.9 fps，无长任务 |

测量方法和完整数据见 [docs/design/perf-baseline.md](docs/design/perf-baseline.md)。

所见即所得、源码、双栏、预览四种模式在这个规模下都能流畅编辑和滚动，全文查找也覆盖没有渲染出来的块。

**边界有测试守着**：`e2e/chunks.spec.ts` 检查每个懒加载部分都不在首次下载里，`e2e/lazy-loading.spec.ts` 模拟慢网和下载失败，`pnpm bench` 跟踪 1 千到 10 万块的打开、输入、滚动和内存。

## 部署

网站由 Vercel 从 `main` 部署，不再通过 GitHub Pages 自动发布。推送到 `main` 不再自动跑 CI，检查在本地跑；需要时在 GitHub 的 Actions 页面手动运行 CI，提 Pull Request 时仍会自动运行。从 `main` 打与包版本一致的 `v*` tag 会通过 npm Trusted Publishing 发包。

两样会让演示站部署失败、而本机看不出来的事，都是 pnpm 11 的安装检查：

- **不装发布不到一天的包。** 锁文件里有这样的包，安装就报 `ERR_PNPM_MINIMUM_RELEASE_AGE_VIOLATION`。本机刚装过的会记着检查结果，不再报。不要关掉这个检查，用早一点的版本，或等满一天。
- **没有表过态的安装脚本会报错退出**（`ERR_PNPM_IGNORED_BUILDS`）。在 `pnpm-workspace.yaml` 的 `allowBuilds` 里写明 `true` 或 `false`；`protobufjs` 的脚本只看版本号，写的是 `false`。

加了依赖，推送之前在一份干净的克隆里用新的缓存试一次：`CI=1 pnpm install --frozen-lockfile --cache-dir <空目录>`，再 `CI=1 VERCEL=1 pnpm build`。

## 设计文档

- [文档服务核心（Server Core）](docs/design/2026-12-10-server-core.md)：定位与边界、`blocks/v1` 模型、增量同步与冲突表、服务端版本与恢复、策略与鉴权、存储接口、客户端、以后怎么接 CRDT；Rust 实现，以及不打开编辑器时怎么同步整个应用
- [加密、大文件和同步的选项](docs/design/2026-12-24-encrypted-sync.md)：服务端能看到什么、密钥、块怎么封、大文件接口 `blobs/v1`、版本历史和贴纸怎么同步、冲突副本
- [分包、按需加载与加载失败的处理](docs/design/2026-12-10-code-splitting.md)：拆成哪些文件、什么时候下载、哪些能配置、网络慢和下载失败时的界面、编辑器本身的加载与服务端渲染、模块化入口、检查方法
- [移动端键盘工具栏与原生 app 接入](docs/design/2026-12-23-mobile-keyboard-toolbar.md)：网页版的布局、按钮顺序与键盘处理（已实现），原生工具栏的接口与消息协议（设计）
- [表情的样式、贴纸与图片裁剪](docs/design/2026-12-23-emoji-and-stickers.md)：表情字体的格式、按需下载的分组和各系统的差别；贴纸的数据、操作和面板接口；裁剪、抠图、压缩的做法。
- [画板（Yueboard）](docs/design/2026-12-23-board.md)：为什么是独立的包、绘制与笔迹的存法、在文档里全屏编辑、有意没做的部分
- [在文字上画](docs/design/2026-12-30-page-ink.md)：为什么不是画板的一种模式、插件怎么接管整页、笔迹挂在哪一段、换了宽度怎么还对着字、手势、试过不行的和已知的不足
- [助手怎么在文档里画](docs/design/2026-12-30-ai-drawing.md)：让模型说“在哪句话旁边”，位置由程序算，看不懂图的模型也能用；怎么找空地方、真模型试出来的问题、现状和已知的缺陷
- [插件接口与待办插件](docs/design/2026-12-24-plugins.md)：为什么给已有的块加内容而不是另做一种、哪些整页生效、插槽和面板怎么摆放、隐藏块的规则、没有采用的做法
- [在正文里审阅改动](docs/design/2026-12-25-review.md)：改动的格式、为什么不放进文档、原文后来变了怎么办、和虚拟滚动及光标怎么相处
- [复盘：在正文里审阅改动](docs/design/2026-12-25-review-retro.md)：出过哪些问题、为什么、以后怎么避免
- [编辑器里的 AI：标记和对话](docs/design/2026-12-26-agent.md)：标记和执行为什么分开、正文旁边的卡片和右侧的对话怎么共用一份上下文、几处同时怎么办、流式和思考、保存和同步、怎么接到审阅、哪些模型服务能从网页直接连、逐条验收的清单；能点的原型在 `prototypes/agent/index.html`
- [文档系统：审计与方案](docs/design/2026-12-26-document.md)（第一版能用了，没有装到演示站）：标题编号、样式、题注、引用、分页、模板、DOCX 怎么用插件做；现在有什么、缺什么，数据模型、Markdown 写法、分阶段和验收
- [存储，导出和导入](docs/design/2026-12-28-storage.md)：为什么由核心给统一的接口而不是插件各存各的、数据分哪三层、密钥怎么对待、导出分哪几类、导入时合并还是覆盖、还没有做的
- [加载动画](docs/design/2026-12-27-loading.md)：编辑器的和 AI 助手的各放在哪个包、怎么赶在编辑器之前开始、怎么接到标题和输入框、量过的帧数、试过没用的版本
- [接着上次的地方读](docs/design/2027-01-01-reading-place.md)：记什么、存在哪里、几台设备怎么办、核心加了什么
- [目录插件](docs/design/2027-01-01-outline.md)：为什么由插件接管、核心加了什么、短横和抽屉的手感怎么定的、试过不行的；先做的样品在 `prototypes/outline/index.html`
- [字体像语雀，字重可以调](docs/design/2027-01-01-weight.md)：语雀用的是什么字体、哪些没有照搬、为什么只给四种粗细、标题字重为什么是设置
- [浮岛主题包与外观接口](docs/design/2026-12-24-float-glass-theme.md)：为什么加 `skin` 选项、哪些没有采用、样式怎么组织
- [浮岛毛玻璃（Float Glass）UI 设计规范](docs/design/float-glass-ui.md)：画板的界面风格，给其他项目和 agent 复用：令牌、组件、弹层、动效、图标、检查清单，以及画板全部功能与细节
- [超大文档编辑设计](docs/design/2026-12-08-large-doc-collab-design.md)：块模型、虚拟滚动、版本与块级 diff、跨块选区与输入法；协作部分只是预留
- [输入法与跨块选区原型](docs/design/ime-spike.md)：原型结论与手测清单（`prototypes/ime-selection/index.html`）
- [性能基线](docs/design/perf-baseline.md)

## 已知限制

- 跨块选区和输入法在 Chromium 中用模拟输入法测试过；Safari、Firefox 与真实中文 / 日文输入法需要手测，清单见 [ime-spike.md](docs/design/ime-spike.md)。
- 手机键盘工具栏的自动测试用模拟的触屏和键盘；不同手机、浏览器和输入法的组合需要真机确认。手机上不支持拖动排序，用工具栏的上移、下移。
- 10 万块的文档第一次切换到源码或双栏模式约需 0.7 秒，要先生成整篇 Markdown；之后的输入和滚动不受文档大小影响。
- 只读渲染器的服务端分段输出仍要读取整份文档，未渲染部分的高度按 720 px 宽估算，到浏览器后再校正；Vue 组件没有服务端渲染。
- 没有提供 `uploadImage` / `uploadFile` 时，图片（先压缩）和附件（默认不超过 10 MB）以 data URL 存进文档，会让文档和版本变大。
- 按需加载的文件下载失败后可以重试，这在 Chrome 中验证过；Safari 上重试能否成功还没有验证，最坏情况需要刷新页面。
- 不接服务核心时，数据只保存在当前浏览器（IndexedDB），同一文档在多个标签页同时编辑时以最后保存的为准。
- 同步是单人多设备的块级同步，不是多人实时协作：别人的改动要等拉取才看到（最慢 30 秒，没有 WebSocket 推送），同一块两边都改时保留两个版本而不是逐字合并。
- 同步需要安全上下文（HTTPS 或 `localhost`），因为块哈希用 `crypto.subtle`。
- Rust 版服务核心没有服务端版本历史，也没有 PostgreSQL 存储；TypeScript 版没有大文件接口，不能用来做端到端加密的同步。
- 端到端加密的同步需要 Chrome 80、Safari 16.4、Firefox 113 或更新的版本；忘了密码，服务端的内容就打不开了。
- 服务核心的 PostgreSQL 存储只验证了生成的 SQL，没有连真实数据库测试；同步在 Safari 上没有验证。
