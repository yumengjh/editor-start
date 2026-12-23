# 移动端键盘工具栏与原生 app 接入

- 状态：网页画的工具栏已实现（2026-12-23，`packages/folio/src/ui/keyboard/`）。公开的状态与命令接口、`@yumg/yueditor/host` 和原生工具栏仍是设计，未实现。
- 先做网页版的原因：Capacitor 这类框架在 WebView 里运行同一个页面，网页版可以直接用。

目标：手机上编辑时，键盘上方有一排跟着光标变化的工具栏。手机浏览器里直接可用；放进原生 app 时，可以用网页画的，也可以由 app 自己画。

## 结论

1. 先把工具栏的**状态**和**命令**从界面里抽出来，成为公开接口。桌面工具栏、网页键盘工具栏和原生工具栏共用这一层。
2. 默认由**网页画**工具栏。浏览器、安卓和 iOS 的 WebView 都能用，接入方不用写界面。
3. 对手感要求高的 app 可以**原生画**，编辑器只负责报告状态和执行命令。iOS 上推荐这种方式，工具栏能和键盘一起滑动。
4. 手机输入本身（回车、退格、组合输入）是前提，先做。

## 为什么要先抽出一层

> 目前抽到了内部的 `ui/useFormat.ts`，顶部工具栏和键盘工具栏共用。下面的公开接口还没有做，需要原生工具栏时再加。

现在的状态（是否加粗、当前块类型）和大部分命令写在 `ui/FormatToolbar.tsx` 内部，依赖 `document.activeElement`。公开接口只有 `toggleMark`、`setBlockType`、`insertBlock`、`undo`、`redo` 等，没有读取当前格式的方法，也没有链接、颜色、缩进、清除格式。原生工具栏因此做不出来。

```ts
/** 能直接转成 JSON，可以跨 WebView 传。 */
interface ToolbarState {
	context: "none" | "text" | "selection" | "list" | "table" | "code" | "image";
	block: { id: string; type: string; props: BlockProps } | null;
	marks: Record<"bold" | "italic" | "underline" | "strike" | "code", boolean>;
	style: { color?: string; bg?: string; size?: number };
	link: string | null;
	canUndo: boolean;
	canRedo: boolean;
	canIndent: boolean;
	canOutdent: boolean;
}

editor.getToolbarState(): ToolbarState;
/** 状态真的变了才通知，每帧最多一次。 */
editor.onToolbarState(listener): () => void;
/** 执行命令，返回是否执行了。 */
editor.run("bold");
editor.run("color", { value: "#c4314b" });
editor.run("link", { href: "https://…" });
editor.run("image", { src: "https://…" });
```

命令名沿用现有工具栏项的名字（`bold`、`todo`、`indent`、`image`……），一个名字在三种工具栏里意思相同。`toggleMark` 等旧方法保留，内部改为调用 `run`。

## 工具栏长什么样

高 48 px，按钮点击区不小于 44 px 宽。左端固定“＋”，右端固定“收起键盘”，中间可以横向滑动，最后一个按钮露出半个，提示还能滑。

| 光标在哪里 | 不用滑动的按钮 | 往右滑 |
| --- | --- | --- |
| 正在打字 | 标题、待办、无序列表、文字样式、撤销、重做 | 选择块、图片、有序列表、粗体、引用、缩进、附件、移动、复制块、删除、格式刷、表情 |
| 选中了文字 | 粗体、背景颜色、文字样式、复制、剪切、选择块 | 下划线、链接、删除线、标题、行内代码、斜体、清除格式、格式刷、撤销、重做 |
| 列表里 | 减少缩进、增加缩进、待办 / 勾选、文字样式、撤销、重做 | 选择块、列表类型、粗体、标题、移动、图片、复制块、删除、格式刷、表情 |
| 表格里 | 下方插入行、右侧插入列、粗体、文字样式、撤销、重做 | 选择块、上方插入行、左侧插入列、删除行列、移动、删除表格、表情 |
| 代码块里 | 减少缩进、增加缩进、撤销、重做、选择块、上移 | 下移、复制块、删除 |
| 选中整块（一块或多块） | 上移、下移、转换为、复制块、删除、撤销 | 重做、复制、剪切、复制为 Markdown |
| 源码模式 | 标题、待办、无序列表、文字样式、撤销、重做 | 粗体、链接、图片、有序列表、缩进、行内代码、引用、表情 |

排序的依据：

- 文字样式、撤销、重做在打字、列表、表格里始终是第 4、5、6 个，形成固定的手感。
- “复制”“剪切”在选中文字的前六个里：跨块选区没有系统的复制菜单，这是唯一入口。“选择块”也在前六个：手机上没有手柄，从文字选区扩展到整块只能靠它；下划线因此后移，文字样式面板里也有。
- 删除类按钮放在滑动之后，避免误触（选中整块时例外，删除是主要操作之一）；中文里少用的斜体靠后；手机键盘自带表情，表情放最后。
- 标题只占一个按钮，每点一次换一级；要直接选级别，在文字样式面板里点。
- 桌面工具栏有的功能手机上都要有入口，`e2e/mobile.spec.ts` 会检查。
- 选中图片时，图片专用的浮动工具栏（对齐、替代文字、更换、看大图、下载）保留，键盘工具栏只管移动和删除。

- “＋”、文字样式、表情打开**面板**。面板占用键盘的位置，高度和刚才的键盘相同，正文不跳动；右端按钮变成“回到键盘”。
- 工具栏出现时，选中文字的浮动工具栏不再显示：手机系统自己的复制菜单也在那个位置，会叠在一起。
- 按钮不抢焦点，点完光标和选区还在。

```ts
createEditor("#editor", {
	// "auto"（默认）：触屏设备上显示；true：总是显示；false：不显示
	keyboardToolbar: "auto",
	// 或按场景改按钮，没写的场景用默认值，可以加自定义按钮
	keyboardToolbar: { selection: ["bold", "highlight", "link", myItem] },
});
```

## 方式一：网页画（默认）

用 `visualViewport` 的高度和偏移，把工具栏贴在可见区域底部。光标滚动时把工具栏高度算进去，正在输入的行不会被挡住。

| 环境 | 情况 | 处理 |
| --- | --- | --- |
| 安卓 WebView | M139 起，键盘弹出会缩小可视视口 | 直接用 `visualViewport`；更旧的版本由 app 传键盘高度 |
| iOS Safari | iOS 26 有收起键盘后 `visualViewport.offsetTop` 不归零的报告，是否全部修复没有查到官方说法 | 失去焦点后工具栏直接隐藏，不依赖归零；真机确认 |
| iOS Safari | 键盘上方有系统自带的一条（上一个 / 下一个 / 完成），网页去不掉 | 工具栏显示在它上面；只有 app 里能换掉 |

实现方式：

- **键盘高度**：没有键盘时见过的最大可视高度，减去当前可视高度；差值超过 120px 才算键盘，避免把浏览器地址栏的伸缩当成键盘。
- **让出空间**：编辑器底部留出工具栏和键盘的高度，正文在它们上方滚动；`/` 菜单也只在这块区域里展开。
- **面板切换**：给输入元素设 `inputmode="none"`，在点击事件里失焦再聚焦，并恢复光标。回到键盘时去掉它再聚焦一次。
- **格式刷**：触屏上没有“选完了”的事件，所以选中目标后要再点一次。

app 主动传键盘高度（`editor.setKeyboard({ height })`）的接口还没有做，等遇到不缩小可视视口的 WebView 再加。

## 跨块选择

每个块是独立的可编辑区域，系统的选择手柄到块的边缘就停住，所以跨块部分由编辑器接手（`ui/TouchSelection.tsx`、`ui/selection/controller.ts`）。

两种选择都保留，因为用途不同：**精确选字**是对一段文字改格式、复制或替换；**整块选中**是对几个完整的块做同一件事（移动、转换、复制块、删除）。手机上没有拖动手柄，后者尤其需要。

| 环节 | 做法 |
| --- | --- |
| 认出在拖系统手柄 | 触摸起点离选区一端不超过 36px，或按住期间选区变成了非空。滚动页面不会误触发 |
| 接手 | 手指离开起始块超过 6px 后，从另一端精确选到手指所指的字；手指在手柄上，不在字上，要减去两者的高度差 |
| 退回 | 手指回到起始块，恢复系统选区；触摸被系统取消（滚动、第二根手指）时撤销 |
| 松手 | 拦住随后的点击，否则选区会被清掉；焦点移到选区起点的块，键盘不收起 |
| 调整 | 两端各有一个圆点，点击区 44px。文字选区的圆点挂在行的上下方，整块的在左上、右下角。拖动时圆点不挡住下面的字，靠近上下边缘自动滚动 |
| 整块 | “选择块”按钮选中光标所在的块，或文字选区占到的所有块，再拖圆点 |
| 转换 | “转换为”按钮打开面板，一次转换所有选中的块；不能转换的保持原样，块和面板都保留，可以再换 |

试出来的 iOS 行为：

- 拖系统手柄时，网页能收到 `touchmove` 和可取消的 `touchend`。安卓的手柄据了解不发触摸事件，未实测，那里用“选择块”进入。
- 触摸结束时如果有一个折叠的光标，iOS 会在选区上弹出“粘贴 / 选择 / 全选”菜单，挡住文字。松手后先清掉原生光标，350ms 后再放回，菜单就不出现，键盘也不收起。
- 复制、剪切按钮用 `document.execCommand`，由编辑器自己的剪贴板处理写入内容，不需要 https。
- “智能标点”默认开启，`--` 会变成 `—`，所以分割线同时识别 `---`、`—-` 和 `–-`。

已在 iOS 26.5 模拟器的 Safari 里试过拖选、圆点调整、复制、剪切和打字替换；安卓真机还没试。

## 防止误缩放

点按钮、点输入框时页面被放大，来源不止一个，分别处理。由 `touchZoom` 配置，默认 `"pinch"`：

| 来源 | 处理 |
| --- | --- |
| 连点按钮被当成双击 | 编辑器和浮层里每个元素设 `touch-action: manipulation`（这个属性不继承）；触屏上再拦住 `dblclick` |
| iOS 聚焦字号小于 16px 的输入框 | 触屏上编辑区和输入框的字号不小于 16px |
| 双指缩放 | 默认保留，方便看小字；`touchZoom: false` 时禁止 |

没有改页面的 `viewport`，那是宿主的，而且禁止缩放会影响视力不好的人。

## 方式二：app 原生画（未实现）

`keyboardToolbar: false`，再接一条消息通道。编辑器包提供很小的 `@yumg/yueditor/host`，不绑定具体框架：

```ts
import { connectHost } from "@yumg/yueditor/host";

const host = connectHost(editor, {
	send: (json) => window.webkit.messageHandlers.folio.postMessage(json),
});
window.folioReceive = host.receive; // app 调用它发命令
```

`send` 换成对应通道，就能用于安卓 WebView、React Native、Flutter 或 Capacitor。

| 方向 | 消息 | 内容 |
| --- | --- | --- |
| 网页 → app | `ready` | 协议版本、支持的命令 |
| 网页 → app | `state` | `ToolbarState` |
| 网页 → app | `change` | 文档改了；正文由 app 用 `getMarkdown` 取，不每次传全文 |
| 网页 → app | `pickImage` / `pickFile` / `openLink` | 请 app 打开相册、文件或链接 |
| app → 网页 | `run` | 命令名和参数 |
| app → 网页 | `keyboard` | 键盘高度 |
| app → 网页 | `getMarkdown` / `setMarkdown` / `setTheme` / `setLocale` | 带 `id`，结果按 `id` 返回 |

所有消息是 `{ v: 1, type, id?, data }`，不认识的类型忽略，新旧版本可以混用。

- **iOS**：继承 `WKWebView` 并重写 `inputAccessoryView`，返回自己的工具栏。WebKit 从 2019 年起支持这样替换，系统自带的那一条也随之换掉。面板重写 `inputView`。
- **安卓**：工具栏放在 WebView 下面，按输入法的 inset 移动。按钮不可获得焦点，否则键盘会收起。app 自己处理了 inset 时，不要让 WebView 再缩一次。
- **图片**：app 用原生相册选图并上传，再发 `run image` 带地址；不要把大图转成文字跨通道传。

### 安全

通道等于给网页一部分 app 能力，也等于给 app 改文档的能力：

- 只加载打包在 app 里的页面或自己的域名；安卓的消息监听限定来源，不对任意页面开放。
- 文档里的链接交给系统浏览器打开，不在编辑器的 WebView 里跳转。
- app 不执行网页传来的代码，只认上表里的消息；`run` 只接受已知命令名。

## 分几步做

| 步骤 | 内容 | 完成标准 | 状态 |
| --- | --- | --- | --- |
| 0 | 真机输入采集页，修回车、退格、组合输入 | iPhone 自带键盘、安卓加一个常用中文输入法能正常打字、换行、删除、合并块 | 输入已修，各输入法待真机确认 |
| 1 | 抽出状态和命令，公开接口 | 桌面工具栏改用同一层，现有测试全部通过 | 内部已共用，公开接口未做 |
| 2 | 网页键盘工具栏和面板 | 六种场景可用，切换面板时正文不跳 | 已完成 |
| 3 | `@yumg/yueditor/host` 和 iOS、安卓最小示例 | 原生工具栏能显示状态、执行命令、传图片 | 未做 |

步骤 1 不依赖手机，可以和步骤 0 同时做。

不在这次范围：手机上的拖动排序、React Native / Flutter 成品组件、微信内置浏览器。

## 需要真机确认

1. `inputmode="none"` 切换时，光标和选区是否保留，键盘是否真的不出现。
2. 回车拆块后焦点移到新块，键盘是否会闪一下。
3. iOS 上重写 `inputAccessoryView` 对 `contenteditable` 是否稳定。
4. iOS 26 收起键盘后工具栏的位置。
5. 滑动工具栏时，光标和选区是否丢失。

## 参考

- [WebKit r246229：允许替换 WKWebView 的 inputView 和 inputAccessoryView](https://trac.webkit.org/r246229)
- [Android：WebView 的 window insets](https://developer.android.com/develop/ui/views/layout/webapps/understand-window-insets)
- [Chromium：Android WebView & Insets](https://chromium.googlesource.com/chromium/src.git/+/HEAD/android_webview/docs/insets.md)
- [WebKit 297779：键盘收起后可视视口偏移](https://bugs.webkit.org/show_bug.cgi?id=297779)
