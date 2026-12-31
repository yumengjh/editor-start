import type { Locale } from "../i18n/routing";

const zh = `# 欢迎使用 Folio

Folio 是一个基于**块**的 Markdown 编辑器。每一段、每个列表项、每张表格都是一个独立的块，可以拖动、转换和扩展。

## 快速上手

### 写和插入

- 输入 \`/\` 唤出块菜单，插入标题、列表、代码、表格、图片……
- 选中文字，使用浮动工具栏设置 **粗体**、*斜体*、<u>下划线</u>、~~删除线~~和\`行内代码\`；按 \`Ctrl/⌘ + K\` 加[链接](https://commonmark.org)
- 直接书写 Markdown：行首输入 \`# \`、\`- \`、\`1. \`、\`[] \`、\`> \` 会自动转换
- 从网页、AI 对话、Word、Excel 复制的内容可以直接粘贴，标题、列表、代码和表格都会保留
- 粘贴或拖入图片和文件即可插入；点选图片可以拖四角调大小、裁剪、旋转、对齐和写说明，双击看大图，附件会显示为可下载的卡片
- 点工具栏的笑脸，或在 \`/\` 菜单里选“表情”，用中文或英文搜索表情 🎉；右上角“⋯”的“显示设置”里可以换成系统自带的样式
- 表情面板的“贴纸”里有几张示例，点加号可以把图片或 GIF 裁剪、抠图后做成自己的；放进文档后能缩放、旋转，也能压在文字上
### 画板和 AI

- 在 \`/\` 菜单里选“画板”，点开后可以手写、贴便笺、画流程图；单独的画板在 [/board](/board)
- 点工具栏的画笔可以直接在文字上写画，也能贴便笺、形状和图片：它们跟着所在的段落走，点对勾回到打字
- “显示设置”最下面的“页面背景”可以换成点阵、方格或横线，跟着文档一起保存；画画时放大，它和文字一起变大
- 右上角的星光打开对话，让 AI 改这篇文档；选中几个字点工具栏的“标记”，可以就在那里说怎么改。改动先给你看，接受了才算。这里默认是假的模型，不花钱也不外发，可以换成自己的密钥
- 右上角的“⋯”里换视图、导出、看历史，也能让一个假的 AI 改几处，试试怎样审阅；左上角是大纲，标题右边的箭头可以折叠
### 移动和选择

- 拖动左侧的 ⋮⋮ 手柄调整顺序；点击它选中这一块并打开菜单，可以转换类型、移动或删除
- 从一段文字拖到另一段，可以精确选到字；这时点其中任一块的手柄，会选中占到的所有块
- 按 \`Esc\` 选中当前块，\`Shift + ↑/↓\`、\`Shift + 点击\` 或从正文两侧的空白处拖动可以选多块，\`Ctrl/⌘ + C\` 复制为 Markdown

## 多种模式

1. **所见即所得**：像写文档一样写 Markdown
2. **双栏对照**：左侧源码、右侧渲染，滚动与光标同步
3. **源码**：带高亮与行号的纯 Markdown
4. **预览**：干净的阅读视图

> [!TIP]
> 点击提示框左侧的图标可以切换类型；行首输入 \`!> \` 可以快速创建提示框。

## 待办

- [x] 块文档架构
- [x] Markdown 双向转换
- [ ] 写下你的第一篇文档 ⏫
  - [x] 光标放在待办里，用工具栏上的日历和星标设置日期、标为重要
  - [ ] 按 \`Tab\` 把待办缩进成上一项的步骤，上一项会显示完成了几步

## 代码与表格

\`\`\`ts
// 注册一个自定义块：数据、视图和斜杠菜单项写在一起
defineBlock({ type: "kanban", component: KanbanBlock, slash: { label: "看板" } });
\`\`\`

| 快捷键 | 作用 |
| --- | --- |
| Ctrl/⌘ + B | 粗体 |
| Ctrl/⌘ + U | 下划线 |
| Ctrl/⌘ + Z | 撤销 |
| Ctrl/⌘ + / | 快捷键帮助 |

---

文档会自动保存在浏览器本地，随时可以导出为 Markdown 或 HTML。右上角“⋯”里的“外观”切换整个网站的样子：**浮岛**，或编辑器默认的。
`;

const en = `# Welcome to Folio

Folio is a **block-based** Markdown editor. Every paragraph, list item and table is its own block that you can drag, convert and extend.

## Getting started

### Writing and inserting

- Type \`/\` to open the block menu and insert headings, lists, code, tables, images…
- Select text to format it as **bold**, *italic*, <u>underline</u>, ~~strikethrough~~, \`inline code\` or a [link](https://commonmark.org)
- Just write Markdown: \`# \`, \`- \`, \`1. \`, \`[] \` and \`> \` at the start of a line convert automatically
- Paste from web pages, AI chats, Word or Excel: headings, lists, code and tables are kept
- Paste or drop images and files to insert them; click an image to change its width, alignment and caption, attachments become cards you can download
- Click the smiley in the toolbar, or pick “Emoji” in the \`/\` menu, and search in English or Chinese 🎉; “Display” in the “⋯” menu switches to your device’s own style
- “Stickers” in the same panel has a few samples; the plus button crops and cuts out your own pictures and GIFs. In the document they scale, turn and can lie over the text
### Boards and AI

- Pick “Board” in the \`/\` menu to sketch, stick notes and draw diagrams; the board also works [on its own](/board?lang=en)
- Press the pen in the toolbar to draw over the text: the ink moves with the paragraph it is on, and the tick takes you back to writing
- “Background”, at the end of the display settings, puts dots, a grid or lines behind the text; it is kept with the document, and grows with the text when you zoom in to draw
- The sparkle in the top right opens a conversation about this document; select a few words and press “Mark” in the toolbar to say right there what to change. Changes are only proposed until you accept them. Here a pretend model answers, free and offline; you can use a key of your own
- “⋯” in the top right has the views, export and history, and a pretend AI that changes a few places so you can try reviewing; the outline is in the top left, and the arrows fold it
### Moving and selecting

- Drag the ⋮⋮ handle to reorder blocks, click it for the block menu
- Press \`Esc\` to select a block, \`Shift + ↑/↓\` to extend, \`Ctrl/⌘ + C\` to copy as Markdown

## Modes

1. **WYSIWYG** — write Markdown like a document
2. **Split** — source on the left, rendered on the right, scroll and caret in sync
3. **Source** — plain Markdown with highlighting and line numbers
4. **Preview** — a clean reading view

> [!TIP]
> Click the icon of a callout to change its type; type \`!> \` at the start of a line to create one.

## To do

- [x] Block document model
- [x] Two-way Markdown conversion
- [ ] Write your first document ⏫
  - [x] With the caret in a to-do, set its date and star it with the calendar and the star in the toolbar
  - [ ] Press \`Tab\` to make a to-do a step of the one above, which then counts its steps

## Code and tables

\`\`\`ts
// A custom block: data, view and slash-menu item in one place
defineBlock({ type: "kanban", component: KanbanBlock, slash: { label: "Kanban" } });
\`\`\`

| Shortcut | Action |
| --- | --- |
| Ctrl/⌘ + B | Bold |
| Ctrl/⌘ + U | Underline |
| Ctrl/⌘ + Z | Undo |
| Ctrl/⌘ + / | Shortcut help |

---

Your document is saved locally in the browser. Export it as Markdown or HTML at any time. “Look” in the “⋯” menu changes the whole site: **Float Glass**, or the editor’s own.
`;

export function sampleMarkdown(locale: Locale) {
	return locale === "en" ? en : zh;
}
