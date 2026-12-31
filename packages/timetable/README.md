# @yumg/yuetimetable

[`@yumg/yueditor`](../folio/README.md) 的课程表：一周的表，一天的课，自己填，也能把教务系统的课表贴进来。是文档里的一个块，也能单独用。

- **手机上整周一屏**，宽一点的地方字大一些，1080px 以上右边多出选中那一天的课。看的是它自己有多宽，不是窗口。
- **单双周、第几周到第几周、大节**（两节一行）都算好；同一时间有别的课时不让存，写明和谁撞了。
- **从教务系统导入**：选中网页里的课表复制，贴进来。只在本机读，不请求任何地址，不保存登录信息。
- **Markdown 能带走**：一行一次课，在别处打开也看得懂。
- **数据函数**：`@yumg/yuetimetable/lessons` 告诉你今天有什么课、下一节在哪，不需要编辑器，也不碰 DOM。
- **零依赖**，不需要 React。为什么这样做见[设计](../../docs/design/2026-12-29-timetable.md)。

> 还没有发布到 npm。目前可以在本仓库里从 `packages/timetable/src` 引入，或先构建出 `dist`（`pnpm --dir packages/timetable build`）。

## 使用

```ts
import { createEditor } from "@yumg/yueditor";
import { timetablePlugin } from "@yumg/yuetimetable";
import "@yumg/yueditor/style.css";
import "@yumg/yuetimetable/style.css";

const timetable = timetablePlugin(); // 只创建一次，几个编辑器可以共用

createEditor("#editor", { plugins: [timetable] });
```

之后输入 `/课程表`，或者从“＋”里插入。

| 选项 | 说明 | 默认 |
| --- | --- | --- |
| `onOpen(close)` `onClose()` | 卡片或“⋯”菜单打开时、收起时。Android 的返回键到不了网页，宿主在这里接住，按返回时调用 `close` | |
| `onAsk({ editor, block, text, prompt })` | 「让 AI 整理」交给你自己的助手。`text` 是用户贴的、说的，`prompt` 是给模型的完整的话，`block` 是哪一张 | 交给编辑器里会这件事的插件；没有就没有这个按钮 |
| `now()` | 现在几点，测试用 | `new Date()` |

### 让 AI 整理

配上 [`@yumg/yueagent`](../agent/README.md)：

```ts
createEditor("#editor", { plugins: [timetablePlugin(), createAgent()] });
```

“⋯”里和空的课程表上多一个“让 AI 整理”。把课表贴进去，什么格式都行，或者说一句要怎么改；助手整理好，先画在表上，接受了才写进去。装了这个插件，助手就有 `read_timetable`、`set_timetable`、`update_timetable`，不用别的设置；[MCP](../mcp-rs/README.md#课程表) 也有。时间撞了、节次或周数超出的，程序会退回去让它改。

三个工具由插件自己声明（`timetableTools`，也在 `timetableSchema.tools` 里）：名字、说明、参数（JSON Schema）和做法。`@yumg/yueagent` 和 MCP 都不认识课程表，只是把编辑器里各种块声明的工具接上；接自己的 AI 也用这一份，见[给 AI 的工具](../folio/README.md)。

### 不用编辑器

```ts
import { createTimetable, emptyTimetable } from "@yumg/yuetimetable";

const view = createTimetable(element, { table: emptyTimetable(), fill: true, onChange: save });
view.update({ table }); // 别处改了
view.destroy();
```

| 选项 | 说明 | 默认 |
| --- | --- | --- |
| `table` | 课程表的数据，不改动它，改了给一份新的 | 必填 |
| `onChange(table)` | 改了以后 | |
| `readOnly` | 只能看，点课看详情 | `false` |
| `fill` | 占满元素的高度，每节课的高度跟着算 | `false`，按内容 |
| `actions` | 右上角的“⋯”和“＋”。自己放按钮时关掉，用 `view.add(from)`、`view.settings(from)`、`view.importSchool(from)`、`view.ask(from)` | `true` |
| `was` | 原来的那张：画出加了、改了、去掉了哪些，点一门仍然能改 | |
| `onAsk(text, table)` | 有它才有「让 AI 整理」 | |
| `locale` `translate` | 语言（`zh`、`en`）和自己的文案 | 页面的 |
| `openMenu({ anchor, label, items, onClose })` | 用你自己的菜单代替“⋯”的菜单，返回关闭它的函数。放进编辑器时自动用编辑器的 | 课程表自己的 |
| `now` `onOpen` `onClose` | 同上 | |

颜色跟着外面的 `--fo-*` 或 `--ui-*` 变量，深色看最近的 `data-theme`，没有就看系统。

## 怎么用

| 要做的 | 怎么做 |
| --- | --- |
| 加课 | 点空格子，或右上角“＋”。只写课名就能存；默认连上两节 |
| 一次选几节 | 电脑上在空格子里按住往下拖；手机上在卡片的数字上划 |
| 同一门课再加一次 | 点课 → 再加一次。写一样的课名也算同一门 |
| 只上某几周 | 卡片里选单周、双周，或“自己选”，在数字上划 |
| 改、删 | 点课。之后 5 秒内可以撤回，也可以用编辑器的撤销 |
| 开学日期、作息、几节一行 | 右上角“⋯” → 课程表设置。开学日期选那一周的任意一天，自己换成星期一 |
| 换周 | 左右滑、箭头，或 `←` `→`；`T` 回到这一周，`N` 加课 |
| 看一天 | 切到「日」；1080px 以上点表头的日子 |

- 手机上在文档里，按钮和课第一下就有反应；点空格子或空白处是选中整张表，再点空格子才加课。文档只读时直接能点。
- 键盘的快捷键只在焦点在课程表里时有用，不占编辑器的。
- 晚上没有课时收成一行，点了展开；没有周末的课只画五列。
- 同一时间有两次课（例如 Markdown 里就是这样写的），并排画两个，再多写“+1”。

### 从教务系统导入

“⋯” → 从教务系统导入。在教务系统的课表页面选中整张表，复制，贴进去。

- 读的是“星期 × 节次”的表格，按强智的教务系统试过；别家的能读一部分，读不懂的写出来。
- **一次只有一周的课**，别的周才上的不在里面。可以一周一周接着贴，已经有的不会重复。
- 知道是第几周，就能从表头的日期推出开学日期；表格里没有写时会问。校历也能贴，用来补这个。
- 先画成虚线框，看过再点“全部加入”。空的课程表连作息一起用学校的，填过的不改。

## Markdown

````md
```timetable
start: 2027-03-01
weeks: 18
periods: 08:00-08:45, 08:55-09:40, 10:00-10:45, 10:55-11:40
Mon 1-2 | 高等数学 | A201 | 张老师 | 1-16
Tue 1-2 | 大学物理 | 实验楼 305 | | 2-16 even
Fri 3-4 | 体育 | 操场 | | | 带球拍
- | 社会实践 | | | 1-8
```
````

- 一行一次课：星期和节次、课名、地点、老师、哪几周、备注，后面空的可以不写。`-` 是没有固定时间的课，画在表的下面。
- 上面可以有 `name`、`start`（第一周的星期一）、`weeks`（一共几周）、`periods`、`group: 2`（两节一行）。
- 哪几周写 `1-8,10`，单双周加 `odd`、`even`，不写是每周。
- 内容里的 `|` 写成 `\|`。没有读懂的行留着，画在表的下面，写回去时还在。
- 导出 HTML 是一张普通的表格，一行一次课，贴到哪里都看得懂。
- 编辑器的预览和只读渲染器里是画出来的那张表：整学期的课都在，每节写着哪几周，没有“今天”，深浅色跟着页面。只显示、不编辑的页面用很小的入口 `@yumg/yuetimetable/reader`，服务端也能用：`installPlugin(timetableReader)`（`installPlugin` 从 `@yumg/yueditor/core` 导入），再引入 `style.css`。只要那张表，用同一个入口的 `timetableHtml(table, "zh")`。

## 数据函数

```ts
import { collectTimetables, currentOf, lessonsOn } from "@yumg/yuetimetable/lessons";

for (const { block, table } of collectTimetables(blocks)) {
	const { on, next } = currentOf(table, new Date());
	if (next) console.log(next.lesson.course.name, next.lesson.slot.place, next.minutes);
}
```

| 函数 | 说明 |
| --- | --- |
| `collectTimetables(blocks)` | 一篇文档里的课程表，和它们是哪个块 |
| `lessonsOn(table, day)` | 那一天（`"2027-03-01"`）实际上的课，按时间排。学期外面是空的；没有开学日期时只有每周都上的 |
| `currentOf(table, now)` | `on` 正在上的，`next` 今天的下一节，各带分钟数；没有是 `null` |
| `weekOf(table, day)` | 第几周，学期外面是 `null` |
| `startOf` `endOf` | 一次课几点开始、结束 |
| `toTimetable(value)` | 把来路不明的数据整理成能用的，不认识的去掉 |

`compareTimetables(was, now)` 给出两张之间加了、改了、去掉了哪几次课。`readTimetable`、`writeTimetable` 读写上面那种 Markdown；`propsOf(table)` 是写回块里的 `props`，去掉的字段写成 `undefined`；`timetableSchema` 只有格式，没有界面，给服务器上的渲染和 [MCP](../mcp-rs/README.md) 用。
