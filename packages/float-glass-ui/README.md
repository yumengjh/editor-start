# @yumg/float-glass-ui

Float Glass 的 React 组件库。包含输入控件、列表、工具栏、菜单、弹层和全局提示。保留 `@yumg/float-glass/react` 的入口，提供统一样式和可选的应用容器。组件与示例均在此目录内，接入时无需加载编辑器皮肤。

## 在应用里使用

项目使用 React 18.2 或更高版本及匹配的 React DOM。组件包采用 ESM，TypeScript 项目建议使用 5.4 以上版本和 `moduleResolution: "bundler"`。安装本地发布包时把两个 tgz 放在应用根目录，保证只使用一份基础包。

```sh
npm install ./yumg-float-glass-0.1.0.tgz ./yumg-float-glass-ui-0.1.0.tgz
```

在应用入口导入一次样式。GlassProvider 创建带主题的 div，管理本地弹层，默认同时挂载全局提示。例子中提交的内容来自浏览器 FormData。

```tsx
"use client";

import {
  Button, Checkbox, GlassProvider, TextField, toast,
} from "@yumg/float-glass-ui";
import "@yumg/float-glass-ui/style.css";

export default function App() {
  return (
    <GlassProvider theme="auto" labels={{ back: "返回", close: "关闭", cancel: "取消" }}>
      <form
        className="ui-glass"
        style={{ display: "grid", gap: 12, padding: 20, maxWidth: 360 }}
        onSubmit={event => {
          event.preventDefault();
          const values = new FormData(event.currentTarget);
          const title = String(values.get("title") ?? "");
          toast(values.has("pinned") ? "已置顶 " + title : "已保存 " + title);
        }}
      >
        <TextField name="title" label="照片标题" required maxLength={24} />
        <Checkbox name="pinned" label="置顶照片" />
        <Button type="submit" variant="primary">保存</Button>
      </form>
    </GlassProvider>
  );
}
```

### 主题与弹层

- `theme` 可选 `auto`、`light`、`dark`，默认跟随系统。传 `glass={false}` 使用不透明背景。系统的减弱动态效果及强制颜色设置也会生效。
- `style={{ "--ui-accent": "#6750a4", "--ui-tint": "rgb(103 80 164 / 16%)" }}` 同时替换品牌色和浅色选中背景。按需配合 `--ui-on-accent` 保持对比度。可通过 `className`、`dir` 设置布局和文字方向。
- 全局 `toast()` 由基础包共享，一个页面保留一个 ToastHost。需要额外的局部 GlassProvider 时给它传 `toastHost={false}`。仅在浏览器事件或副作用里调用 toast。
- 自定义路由可传 `overlays`，也可以继续用原来的 `UiProvider` 加 `OverlayHost` 和 `ToastHost`。在自定义容器上设置 `data-skin="float-glass"`，并让它包住弹层宿主。保留表单编辑状态时，应在组件内部管理草稿或用默认值，传给 `show()` 的节点使用打开当时的 props。

### 表单约定

| 组件 | 值和事件 | 提交规则 |
| --- | --- | --- |
| TextField、TextArea、Select | 原生 value / defaultValue 和 onChange 事件 | 用 name 获取字符串。Select 支持 multiple 和原生 option |
| Checkbox | 原生 checked / defaultChecked 和 onChange 事件 | 未选中时不提交，选中时提交 value，默认为 on |
| Switch | checked 和 onChange(boolean) | 与 Checkbox 相同 |
| SearchField | value 和 onChange(string) | 原文提交，支持 readOnly |
| FilterChips | 字符串数组和 onChange(string[]) | 用 getAll(name) 读取选中的可用项，按 options 顺序排列 |
| Segments | value 和 onChange(value) | 提交匹配选项的值 |
| Slider、Stepper | value 和 onChange(number) | 提交数值字符串，formatValue 只改变展示 |
| Button | 默认 type 为 button，variant 可选 primary、secondary、danger | 显式传 type="submit" 提交。loading 会禁用按钮，可用 loadingLabel 替换文字 |

设置 name 后才会进入 FormData，禁用的控件会被忽略。原生输入、SearchField、Switch 和 Slider 可通过 ref 获得底层控件。四个原生字段组件会自动关联 label、hint 和 error。error 用于反馈，业务校验请使用原生约束或在提交回调中处理。FormDialog 支持异步 onSubmit，可传 pendingLabel。抛出错误可保留草稿并返回输入焦点。

### 下拉选择和点击反馈

Select 保留原生 select 和 option。在支持 `appearance: base-select` 和 `::picker(select)` 的浏览器中，单选弹层使用玻璃背景、选中标记和展开收起过渡。系统要求减少动态效果时取消过渡。多选、列表框、强制颜色模式或不支持自定义选择器的浏览器沿用系统列表。示例中的相册缩略图属于示例样式。

带图标的按钮点击时通过底色反馈。下拉箭头方向固定，标签栏用滑动背景和文字颜色标识当前项。Button 的 loading 状态会保留传入的 icon，建议配合 loadingLabel 提示进度。

### 键盘操作

- MenuButton 支持上下方向键从首项或末项打开。菜单按 Home 或 End 跳到两端，Esc 返回触发器。SettingsMenu 的左右键可进入和返回子页，跟随文字方向。
- TabBar 和 Segments 支持左右方向键、Home 和 End。给 TabItem 同时传 id 与 panelId，在对应内容元素上设置 role="tabpanel"、id 和 aria-labelledby。
- 普通表单保留原生 Tab 顺序，键盘聚焦按钮时有焦点提示。

## 在仓库内运行

在仓库根目录安装依赖，再安装新包的测试依赖。新包的脚本会先构建相邻的基础包。

```sh
pnpm install --frozen-lockfile
pnpm --dir packages/float-glass-ui install --frozen-lockfile
pnpm --dir packages/float-glass-ui dev
```

开发服务器默认使用 5173 端口。默认打开组件演示页。目录列出 33 个可视组件，支持按名称搜索、逐项切换及从当前项依次播放，每项展示 4.5 秒。点击示例或使用键盘操作时暂停播放。可直接访问 `/?demo=TabBar` 或 `/?demo=ToastHost`。手机端通过下拉菜单选择组件。点「代码」可查看和复制每个组件的最小示例。示例链接可携带代码视图，如 `/?demo=FormDialog&code=1`。切回预览可保留当前草稿。

点击「组件对照」或访问 `/?compare`，切换工具栏、操作菜单、设置菜单、确认弹窗和表单弹窗，两侧可以独立操作。表单以原版 Sheet 和表单控件的组合为参照。背景照片来自 Unsplash 的[湖泊](https://images.unsplash.com/photo-1501785888041-af3ef285b470)、[木屋](https://images.unsplash.com/photo-1470770841072-f978cf4d019e)和[星空](https://images.unsplash.com/photo-1519681393784-d120267933ba)。

点击「旅行手记」或访问 `/?gallery`，可以试用搜索、组合筛选、置顶和删除撤销。在「外观」中调节照片亮度、标题字号和地点显示。行尾的更多按钮会打开底部操作面板。示例数据保存在内存里，刷新后重置。新增背景照片来自 Unsplash 的[码头](https://images.unsplash.com/photo-1470770903676-69b98201ea1c)和[山谷](https://images.unsplash.com/photo-1464822759023-fed622ff2c3b)。

点击「笔记示例」或访问 `/?note`，可以体验重命名、撤销、重做、查看笔记信息、清除编辑历史，以及切换局部主题和玻璃效果。生产构建使用 `pnpm --dir packages/float-glass-ui build`，交互测试使用 `pnpm --dir packages/float-glass-ui test`，示例静态构建使用 `pnpm --dir packages/float-glass-ui build:example`。

### 检查与打包

在本包目录执行以下命令。开发工具沿用仓库已安装的 Node、pnpm、React、Playwright 和基础包源码。

```sh
pnpm verify
pnpm test:browser
```

`verify` 会构建两个包，检查源码、测试和示例类型，运行单测，构建演示页。最后用 npm 与 tar 在临时目录解包，逐个编译所有可复制的示例，检查 CSS、ESM 导出及 React 服务端渲染。已有构建时可仅执行 `pnpm check:package`。

浏览器检查使用最近一次构建的演示页和本机 Chromium，启动临时服务。可指定 `CHROMIUM_PATH`，或先在仓库根目录运行 `pnpm exec playwright install chromium`。直接执行 `npm pack` 会先构建本包。要得到两个安装包，请在本包和相邻的基础包目录分别执行 `npm pack`。

## 组件速查

| 组件 | 使用方式 |
| --- | --- |
| Toolbar、ToolbarGroup | Toolbar 用 label 标记整组工具；每个 ToolbarGroup 绘制一座岛。方向键在可用按钮间移动，Home 和 End 到达两端。 |
| MenuButton | 接收 icon、label、groups 和可选的 disabled。groups 使用基础包的 MenuItem[][]，会替换当前菜单的操作设置 opens。 |
| SettingsMenu | 在 useOverlays().show 中传入 anchor、label、backLabel 和 items。每项有同级唯一的 id 和 label；子页用 children，动作项用 onSelect，值和勾选态用 value 和 checked。 |
| FormDialog | 用 show(dialog, { modal: true }) 打开。提供 title、submitLabel、cancelLabel、errorLabel 和触发元素 returnFocusTo。子元素放带 name 的原生表单字段。onSubmit 接收 FormData，可返回 Promise；成功关闭，失败显示错误并保留输入。 |
| Sheet、Confirm | 分别用于说明和不可撤销操作，沿用基础包的参数及 modal 打开方式。 |
| ToastHost、toast | 在皮肤容器内放一个 ToastHost，通过 toast("已删除", { label: "撤销", run: undo }) 显示顶部提示。连续调用原位替换，返回值的 close() 只关闭对应提示。 |
| Segments | options 为值与标签的元组数组，value 和 onChange 控制当前项。选中背景随标签滑动并适配宽度。 |
| TabBar | 通过 items、value、onChange 关联标签和内容。每项的 value 唯一，可传入 panelId 对应内容区域。左右方向键、Home 和 End 跳过不可用项。 |
| SearchField | 传入 label、clearLabel、value 和 onChange。点击清空会恢复输入焦点。 |
| FilterChips | 多选项使用 options，已选值保存在 value 数组中。onChange 返回新的数组，筛选逻辑由业务决定。 |
| ListGroup、ListRow | 分组提供标题和可选提示。行支持图标、说明、值、current 和独立的 trailing 操作。onClick 会传回触发按钮，方便设置弹层锚点。 |
| EmptyState | 传入 title，可选 description、icon 和 action，例如清空筛选按钮。 |
| ActionSheet | 通过 show(sheet, { modal: true }) 打开，传入 title、actions、cancelLabel 和 returnFocusTo。每个操作有独立的 id、label、onSelect，可设置 danger、disabled 和 icon。 |
| Switch | checked 和 onChange 控制开关。行内已有文字时用 hideLabel 保留读屏名称。 |
| Slider、Stepper | 使用 value、min、max、step、onChange 控制数值，formatValue 可格式化单位。Stepper 还需要 decreaseLabel 与 increaseLabel。 |

数值、开关和筛选项均由调用方保存状态。搜索框和标签栏各自带玻璃材质，可以直接放在内容上。参考 [旅行手记的控件用法](examples/gallery.tsx)。

在源码仓库内还有[笔记示例](examples/main.tsx)与[基础控件文档](../float-glass/README.md)。


## 动效

TabBar 和 Segments 共用滑动指示器。用方向键或快速点击切换时，指示器从当前位置滑向目标。全局提示沿用基础包的消息和计时，材质跟随主题。菜单、表单、底部面板和按钮的动效使用同一组曲线。系统开启减少动态效果时，选择和关闭操作仍可直接完成。
