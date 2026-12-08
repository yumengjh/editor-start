# 输入法与跨块选区原型：P0 风险验证

- 日期：2026-12-08
- 状态：Chromium 自动化验证完成；手工矩阵待测
- 任务：第一批 T6，见 [2026-12-08-wave1-plan.md](2026-12-08-wave1-plan.md)
- 设计依据：[2026-12-08-large-doc-collab-design.md](2026-12-08-large-doc-collab-design.md) 的「输入链路」「选区模型与跨块选区」
- 文件：`prototypes/ime-selection/index.html`（原型）、`e2e/ime-spike.spec.ts`（自动化测试）、`playwright.spike.config.ts`（测试配置）

## 摘要

- **在 Chromium 里，设计的做法成立。** 在输入法的第一个按键（keydown，`keyCode` 229）里同步删除跨块选区、把光标留在起点，之后的组合完整保留：组合文字出现在起点，只触发一次 compositionstart，提交结果正确，焦点没有移动。删除时起点块整块重画和只做最小 DOM 修改，两种方式都通过。
- **compositionstart 兜底在 Chromium 里也成立。** 在 compositionstart 处理函数里删除并恢复光标，浏览器随后把组合文字插在恢复后的位置。
- **推迟远程修改是必要的。** 组合中途重画正在组合的块，Chromium 会丢掉原来的组合，在下一个按键时重新开始一次（第二个 compositionstart，原组合没有 compositionend），结果对不对取决于光标是否恰好恢复对了。推迟之后组合不受影响，结束时一次补画。
- **自动化只能证明浏览器内核这一层。** 真实输入法（macOS 的 NSTextInputClient、Windows 的 TSF）在 keydown 阶段改动 DOM 之后的表现，以及 Safari、Firefox 的行为，要按本文的矩阵手工测。
- **建议按设计实现**：keydown 删除为主路径，compositionstart 和 beforeinput 兜底；组合结束后等浏览器写完提交的文字再读 DOM；正在组合的块推迟 DOM 更新。手工矩阵里失败的浏览器 × 输入法组合，再单独启用设计里的退路。

## 原型

### 打开方式

原型是一个自包含的 HTML 文件：脚本和样式都内联，不依赖 CDN，不需要构建，用 `file://` 直接打开即可。

- Mac：在仓库根目录执行 `open prototypes/ime-selection/index.html`，或者把文件拖进浏览器窗口。
- Windows：把这一个文件复制过去，双击用浏览器打开。

URL 参数可以改变默认开关，页面右侧的「开关」面板也能随时切换：

| 参数 | 作用 |
| --- | --- |
| `?keydown=0` | 关闭输入法首键的 keydown 删除，只靠 compositionstart 兜底 |
| `?printable=0` | 关闭可打印字符的 keydown 删除 |
| `?fallback=0` | 关闭 compositionstart 兜底 |
| `?beforeinput=0` | 关闭 beforeinput 兜底 |
| `?defer=0` | 关闭「组合期间推迟远程修改」 |
| `?dom=minimal` | 删除时起点块只做最小 DOM 修改（默认整块重画） |
| `?overlay=1` | 用覆盖层代替 Highlight API 绘制选区 |
| `?logsel=1` | 日志里记录 selectionchange |

### 实现了什么

| 设计要求 | 原型里的做法 |
| --- | --- |
| 块与模型 | 5 个各自独立的 contenteditable 块；模型是纯文本块数组 `{ id, text }`，没有 marks；DOM 由模型渲染，原生输入之后读回模型 |
| 进入编辑器管理模式 | 拖选离开起始块；在块的首行、末行按 Shift + ↑/↓；在块首、块尾按 Shift + ←/→；Shift + 点击另一个块；在已全选的块里再按一次 Cmd/Ctrl + A；`spike.setSelection()` |
| 回到原生选区 | 拖选时指针回到起始块；Shift + 方向键让焦点端回到锚点所在的块 |
| 绘制 | CSS Custom Highlight API：每个块一个 Range，注册成同一个高亮 `spike-selection`；完全选中的中间块加底色，空块也看得见；不支持该 API 时（或 `?overlay=1`）用 `Range.getClientRects()` 画覆盖层 |
| 键盘焦点 | 焦点放在范围起点所在的块，原生选区折叠在起点，用 `caret-color: transparent` 隐藏光标；拖选过程中焦点留在起始块，mouseup 时再移到起点块 |
| 指针拖选 | 指针离开起始块之后，对 `mousemove` 一律 `preventDefault`，阻止浏览器继续扩展块内的原生选区；终点用 `caretPositionFromPoint` / `caretRangeFromPoint` 计算（同 `dom/selection.ts` 的 `offsetFromPoint`）；指针在两块之间时取最近的块 |
| 删除 | 按设计的顺序：起点块尾部、中间块、终点块头部，终点块剩下的部分并入起点块，起点块保留 id；日志里打印对应的 `Tx` 操作；光标留在起点 |
| 兜底 | compositionstart 时选区还在就删除；没有 keydown 的输入（表情面板、听写、系统菜单）在 beforeinput 里先删除再插入 |
| 本地组合 | compositionstart 时记下起点（DOM 坐标和模型坐标）以及块的原文；组合期间不改模型；compositionend 之后，等下一次 input、keydown、compositionstart、mousedown、远程修改或下一个任务（`setTimeout(0)`），谁先到就在那时读 DOM，用原文的头尾算出组合出的文字，插到映射后的起点 |
| 远程修改 | 模型立即更新；正在组合的块推迟 DOM 更新，其他块立即重画；正在组合的块被远程删除时，DOM 保留到组合结束（相当于虚拟列表的「钉住」），组合出的文字按设计的冲突语义丢弃 |
| 复制、剪切、粘贴 | 写入 Markdown（段落之间空一行）、HTML 和 `application/x-folio-blocks`；剪切 = 复制 + 删除；粘贴先删除选区再插入，多个段落拆成新块 |

跨块选区上的按键处理：

| 按键 | 处理 |
| --- | --- |
| 可打印字符 | keydown 时同步删除（路径 `keydown-printable`），不 `preventDefault`，字符由浏览器原生插入 |
| 输入法首键：`keyCode` 229，或 `key` 为 `Process`、`Dead` | keydown 时同步删除（路径 `keydown-ime`），不 `preventDefault`，组合在起点块里继续。不会开始组合的按键除外：修饰键、Caps Lock、Esc、Tab、方向键和翻页键、F 键，以及带 Cmd/Ctrl 的组合键，输入法可能把它们也报成 229 |
| Backspace、Delete | 删除 |
| Enter | 先删除，再拆块 |
| ←、↑ / →、↓ | 折叠到起点 / 终点 |
| Shift + 方向键 | 移动焦点端，可以越过块边界；连续 Shift + ↑/↓ 记住横坐标 |
| Esc | 折叠到起点 |
| Cmd/Ctrl + A | 选中所有块 |
| Cmd/Ctrl + C、X、V | 交给 copy、cut、paste 事件处理 |
| 其他 Cmd/Ctrl 组合键（撤销、格式等） | 阻止默认行为，原型不处理 |
| 其他（修饰键、F 键、`Unidentified`） | 不动选区 |

为了方便手工测试，原生模式下也补了几样块编辑器的基本操作：Enter 拆块，块首 Backspace、块尾 Delete 合并，方向键在块边界处移到相邻的块。

### 调试面板

- **状态**：当前模式（原生选区、编辑器管理的跨块选区、组合输入中），选区的锚点和焦点，组合的起点和已推迟的远程修改数，最近一次删除的路径和耗时，模型与 DOM 的对照，浏览器 UA 和是否支持 Highlight API。
- **开关**：与上面的 URL 参数一一对应，另有「重置文档」「选中 b1:4 → b3:4（API）」「全选所有块」三个按钮。
- **模拟远程修改**：选目标块和延迟秒数，执行「开头插入」「末尾插入」「删除开头 2 个字」「在它前面插入新块」「删除这个块」；或者开启「连续远程输入」，每隔一段时间在目标块开头插入一个数字。目标块默认是执行时最近聚焦的块。面板上的按钮不抢焦点。
- **事件日志**：keydown、keyup（key、code、keyCode、isComposing、修饰键），beforeinput、input（inputType、data、isComposing），composition 系列事件，焦点变化，复制粘贴，以及原型自己的动作：进入和退出跨块选区、删除及其路径、`Tx` 操作、组合提交、远程修改是否推迟。异常情况以红色 `warn` 显示。「复制日志」会带上浏览器 UA。
- `window.spike`：自动化测试用的接口，也可以在 DevTools 里直接调用。

## 自动化测试

### 运行方式与结果

在 Linux 上通过 SSH 到 Mac 运行：

```bash
ssh mac '. /tmp/folio-env.sh; cd .worktrees/t6-ime && node_modules/.bin/playwright test -c playwright.spike.config.ts'
```

`playwright.spike.config.ts` 直接打开 `file://` 下的原型，不启动 Web 服务。同一套用例在 Playwright 自带的两种 Chromium 上各跑一遍：headless shell（默认）和完整版 Chromium 的新 headless 模式。

- 环境：Apple Silicon Mac，macOS 26.5.1；Playwright 1.62.1；两种构建都是 Chromium 151.0.7922.34。
- 结果：29 个用例 × 2 种构建，`58 passed (9.0s)`；`--repeat-each=3` 连跑三遍，`174 passed (28.5s)`，没有不稳定的用例。`tsc --noEmit` 通过。
- 测试失败时，原型的事件日志会作为附件保存；设置 `SPIKE_LOG=1` 会把每个用例的日志打印出来。

### 怎样模拟输入法

- **组合**：CDP 的 `Input.imeSetComposition` 设置标记文字，`Input.insertText` 提交。它们和系统输入法走同一条 IPC（`RenderWidgetHostImpl::ImeSetComposition` / `ImeCommitText`）进入渲染进程，事件顺序也相同：compositionstart → compositionupdate → beforeinput（`insertCompositionText`）→ input → …… → compositionend。
- **按键**：CDP 的组合命令本身不产生 keydown。真实输入法在 Chromium 里每个按键之前都有一个 keydown（`keyCode` 229），所以测试用 `Input.dispatchKeyEvent`（`rawKeyDown`，`windowsVirtualKeyCode: 229`，`key: "Process"`）补发，之后再发 keyup。页面收到的是 `key="Process" keyCode=229 isComposing=false`。真实环境里 `key` 的值因平台和浏览器而异，原型以 `keyCode` 229 为准；手工测试会记下实际的值。
- **标记文字**：按 macOS 拼音的样子，输入 nihao 时依次是 `n`、`ni`、`ni h`、`ni ha`、`ni hao`，按空格提交「你好」。

### 覆盖了什么

| 用例 | 证明了什么 |
| --- | --- |
| 拖出起始块进入跨块选区 | 指针离开起始块就切换到编辑器管理模式；Highlight API 画出 3 段；焦点和折叠的原生光标在起点；光标被隐藏 |
| 指针回到起始块 | 退回原生选区，高亮清除；接着打字只替换块内的选区 |
| 反向拖选后用输入法输入 | mouseup 时焦点移到范围起点所在的块（b2），输入法首键删除时不必移动焦点 |
| 在跨块选区上打字 | keydown 时删除；字符由浏览器原生的 insertText 插入，不是原型代插的 |
| 不产生文字的按键 | 修饰键和 `Unidentified` 不影响选区；被报成 `keyCode` 229 的 Shift、Ctrl + 空格、Esc、↓ 也不删除 |
| Backspace、Delete | 删除并合并，光标在起点，后续输入的位置正确 |
| Enter | 先删除再拆块，焦点到新块开头 |
| 复制、剪切、粘贴 | 原生选区折叠时，Chromium 仍然触发 copy 和 cut；三种格式都写入；剪切后删除；在另一个跨块选区上粘贴，替换选区并拆出新块 |
| Shift + 方向键 | 越过块边界进入跨块选区、继续扩展、退回原生选区；焦点始终在范围起点所在的块 |
| 方向键折叠、连按两次全选 | ←/→ 折叠到起点/终点；第一次 Cmd/Ctrl + A 选中当前块，第二次选中所有块，打字后只剩一个块 |
| 覆盖层绘制 | 不用 Highlight API 时画出 3 个矩形，高亮注册表里没有条目 |
| keydown(229) 路径，起点块整块重画 / 最小修改 | 按下第一个键时已经删除并合并；组合文字在起点；组合期间模型不变；提交正确；compositionstart 只有 1 次；删除发生在 compositionstart 之前；没有 warn |
| compositionstart 兜底，整块重画 / 最小修改 | 删除发生在 compositionstart 处理函数里、第一个 compositionupdate 之前，组合照常进行 |
| 关闭 keydown 删除 | 带着真实的按键序列，也能落到 compositionstart 兜底 |
| beforeinput 兜底 | 不带组合、不带按键的 `Input.insertText`（相当于表情面板、听写）走 beforeinput |
| 块边界上的组合 | 起点在块尾、终点在块首；整块选区（起点块被清空后再组合）；没有选区时在块首、块尾组合 |
| 空块 | 在空块里组合；跨到空的终点块 |
| 部分提交 | 先提交「你好」，接着组合「吗」：两次组合、两次提交，顺序正确 |
| 取消组合 | 选区保持删除后的状态，提交的文字为空 |
| Safari 式的 Enter | `keyCode` 229 的 Enter 不拆块（Safari 用 Enter 提交拼音后还会发这样一个 keydown） |
| 远程修改正在组合的块 | 三处远程修改（组合之前插入、之后删除、同一位置插入）立即进入模型，DOM 不动，组合继续；提交后一次补画，组合文字落在映射后的位置，同一位置的远程插入排在组合文字之后，光标在组合文字之后 |
| 远程修改其他块 | 修改其他块、在组合块前面插入新块、删除另一个块，都立即生效，组合不中断 |
| 远程删除正在组合的块 | 模型里立即删除，DOM 保留到组合结束；提交后块消失，组合出的文字丢失 |
| 观察：关闭推迟 | 见下文 |
| 事件顺序模拟：WebKit、Gecko | 用合成事件模拟另外两种内核的提交顺序：原型等浏览器写完提交的文字才读 DOM，拼音没有进入模型 |

### 证据：事件顺序

下面是 headless shell 上的实际日志（时间是毫秒，省略了 keyup 和部分重复行）。keydown(229) 路径：

```text
 64.0  key     keydown  key="Process" code=KeyN keyCode=229 isComposing=false
 65.2  delete  同步删除选区（路径 keydown-ime）  保留 b1，删除 b2,b3，光标 b1:4，DOM rerender，1.1ms
 65.2  tx      deleteText(b1, 4, 10); deleteBlocks([b2]); deleteText(b3, 0, 3); insertText(b1, 4, "DEFGHIJ"); deleteBlocks([b3])
 75.1  comp    compositionstart  data="" 块=b1
 75.1  comp    compositionupdate  data="n"
 75.3  input   beforeinput  insertCompositionText data="n" isComposing=true
 78.4  key     keydown  key="Process" code=KeyI keyCode=229 isComposing=true
 78.6  comp    compositionupdate  data="ni"
 ……
 91.5  key     keydown  key="Process" code=Space keyCode=229 isComposing=true
 91.9  comp    compositionupdate  data="你好"
 92.0  comp    compositionend  data="你好"
101.9  commit  组合结果写入模型（触发 timeout）  b1:4 "你好"
```

compositionstart 兜底（没有 keydown）：

```text
 27.9  comp    compositionstart  data="" 块=b1
 28.2  delete  同步删除选区（路径 compositionstart）  保留 b1，删除 b2,b3，光标 b1:4，DOM rerender，0.1ms
 28.2  comp    compositionupdate  data="n"
 ……
 34.1  comp    compositionend  data="你好"
 34.2  commit  组合结果写入模型（触发 timeout）  b1:4 "你好"
```

组合期间收到远程修改（推迟）：

```text
 31.8  comp    compositionupdate  data="zhong"
 33.1  remote  远程修改已进模型，DOM 推迟（b2 正在组合）  insertText(b2, 0, "R")
 34.1  remote  远程修改已进模型，DOM 推迟（b2 正在组合）  deleteText(b2, 8, 10)
 36.7  remote  远程修改已进模型，DOM 推迟（b2 正在组合）  insertText(b2, 6, "S")
 42.6  comp    compositionupdate  data="zhong w"
 ……
 45.6  comp    compositionend  data="中文"
 53.7  commit  组合结果写入模型（触发 timeout）  b2:6 "中文"，补画 3 个推迟的远程修改
```

Chromium 的最后一个 input 在 compositionend 之前，compositionend 之后不再有 input，所以提交由下一个任务触发（日志里的「触发 timeout」）。删除涉及 3 个块，耗时 0.1–1.1ms（含日志），只说明删除是同步的小操作，不是性能测量。

### 观察：组合中途重画正在组合的块

用 `?defer=0` 关闭推迟，组合到 `ni` 时让远程修改重画这个块：

```text
 29.5  comp    compositionupdate  data="ni"
 30.7  warn    推迟已关闭：远程修改直接重画了正在组合的块 b2  insertText(b2, 0, "R")
 32.6  key     keydown  key="Process" code=KeyH keyCode=229 isComposing=false
 32.8  comp    compositionstart  data="" 块=b2
 32.8  warn    组合还没结束又收到 compositionstart：浏览器重新开始了组合  原组合在 b2
 32.8  comp    compositionupdate  data="ni h"
 ……
 40.6  comp    compositionend  data="你好"
```

重画删掉了组合所在的文本节点，Chromium 的组合区间随之失效：下一个按键已经是 `isComposing=false`，浏览器用输入法给出的完整标记文字 `ni h` 在当前光标处开始了一次新组合，原组合没有 compositionend。最终文字是对的，只是因为原型在重画后把光标恢复到了映射后的位置；光标放错，组合文字就会出现在别处。真实输入法此时仍认为原组合在进行，Safari、Firefox 怎样处理也不知道。所以设计里「组合期间推迟这个块的 DOM 更新」必须保留。

### 自动化里踩到的坑

- **`nativeVirtualKeyCode` 引发按键风暴。** CDP 的按键事件只要带上 `nativeVirtualKeyCode`，macOS 上完整版 Chromium 的新 headless 模式就会在按键按下后不停地派发 `key="Unidentified" keyCode=0` 的 keydown，每秒数千个，把日志冲掉。headless shell 没有这个问题。测试里的按键因此都不带这个字段。这也顺带说明：跨块选区上不认识的按键必须不动选区。
- **测试文件和主 e2e 共用 `e2e/` 目录。** 主配置 `playwright.config.ts` 也会扫到 `ime-spike.spec.ts`，所以文件里写了 `test.skip`：只有 `baseURL` 是 `file://` 时才运行。更干净的做法是在主配置里加 `testIgnore: "ime-spike.spec.ts"`，这个文件不归 T6，留给协调人决定。
- **剪贴板**：两种 headless 构建用的都是进程内的剪贴板，复制粘贴测试不会改动 Mac 的系统剪贴板。

## 自动化证明不了什么

- **真实输入法这一层。** CDP 绕过了 macOS 的 NSTextInputClient、Windows 的 TSF。真实环境里，输入法在页面收到 keydown(229) 之前就已经处理了这个按键，自己维护着标记文字、候选窗位置和光标前后的上下文；页面在 keydown 里改动 DOM 之后，这些状态是否还对得上，测试看不到。测试里 keydown 和组合是两条独立的 CDP 消息，时序比真实情况更宽松。
- **候选窗的位置。** 删除之后候选窗应该贴着起点，headless 里没有候选窗。
- **Safari 和 Firefox。** 这台 Mac 只装了 Chromium，Playwright 的 WebKit 和 Firefox 也没有模拟输入法的接口。两种内核的提交顺序只用合成事件模拟了原型自己的处理逻辑：WebKit 可能先发 compositionend、后写入提交的文字，Firefox 会在 compositionend 之后再发一次 input。
- **各输入法自己的行为**：搜狗的中英切换、标点直接上屏、联想；微软拼音的嵌入式转换；双拼、模糊音等。
- **真实指针和触控板**：拖到视口边缘的自动滚动、触控板的惯性、三击选段。移动端本期不做。
- **读屏软件**：编辑器管理的选区对读屏软件不可见（原生选区是折叠的）。
- **真实编辑器里的路径**：原型只有纯文本，没有 marks、行内 Markdown 快捷输入、待定格式，也没有虚拟滚动和 CRDT。
- **撤销**：原型没有实现撤销。

## 手工测试矩阵

### 准备

- 每个环境开始前，在「状态」面板里确认浏览器版本和「Highlight API：支持 / 不支持」，并记下系统版本和输入法版本。
- 每个用例开始前点「重置文档」，再点事件日志的「清空」。
- 每个用例记录：是否通过；日志里「同步删除选区（路径 …）」显示的路径；是否出现红色 `warn`。失败时点「复制日志」，把日志贴进测试记录。
- 失败的表现，出现任何一种都算失败：
  - 首字母丢失：结果是「i hao」，或候选从 i 开始；
  - 首字母残留或重复：结果是「n你好」「nn」之类；
  - 组合被打断：拼音字母直接上屏，或者候选窗消失；
  - 候选窗位置不对：出现在原选区的终点、旧的位置或屏幕角落；
  - 删除没有发生，或发生得太晚：组合期间蓝色高亮还在，或者提交之后才删除；
  - 块结构不对：左侧 id 列里该消失的块还在，或者多出空块。

### 环境

| 编号 | 系统 | 浏览器 | 输入法 |
| --- | --- | --- | --- |
| C1 | macOS | Chrome | 系统自带「拼音 - 简体」 |
| C2 | macOS | Chrome | 搜狗输入法 |
| C3 | macOS | Safari | 系统自带「拼音 - 简体」 |
| C4 | macOS | Safari | 搜狗输入法 |
| C5 | macOS | Firefox | 系统自带「拼音 - 简体」 |
| C6 | macOS | Firefox | 搜狗输入法 |
| C7 | Windows 10/11 | Chrome（Edge 可选） | 微软拼音 |
| C8 | Windows 10/11 | Firefox | 微软拼音 |

Safari 没有 Windows 版。有余力时可以补测 Windows 上的搜狗拼音。

### 用例

**M1 基线：块内输入（没有选区）**

- 步骤：点击 b2 文字中间，输入 `nihao`，按空格选「你好」。
- 预期：「你好」出现在光标处；日志里 compositionstart、compositionend 各一次，随后一条 commit；没有 `warn`；状态面板里模型与 DOM 一致。

**M2 跨块选区上直接用输入法输入（核心）**

- 步骤 A（精确）：点「选中 b1:4 → b3:4（API）」，确认 b1 后半、整个 b2、b3 的「第三段：」都是蓝色；直接输入 `nihao`，按空格。
- 预期 A：按下 n 的一瞬间，蓝色高亮消失，b2、b3 消失，b3 剩下的部分接到 b1 后面，拼音出现在「第一段：」之后，候选窗贴着拼音；提交后 b1 是「第一段：你好Third block, English only.」，左侧 id 列只剩 b1、b4、b5；日志里删除的路径是 `keydown-ime`，并且在 compositionstart 之前；compositionstart 只有一次；没有 `warn`。
- 步骤 B（真实拖选）：在 b1 的 quick 前按下鼠标，拖到 b3 的 block 中间松开，然后同样输入 `nihao`、空格。
- 预期 B：b1 = 选区起点之前的文字 + 你好 + 选区终点之后的文字；其余同 A。
- 记录：删除路径，以及日志里第一条 keydown 的 key、keyCode、isComposing 和它相对 compositionstart 的位置。路径是 `keydown-ime` 或 `keydown-printable` 都算正常：有的浏览器先把第一个键当作普通字符派发，再交给输入法。路径是 `compositionstart`，说明这个环境里输入法首键之前没有可用的 keydown。

**M3 反向拖选后输入**

- 步骤：在 b4 中间按下鼠标，向上拖到 b2 中间松开，输入 `zhongwen`，按空格。
- 预期：b2 = b2 起点之前的文字 + 中文 + b4 终点之后的文字；b3、b4 消失；日志里没有「删除时焦点不在起点块」的 `warn`。

**M4 用键盘建立跨块选区后输入**

- 步骤：点击 b2 文字中间，按 Shift + ↓，直到高亮进入 b4；再按一次 Shift + ↑，确认高亮回到 b3；输入 `nihao`，按空格。
- 预期：Shift + ↑/↓ 每按一次，焦点端移动一行，回到 b2 时变回原生选区；提交后 b2 = 起点之前的文字 + 你好 + b3 里终点之后的文字，b3 消失，b4 不变；删除路径、compositionstart 次数、没有 `warn` 等同 M2。

**M5 选区起点在块尾**

- 步骤：点击 b1 末尾，按住 Shift 点击 b3 开头（「第」字之前），输入 `nihao`，按空格。
- 预期：b1 = b1 原文 + 你好 + b3 全文；b2 消失。

**M6 整块选区（起点块被清空）**

- 步骤：点击 b2 开头，按住 Shift 点击 b4 末尾，输入 `nihao`，按空格。
- 预期：b2 只剩「你好」；b3、b4 消失；组合在清空的块里正常进行，候选窗位置正确。

**M7 取消组合**

- 步骤：点「选中 b1:4 → b3:4（API）」，输入 `ni`，按 Esc 取消组合。
- 预期：选中的内容已经删除，不会恢复（这是设计行为：删除发生在第一个按键时）；拼音消失；光标在「第一段：」之后；日志最后一条 commit 的文字是 `""`。

**M8 中文标点直接上屏**

- 步骤：点「选中 b1:4 → b3:4（API）」，在中文模式下直接按 `,`。
- 预期：选区删除，「，」插在起点；日志里的删除路径是 `keydown-ime` 或 `keydown-printable`；高亮没有残留。

**M9 中英切换**

- 步骤：点「选中 b1:4 → b3:4（API）」；单独按一下 Shift，观察；再按一下 Shift 回到原来的模式。然后切到英文模式（搜狗和微软拼音默认用 Shift，macOS 自带拼音默认用 Caps Lock），输入 `abc`。
- 预期：单按 Shift、Caps Lock 都不删除选区，高亮还在，日志里没有「同步删除选区」（Windows 上即使这条 keydown 是 `keyCode` 229 也不删除）；输入 a 时删除并插入，最后是「第一段：abcThird block, English only.」。

**M10 用回车提交拼音字母**

- 步骤：点「选中 b1:4 → b3:4（API）」，输入 `nihao`，按 Enter（多数拼音输入法会把字母直接上屏）。
- 预期：b1 是「第一段：nihaoThird block, English only.」，块没有被拆开。Safari 在 compositionend 之后还会发一个 `keyCode` 229 的 Enter keydown，原型应当忽略它。

**M11 组合期间远程修改同一块**

- 步骤：在「模拟远程修改」里目标块选「最近聚焦的块」，点「开始连续远程输入」；点击 b2 文字中间，慢慢输入 `zhongwenshurufa`，让候选窗停留 3 秒以上；选词提交；再点「停止连续远程输入」。
- 预期：组合期间 b2 的文字不变，数字不出现，状态面板显示「已推迟 N 个远程修改」；候选窗不闪、不消失，组合不中断；提交后数字一次出现在开头，组合文字在你输入的位置，光标在组合文字之后；compositionstart 只有一次，没有 `warn`。
- 对照（可选）：用 `?defer=0` 打开后重复一遍，记录组合是否中断、文字是否错位。

**M12 组合期间修改其他块、插入新块**

- 步骤 A：目标块选 b4，开始连续远程输入；在 b2 里组合并保持候选窗打开；提交；停止连续远程输入。
- 预期 A：b4 实时变化，b2 的组合不中断，提交结果正确。
- 步骤 B：目标块选「最近聚焦的块」，延迟填 5，点「在它前面插入新块」；5 秒内点击 b2 开始组合，并保持到新块出现之后再提交。
- 预期 B：新块出现在 b2 上方，b2 的组合不中断，提交结果正确。

**M13 正在组合的块被远程删除**

- 步骤：目标块选「最近聚焦的块」，延迟填 5，点「删除这个块」；5 秒内点击 b3 开始组合，并保持到日志出现「远程删除块已进模型，DOM 推迟」之后再提交。
- 预期：组合期间 b3 一直可见、组合不中断；提交后 b3 消失，组合出的文字丢失，日志有红色提示「组合出的文字丢失」（设计里的冲突语义）。

**M14 只用 compositionstart 兜底**

- 步骤：用 `index.html?keydown=0` 打开（或取消勾选第一个开关），重复 M2 的步骤 A。
- 预期：结果与 M2 相同；日志里的删除路径是 `compositionstart`，删除记录在 compositionstart 之后、第一个 compositionupdate 之前。重点看首字母是否丢失、候选窗位置是否正确。这一项决定该环境能否依赖 compositionstart 兜底。

**M15 没有按键的输入：表情面板、听写**

- 步骤：点「选中 b1:4 → b3:4（API）」；macOS 按 Ctrl + Cmd + 空格打开表情面板，Windows 按 Win + .；选一个表情。
- 预期：选区删除，表情插在起点；日志里的删除路径是 `beforeinput`，或者 `compositionstart`（表情面板用组合插入时）。

**M16 不用输入法的键盘操作（每种浏览器测一次即可）**

- Backspace、Delete：在跨块选区上按下，选区删除，终点块剩下的部分并入起点块，接着打字的位置正确。
- Enter：先删除再拆块，新块的 id 是 n1、n2……，光标在新块开头。
- 复制、剪切、粘贴：Cmd/Ctrl + C 后粘贴到任意文本编辑器，得到段落之间空一行的纯文本；Cmd/Ctrl + X 同时删除；在另一个跨块选区上 Cmd/Ctrl + V，选区被替换，多段落拆成新块。日志里能看到「复制」「剪切」「粘贴」。
- 方向键：不带 Shift 折叠到起点或终点；Shift + 方向键扩大、缩小选区，回到起始块时变回原生选区。

### 记录表

每格填 ✅ 或 ❌，后面跟删除路径，例如「✅ keydown-ime」；不适用填「—」。

| 用例 | C1 | C2 | C3 | C4 | C5 | C6 | C7 | C8 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| M1 基线 | | | | | | | | |
| M2 跨块选区上输入（A / B） | | | | | | | | |
| M3 反向拖选 | | | | | | | | |
| M4 键盘建立选区 | | | | | | | | |
| M5 起点在块尾 | | | | | | | | |
| M6 整块选区 | | | | | | | | |
| M7 取消组合 | | | | | | | | |
| M8 中文标点 | | | | | | | | |
| M9 中英切换 | | | | | | | | |
| M10 回车提交字母 | | | | | | | | |
| M11 远程修改同一块 | | | | | | | | |
| M12 远程修改其他块 | | | | | | | | |
| M13 组合块被删除 | | | | | | | | |
| M14 compositionstart 兜底 | | | | | | | | |
| M15 表情面板、听写 | | | | | | | | |
| M16 键盘操作（每种浏览器一次） | | — | | — | | — | | |

## 与设计的出入

- **只有纯文本段落。** 没有 marks、行内 Markdown 快捷输入、待定格式和非文本块，也不经过 React、BlockTree 和 CRDT；稳定位置用手写的偏移映射代替。
- **多了两条兜底删除路径。** compositionstart 和 beforeinput，设计的表格里只有 keydown。
- **组合结果读取得更晚。** 在 compositionend 之后、浏览器写完提交的文字时读，不是在 compositionend 时读（见建议 5）。
- **多了一种越过块边界的方式。** 在块首、块尾按 Shift + ←/→ 也会进入跨块选区。
- **Esc 和全选。** 跨块选区上按 Esc 折叠到起点；设计里文字光标处的 Esc 是「选中块」，跨块文字选区上 Esc 怎么处理还要定。块里已全选时再按一次 Cmd/Ctrl + A，原型得到的是覆盖所有块的文字选区；设计里全选可能是块选择，在块选择上直接打字的行为也要定。
- **没有滚动。** 只有 5 个块，拖选靠近视口边缘时不自动滚动，也没有虚拟列表；正在组合的块被远程删除时的「钉住」是原型里手写的。
- **剪贴板格式是简化的。** Markdown 只是把各段纯文本用空行连接，HTML 是一串 `<p>`，内部格式是简化的 JSON，都不是真正的序列化结果。
- **没有撤销。** 其他 Cmd/Ctrl 快捷键被拦下，不处理。
- **原生模式下补的块操作只为方便测试。** Enter 拆块、块首 Backspace 合并、方向键跨块，与真实编辑器的命令无关。

## 建议

### 实现方式

1. **三条删除路径，同一个删除函数。** keydown（可打印字符，以及 `keyCode` 229、`Process`、`Dead`）为主路径，compositionstart 和 beforeinput 兜底，都同步执行。输入法首键的 keydown 不能 `preventDefault`。
2. **焦点不变量。** 进入编辑器管理模式之后，焦点始终在范围起点所在的块，原生光标折叠在起点：拖选在 mouseup 时放好，键盘扩选每一步之后放好。这样删除时不需要移动焦点。真实实现里如果发现需要移动，记日志或埋点。
3. **在 keydown 返回之前改好起点块。** 删除要在 keydown 处理函数里同步写进模型（P3 之后是 CRDT 事务）；起点块的 DOM 也要在处理函数返回之前改好，同时把这个块 `RichText` 的 `lastRuns` 设成删除后的内容，React 随后传入新的 `value` 时才不会再重画一次。可以像 `RichApi.apply`（`ui/RichText.tsx:170`）那样直接渲染，但不能再触发一次 `onChange`；也可以用 `flushSync` 让 React 同步提交。不能留给之后的渲染：组合开始之后再重画起点块，组合就会被重新开始（见上文的观察）。中间块和终点块交给 React 正常卸载即可：测试表明，组合期间增删其他块的 DOM 不影响组合。
4. **`RichText` 组合期间推迟外部更新。** `ui/RichText.tsx:180` 的 `useLayoutEffect` 现在只比较 `lastRuns`，组合期间收到新的 `value` 也会重画。需要加上组合状态的判断，组合结束后再补画。这正是「推迟远程修改」在真实代码里的落点，P4 要做。
5. **组合结束后再读 DOM。** 不要在 compositionend 里同步读取：WebKit 可能还没写入提交的文字。等下一次 input、keydown、compositionstart、mousedown、远程修改或下一个任务，谁先到就在那时读，用 compositionstart 时记下的头尾算出组合出的文字，插到稳定位置当前对应的偏移上。现在 `RichText` 在 compositionend 里立即 `sync()`（`ui/RichText.tsx:453`），在 Safari 上可能先写入一次拼音、再改回汉字，协作时会把这个中间状态广播出去。
6. **稳定位置的边界规则。** 远程插入恰好落在组合起点时，原型让组合文字排在前面。用 CRDT 光标实现时要选对应的方向（side / assoc），并写进冲突语义。
7. **正在组合的块被远程删除。** DOM 钉住到组合结束。设计接受丢失这次输入；也可以考虑在原位置用组合出的文字新建一个块，避免丢字，P4 决定。
8. **撤销分组。** 删除和紧接着的组合提交放在同一个撤销步骤里，撤销一次就能恢复原选区，Esc 取消组合之后尤其需要。
9. **不产生文字的按键不动选区。** 修饰键、F 键、`Unidentified` 不删除也不折叠选区。被报成 `keyCode` 229 的修饰键、Caps Lock、Esc、Tab、方向键和翻页键、F 键以及带 Cmd/Ctrl 的组合键，也不走输入法删除（原型里的 `isImeKey`）。真正的组合如果从这些键开始，还有 compositionstart 兜底。
10. **退路按环境开启。** 手工矩阵里某个浏览器 × 输入法组合失败（丢首字母、组合被打断、候选窗错位），就只对这个组合启用设计里的退路：第一个按键时只删除选中的内容，然后让起点块失焦再聚焦，取消这次组合，由用户重新输入。其他组合不受影响。

### 建议对设计文档的修改

下面几条是原型的做法与设计不同、且建议设计采纳的地方；原型简化或没做的部分见「与设计的出入」。

- 「输入链路」的本地输入法组合：把「compositionend 时把组合出的文字插到这个稳定位置」改为「compositionend 之后、浏览器写完提交的文字时（最晚到下一个任务）」。
- 「键盘焦点与输入接管」的表格：补上 compositionstart 兜底和 beforeinput 兜底两行；输入法首键那一行注明排除被报成 229 的不产生文字的按键。
- 「由浏览器管还是由编辑器管」：在块首、块尾按 Shift + ←/→ 也越过块边界。
- 「冲突语义」：写明远程插入与组合起点重合时的先后顺序。

## 风险

| 风险 | 影响 | 应对 |
| --- | --- | --- |
| 真实输入法在 keydown 阶段改动 DOM 后状态错乱，尤其是 Windows 的 TSF 和 Safari | 丢首字母、组合中断、候选窗错位 | 手工矩阵 M2–M6、M14；失败的组合启用退路 |
| 候选窗沿用删除前的布局 | 候选窗出现在旧位置 | 手工观察；必要时在删除后强制同步布局，例如读一次 `getBoundingClientRect` |
| React 在组合中途重画起点块 | 组合被重新开始，文字可能错位 | 建议 3、4 |
| 删除时焦点不在起点块（某条路径漏放了光标） | 输入法按键期间移动焦点，组合很可能被打断 | 焦点不变量（建议 2）；原型在这种情况下记 `warn` |
| 输入法把不产生文字的按键（Shift、Ctrl + 空格等）也报成 `keyCode` 229 | 按 Shift 切换中英文、按 Shift + 方向键时误删选区 | 原型已按 `code` 和修饰键排除（建议 9），手工矩阵 M4、M9 验证 |
| 取消组合（Esc）时选中的内容已经删除 | 用户以为取消了，内容却没了 | 设计行为；撤销一次恢复（建议 8），P4 验证 |
| WebKit 的 compositionend 早于提交文字写入 | 拼音先进模型再被改掉，协作方看到中间状态 | 建议 5 |
| 正在组合的块被远程删除 | 这次输入丢失 | 钉住到组合结束；考虑重建为新块 |
| 旧浏览器不支持 Highlight API | 选区看不见 | 已有覆盖层退路，原型可以切换验证 |
| 读屏软件读不到编辑器管理的选区 | 无障碍缺陷 | P4 补 aria-live 播报或隐藏的描述文本 |
| 原型只有纯文本 | marks、行内 Markdown 快捷输入、待定格式与组合的交互没有覆盖 | P4 在真实的 `RichText` 上按矩阵复测 |

## 总结

- **结论**：Chromium 内核层面，「keydown 时同步删除、焦点留在起点块、让浏览器继续组合」可行，compositionstart 兜底也可行；组合期间推迟正在组合的块的 DOM 更新是必要的。
- **还没有回答的问题**：真实输入法和 Safari、Firefox 的表现，要用本文的手工矩阵回答，其中 M2、M11、M14 最关键。
- **落地要点**：焦点不变量、在 keydown 返回之前改好起点块、组合期间不重画、组合结束后再读 DOM、过滤被报成 229 的不产生文字的按键、删除与提交合为一个撤销步骤。
