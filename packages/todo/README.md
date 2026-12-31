# @yumg/yuetodo

把 [`@yumg/yueditor`](../folio/README.md) 的待办变成任务清单：日期、重要、步骤进度、收起已完成。还是原来的待办块，一个块一件事，只是能记更多。

- **没有设置就什么都不多显示**：设了日期、标了重要或有步骤，文字下面才出现一行小字。
- **日期面板**：今天、明天、下周一、不设日期，加一个月历；还能选那天几点提醒。手机上从键盘工具栏的按钮处打开，键盘不动或被它顶替（由编辑器的 `keyboardPanels` 决定）。
- **步骤**就是缩进在下面的待办，上级显示“2/5”，没有另外的数据。
- **Markdown 能带走**：写成 Obsidian Tasks 的格式，在别处打开也看得懂。
- **数据函数**：`@yumg/yuetodo/tasks` 从文档里取出所有待办，用来做跨文档的“今天”“重要”页面，不需要编辑器，也不碰 DOM。
- **零依赖**，不需要 React。只用了编辑器公开的[插件接口](../folio/README.md#插件)，想自己写插件可以照着看。

> 还没有发布到 npm。目前可以在本仓库里从 `packages/todo/src` 引入，或先构建出 `dist`（`pnpm --dir packages/todo build`）。

## 使用

```ts
import { createEditor } from "@yumg/yueditor";
import { todoPlugin } from "@yumg/yuetodo";
import "@yumg/yueditor/style.css";
import "@yumg/yuetodo/style.css";

const todo = todoPlugin(); // 只创建一次，几个编辑器可以共用

createEditor("#editor", { plugins: [todo] });
```

React 相同：`<FolioEditor plugins={PLUGINS} />`，`PLUGINS` 写在组件外面。

| 选项 | 说明 | 默认 |
| --- | --- | --- |
| `hideFinished` | 一开始就收起已完成的待办 | `false` |
| `stay` | 刚勾上的待办多少毫秒后收起 | 留在原处，到下次打开文档 |
| `weekStart` | 月历的第一列：`0` 周日，`1` 周一 | 按语言 |
| `onRemind` | 手动选了提醒时间时调用。提醒由宿主发出，这时去要通知权限正好 | |
| `buttons` | 在格式工具栏、键盘工具栏和手柄菜单里放“日期”“重要”按钮 | `true` |

### 在文档里

| 要做的 | 怎么做 |
| --- | --- |
| 设日期 | 光标在待办里时点“日期”按钮；已有日期的，直接点文字下面的日期 |
| 设几点提醒 | 日期面板里点“提醒”，月历换成钟点：先点小时，再点分钟（5 分钟一格）。还没有日期的，设成下一个到这个钟点的日子；已经过了的会标出来；换日期时钟点不变，不设日期就一起去掉 |
| 标为重要 | 点星形按钮；选中几条时一起标上，全都是重要的时候再点取消 |
| 直接打字 | 源码模式、导入和粘贴时，行尾的 `📅 2026-12-30`、`⏫` 会读成日期和重要；在所见即所得里打出来的只是文字 |
| 加步骤 | 在待办下面再写待办，缩进一级。上级的数字只算直接下一级 |
| 收起已完成 | 见下 |

日期的颜色：今天是主色，过期的是红色；已完成的不再变色。过了午夜会自己更新。只读时只显示，不能点。

按回车新起一条时，不会带上上一条的日期和重要；文字的大小会沿用，这是编辑器对所有列表的行为。

### 自己排按钮

按钮的名字是 `todoDue` 和 `todoImportant`，写进编辑器的 `toolbar` 或 `keyboardToolbar` 列表就出现在那个位置：

```ts
createEditor(el, {
	plugins: [todo],
	keyboardToolbar: { list: ["todo", "todoDue", "todoImportant", "indent", "outdent", "undo", "redo"] },
});
```

它们只在光标所在的块或选中的块里有待办时出现。日期面板的名字是 `todoDue`，也可以从自己的按钮打开：`editor.openPanel("todoDue", { anchor: button })`。

### 收起已完成

```ts
todo.setHideFinished(editor, true);
todo.isHidingFinished(editor); // true
```

- 每一串连着的待办各自收起，后面留一行“已完成 3 项”，点它展开或再收起。做完的待办连同它下面缩进的内容一起收起。
- 刚勾上的留在原处，下次打开这篇文档时才收起：列表不会在手指下面跳走，点错了再点一下就行。要过一会儿就收起，用 `todoPlugin({ stay: 900 })`（毫秒）。这一行只数已经收起的。
- 只是不显示：文档、Markdown、字数都不变，查找能找到，也不产生撤销步骤。
- 编辑器不记住这个设置，由宿主保存，下次用 `hideFinished` 或 `setHideFinished` 传回来。

## Markdown

```md
- [ ] 给阳台的花浇水 📅 2026-12-30 ⏫
- [ ] 准备去海边
  - [x] 订车票
  - [ ] 收拾行李
```

设了提醒的，日期前面多一段 `⏰ 2026-12-30 09:30`，是 Obsidian 的 Reminder 插件的写法。读的时候可以只有 `⏰`；它和 `📅` 不是同一天时当作文字，因为这里提醒总在日期那天。

和 Obsidian 的 Tasks 插件写法相同。`⏫`（高）和 `🔺`（最高）都读成重要，写回时用 `⏫`；其他记号（重复、开始日期等）不认识，原样留在文字里。不存在的日期（2 月 30 日）也当作文字。

没有装这个插件的编辑器里，它们就是行尾的几个字，不会丢。

块里的数据是 `props.due`（`"2026-12-30"`，没有时间和时区，在哪台设备上都是同一天）、`props.time`（`"09:30"`，当地的钟点，没有日期就没有它）和 `props.important`（`true` 或没有）。

服务端没有编辑器时，要先登记一次，Markdown 才会按这个格式转换：

```ts
import { installPlugin, parseMarkdown } from "@yumg/yueditor/core";
import { todoPlugin } from "@yumg/yuetodo";

installPlugin(todoPlugin());
const blocks = parseMarkdown(markdown);
```

## 取出待办

```ts
import { collectTasks, compareTasks, isInView } from "@yumg/yuetodo/tasks";

const tasks = collectTasks(editor.getBlocks());
const today = tasks.filter((task) => !task.checked && isInView(task, "today")).sort(compareTasks);
```

每一项是 `{ id, text, checked, due?, time?, important?, steps?, parent? }`，都是普通数据，可以直接存进数据库；`id` 是块的 id，`parent` 是它所属的上级待办。没有文字的待办不算。

| 函数 | 说明 |
| --- | --- |
| `collectTasks(blocks)` | 文档里的全部待办，按出现的顺序 |
| `isInView(task, view, now?)` | 是否属于一个列表：`today`（到期和过期的）、`important`、`planned`（有日期的）、`all`。步骤自己有日期或重要时才单独出现在前三个里；`all` 里不列步骤 |
| `compareTasks(a, b)` | 排序：日期早的在前，同一天里重要的在前，再按钟点，没有日期的在最后 |
| `dueGroup(due, now?)` | `overdue` `today` `tomorrow` `week`（7 天内）`later` |
| `dayLabel(due, { locale, names, now? })` | 显示用的日期：昨天、今天、明天，或“12月30日周三”，不是今年的带年份 |
| `stepsOf(blocks, index)` | 某个待办的步骤：`{ done, total }` |
| `today()` `toDay(date)` `fromDay(day)` `addDays(day, n)` `isTime(value)` `timeNow()` `daysBetween(a, b)` `nextMonday(day)` `monthDays(month, weekStart)` `isDay(value)` | 日期计算，按日历算，不受夏令时影响 |

改一条不在编辑器里的待办，直接改块的 `props` 再存回去；正开着的文档要通过它的编辑器改：`editor.updateBlocks([id], { props: { checked: true } })`。

## 外观与文案

颜色全部来自编辑器的 `--fo-*` 变量，换了外观会跟着变。类名以 `yt-` 开头：`yt-facts`（文字下面那行）、`yt-due`（`data-when` 是 `today`、`overdue` 等）、`yt-star`、`yt-steps`、`yt-finished`、`yt-dates`（日期面板）；重要的待办整块带 `yt-important`。

内置中文和英文，文案都在 `todo` 组里，用编辑器的 `messages` 覆盖：

```ts
createEditor(el, { plugins: [todo], messages: { todo: { important: "加星" } } });
```

## 没有做的

- 发出提醒。这要靠系统通知，由宿主来做，日期和钟点可以用 `collectTasks` 取到。
- 重复的待办，做完自动排下一次。
- 在预览和只读渲染器里收起已完成的，那里全部列出来。步骤进度、日期和星标都有，位置和编辑器里一样；只有日期写全，不说“今天”“逾期”，因为网页做好以后不知道是哪一天打开的。只显示、不编辑的页面用很小的入口 `@yumg/yuetodo/reader`：`installPlugin(todoReader)`，再引入 `style.css`。
- 只在完整编辑器里可用，模块化入口（`@yumg/yueditor/modular`）没有插件。
