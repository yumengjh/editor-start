# 模块化编辑器：设计与改动记录

记录 `0.1.0` 的真实实现与边界，不是下一版路线图。怎么安装、完整参数和操作示例见[配置与使用手册](../modular-editor-configuration.md)。

## 目标与决定

原来的 `createEditor()` 虽然能在任意页面调用，但内部挂载完整 React 编辑器。用它做评论框，会把面向长文档的能力和 UI 一起带入。改造不是在同一组件里加显示开关，而是**新建轻量 DOM 运行时、保留原有完整运行时**。原生、React 和 Vue 的轻量入口共用 DOM 逻辑；已有完整编辑器用户不必迁移。

## 怎么拆的

```text
原生 DOM 入口     React 适配器     Vue 适配器
      └───────────┬────────────┘
                DOM 编辑底座
      ┌───────────┼────────────┐
  编辑命令扩展    UI 扩展      CSS 资源
  各自注册/懒载    可不使用      可不导入

原完整编辑器 ── 独立入口或 load-full ── 需要时再加载
```

| 层 | 实现位置 | 引用与加载边界 |
| --- | --- | --- |
| DOM 运行时 | `packages/folio/src/modular.ts`、`modular/html.ts` | 创建编辑区，管理输入、选区、命令注册与销毁，按白名单规范化 HTML。不静态依赖框架、UI、默认 CSS 或完整编辑器 |
| 宿主适配 | `modular-react.tsx`、`vue.ts` | 分别用宿主框架挂载/清理 DOM 编辑器，桥接受控 HTML 与事件。React/Vue 的依赖留在各自入口 |
| 命令扩展 | `features/{formatting,lists,links,markdown,snapshots}.ts` | 对外是独立导入路径。先注册允许的命令；插件实现由 `modular/lazy-command.ts` 或对应扩展的 `import()` 在调用时加载 |
| UI 扩展 | `features/{toolbar,counter}.ts`、`modular/plugins/` | 工具栏和计数器各自可不安装；选了才在 setup 阶段加载。工具栏不负责启用功能，点击后调用 `run()` |
| 样式 | `modular.css`、`toolbar.css`、`counter.css` | 作为独立静态文件输出，不从 JS 自动导入。应用可导入默认文件、覆盖变量，或不导入并自写 CSS |
| 完整版 | 原有 legacy 入口及 `load-full.ts` | 原完整版路径与行为保留；轻量入口不会加载虚拟滚动、双栏引擎或持久化版本库 |

### 生命周期与按需加载的实际含义

1. 宿主先做自己的功能开关，再 `import()` 需要的子入口，把结果放进 `extensions`。一个**静态**导入了所有扩展的消费端，只切换按钮或数组，不能保证没加载的模块没有进首屏。演示用动态导入验证，而不是靠 CSS 隐藏。
2. DOM 运行时逐个调用 `setup(editor)`，拒绝重复扩展 ID 或命令名，`ready` 完成后才能把命令交给用户操作。更换扩展需要重新挂载。
3. 功能扩展注册命令但不提前执行动态 import。首次调用时记住加载 Promise，失败会清掉缓存以允许重试。加粗和斜体同属格式实现块，并非一按钮一网络 chunk。
4. UI 的 SVG 和交互逻辑随工具栏实现加载；纯文本没有这块。自绘工具栏用宿主代码调用 `run()`，默认组件的图标和 CSS 都不会被带进来。
5. 销毁时反向清理扩展，移除事件和 DOM。React/Vue 负责把宿主卸载映射到 `destroy()`；受控更新不应重新触发输入回调。

## 发布物和演示做了什么

- `packages/folio/package.json` 的 `exports` 是公共边界，保留完整入口，新增模块 DOM、适配器、命令、UI、CSS 和懒载完整入口。
- `packages/folio/vite.config.ts` 构建多入口 ESM，React、React DOM、Vue 作为外部依赖；CSS 独立产出。兼容构建的 IIFE、UMD 和 CommonJS 版本只有 DOM 核心，不把所有扩展装进单脚本。另有原完整版 `folio.standalone.js`。
- `yumengjh/yueditor-demo` 使用公开 npm `@yumg/yueditor@0.1.0`。三个页面手写 HTML 与内联模块脚本，Vite 只产出浏览器可加载的框架运行时，构建脚本原样复制页面。原生展示默认 UI，React 展示自绘 SVG，Vue 展示公开命令驱动的文字控件。所有页面可试纯文本、评论、公告和反馈。
- [模块化实现 PR #9](https://github.com/yumengjh/editor-start/pull/9)、[演示源码仓库](https://github.com/yumengjh/yueditor-demo)、[npm 包](https://www.npmjs.com/package/@yumg/yueditor)。

## 怎么确认边界没退化

```sh
pnpm --dir packages/folio build
node scripts/check-npm-artifacts.mjs
# 首次运行需安装 Playwright 浏览器；以下检查真实产物和各框架挂载
pnpm exec playwright test e2e/modular.spec.ts e2e/modular-adapters.spec.ts
```

最关键的验收是**看实际请求**：空底座无框架和工具栏，评论无需列表和 Markdown，选公告才装相应扩展，导出动作再触发 Markdown 实现。演示站还验证了源码入口等于实际运行的 HTML、三种宿主的场景/格式预览，以及 React 自绘图标不在 Vue、原生或纯文本的请求里。

GitHub Actions 发包前验证 tag 和版本、检查/测试构建产物；发包后另起一个不带发布密钥的任务，从公开 registry 安装并核对主要产物，避免只凭上传成功就判定可用。

## 已知范围

- 这是可按需配置的轻量编辑器，不是把原完整 UI 每块都拆成独立插件。完整版本的持久化版本库、双栏和虚拟滚动仍需完整入口。
- 这里的快照只在编辑器实例内存里，不等于持久化版本管理；目前按需对比文本。
- 默认工具栏能选内置图标或文字，但没有传任意自定义图标的参数；要完全掌控 UI 请用宿主工具栏。可监听内容变化，但没有独立的格式选区状态订阅 API。
- 格式操作依赖浏览器原生命令。宿主服务端仍需对提交数据做校验，不应把前端白名单当成权限或服务端安全校验。
