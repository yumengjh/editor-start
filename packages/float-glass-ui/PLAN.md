# Float Glass 组件库方案

基于 main 的 ab6b2d7。建议新增 `packages/float-glass-ui`，包名暂定 `@yumg/float-glass-ui`。本次交付规划；以下目录、API 和验收项属于实施阶段。

## 组件由谁维护

| 能力 | 现有依据 | 新包的职责 |
| --- | --- | --- |
| 玻璃材质、颜色、动效、图标 | [基础包](../float-glass/README.md)、[设计规范](../../docs/design/float-glass-ui.md) | 直接组合公开样式入口，沿用变量和图标 |
| 基础按钮、浮岛、分段控件、浮层 | [React 导出](../float-glass/src/react.tsx) | 从新入口具名转出常用组件、类型、定位工具及 Provider/Host |
| 顶部菜单栏和工具岛 | [Islands、IconButton、BottomBar](../float-glass/src/react/Screen.tsx) | 新增 Toolbar、ToolbarGroup 和 MenuButton；组间留空，每座岛只绘制一层玻璃 |
| 设置菜单和值选择 | [首页菜单](../../src/components/home/HomeMenu.tsx) | 提供带当前值的菜单行与子页返回；宿主传入翻译后的文案、当前值和回调 |
| 确认、阅读、表单弹窗 | [Confirm、Sheet、Popover](../float-glass/src/react/Overlay.tsx) | 直接提供前两种，新增 FormDialog 组合正文、操作区及提交状态 |
| 编辑器专属工具 | [Dropdown](../folio/src/ui/Dropdown.tsx)、[InlineToolbar](../folio/src/ui/InlineToolbar.tsx) | 命令、DOM 选区和实例级浮层由编辑器持有。未来适配时通过回调连接通用外壳 |

## 第一版怎么用

调用方从新包根入口导入 React 组件，显式导入新包的 `style.css`。在带 `data-skin="float-glass"` 和 `data-theme` 的容器内放一个 UiProvider、页面和 OverlayHost。一次展示一个浮层，子菜单沿用同一浮层控制器。若宿主已有 Provider/Host，组件直接使用宿主实例。

- Toolbar 接收可访问名称和 children，ToolbarGroup 承载相关按钮。普通操作使用 IconButton。MenuButton 接收 label、icon 和沿用基础包 MenuItem[][] 的 groups；点击时用实际按钮作为锚点，勾选、禁用和危险项复用 Menu。
- 设置菜单需要显示“主题 · 跟随系统”这类当前值，并在进入选择页后返回原页。仅为这种菜单提供值和子页接口；分享、导出和主题持久化均由调用方执行。
- 不可撤销操作用 Confirm，长说明用 Sheet。表单用 FormDialog，调用方提供 title、children、提交与取消文案及 onSubmit。异步提交期间防止重复操作，失败时保留输入并展示调用方提供的错误；关闭后焦点回到触发器。

## 样式与包结构

实施时在本目录下新增 package.json、vite.config.ts、tsconfig.build.json、src/index.ts、src/toolbar/、src/menu/、src/dialog/、src/style.css、examples/ 和 README.md。每种组件的公开类型、实现和交互测试就近组织。

样式入口依次加载上游 tokens.css、ui.css 和增量 CSS。材质使用 .ui-glass，分组填充使用 --ui-fill。新增样式限定在皮肤容器内，使用新类名前缀。基础 ui.css 有全局 .ui-* 选择器，示例要验证共存。根节点、菜单与模态层共享主题作用域。遵从系统深浅色、降低透明度和减弱动态偏好。

构建沿用 Vite ESM 和 tsc 声明输出。显式导出根模块和 ./style.css。React、@yumg/float-glass 使用 peerDependencies，JS 构建将两者及子路径设为 external。开发预览和类型检查在新包内解析已构建的基础包。根锁文件和构建脚本已有自己的包清单，初版用显式包级命令验证。

## 交付顺序和验收

1. **包入口与示例。** 先构建基础包，再运行 pnpm --dir packages/float-glass-ui build。分别打包两个本地 tgz，在临时 React 项目检查类型、公开导出和 CSS 加载；示例能通过新入口打开已有 Menu、Confirm 和 Sheet。
2. **菜单栏。** 在包内示例完成“撤销 / 重做 + 更多”两座岛以及“更多 → 主题 → 返回”。检查禁用项、勾选态、方向键、Escape、关闭后的焦点、窄屏触控和视口边缘定位。
3. **表单弹窗。** 用重命名示例覆盖打开、填写、校验失败、异步提交、取消和焦点恢复。检查模态打开后 Tab 的范围、手机软键盘下按钮可达、深浅主题、关闭玻璃、减少动态，以及主要操作的 44px 触控目标。
4. **首版完成条件。** 包内示例能跑通上述三种场景，干净消费项目只依赖公开入口，变更范围限于新目录。业务页面迁移、根 CI 和发布流程在决定正式采用后独立排期。
