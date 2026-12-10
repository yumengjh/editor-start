# Yueditor 文档服务核心（Server Core）设计

- 日期：2026-12-10
- 状态：一期完成并合并（2026-12-10）。S1 服务核心与 SQL 存储、S2 客户端、S3 服务端版本都已实现，单测、端到端测试和 `yueditor-examples` 同步演示页的浏览器测试通过；真实 PostgreSQL 与 Safari 未验证。方向：块级增量同步加冲突检测，暂不做多人实时协作，但不能把这条路堵死
- 一期没做：实时变化通知（`features.events`，目前靠拉取，最慢 30 秒）、手动版本的幂等键、服务端按块范围恢复
- 相关：[同步协议草案（CRDT 方向）](2026-12-08-sync-protocol.md)、[超大文档与协作设计](2026-12-08-large-doc-collab-design.md)

## 定位

Yueditor 是嵌进别人系统里的编辑器组件，后端也按同样的思路做：不提供一套绑定框架的后端应用，而是提供一个**可嵌入宿主后端的文档服务核心**。宿主有自己的框架、数据库、账号和文档管理，核心只负责"一篇文档的内容"：

- 增量同步：客户端只提交改过的块，只拉取别人改过的块。
- 冲突检测：同一块在两边都被改过时报告冲突，其余自动合并。
- 版本：服务端自动版本、手动版本、按块去重的快照存储、保留策略。
- 恢复：整篇或按块恢复到某个版本，恢复本身也是一次普通提交。
- 策略配置：大小上限、版本保留、自动版本频率，按文档可覆盖；客户端握手时读到这些配置。

Hono 只是参考适配器和演示载体。核心对外是纯函数式的服务 API，再加一个基于 Web 标准 `Request → Response` 的处理器，任何能处理 `Request` 的环境都能直接挂载（Hono、Next.js 路由、Cloudflare Workers、Bun、Deno），Express、Fastify、Koa 用很薄的一层转换。

## 不做什么

- **文档管理**：文档列表、标题、归属、分享、回收站都是宿主的业务。核心不认识用户，也不生成 `docId`。
- **多人实时协作**：不做光标在场、毫秒级合并。一期的模型能覆盖"一个人多台设备、多个标签页、离线后回来"，以及"几个人轮流编辑、偶尔撞车"。以后要做时走 CRDT，见文末"以后接 CRDT"。
- **附件存储**：图片仍由宿主的 `uploadImage` 上传，核心只存块里的地址。
- **全文检索、权限模型、评论**：通过提交钩子把变化交给宿主，由宿主建索引、发通知。

## 总体结构

```
宿主后端（任意框架）
  └─ 适配器：Hono / fetch 处理器 / 宿主自己调用服务 API
       └─ 服务 API：sync.push / sync.pull / versions.* / restore / info
            ├─ 文档模型：blocks/v1（一期）；以后可加 crdt 模型
            ├─ 版本服务：复用编辑器的内容寻址清单与保留策略
            ├─ 策略：limits、版本保留、自动版本
            └─ 钩子：authorize、identify、onCommit
                 └─ 存储接口：DocStore（同步数据）+ KVStore（版本）
                      └─ 实现：内存、SQL（SQLite / PostgreSQL / D1，宿主传入执行器）

浏览器
  └─ 编辑器 sync 选项：createHttpSync({ url, docId })
       ├─ 本地缓存与离线：基准快照 + 当前文档（IndexedDB）
       ├─ 推送与拉取循环、状态（已同步 / 同步中 / 离线 / 有冲突）
       ├─ 冲突处理界面（复用版本对比的块级视图）
       └─ 远程版本存储：同一个 VersionStore 接口走 HTTP
```

核心只用 Web 标准 API（`fetch` 类型、`crypto.subtle`、`TextEncoder`），不依赖 Node 专有模块，Node 20+、Bun、Deno、Workers 都能运行。块的规范化和哈希直接复用编辑器的 `versions/canonical.ts`，保证前后端算出的哈希一致。为此编辑器包增加一个不含 React 的子路径 `@yumg/yueditor/versions`，导出规范化、清单、版本存储和保留策略；服务端包以它为依赖。

## 文档模型 blocks/v1

编辑器的文档是一个有序、扁平的 `Block[]`，块 id 稳定，列表缩进是 `indent` 属性而不是树。服务端按块存储：

| 字段 | 说明 |
| --- | --- |
| `id` | 块 id，来自编辑器 |
| `key` | 排序键，分数索引字符串（fractional index），按字典序就是文档顺序 |
| `block` | 块内容，即编辑器的 `Block`（JSON） |
| `hash` | 块规范化内容的 SHA-256，与版本清单里的块哈希相同 |
| `rev` | 最后一次修改它的提交序号 |
| `deleted` | 删除标记（墓碑），记录删除时的 `rev`，过了保留窗口才物理删除 |

文档头记录当前序号 `rev`、墓碑保留起点 `horizon` 和策略覆盖。

用排序键而不是整篇顺序数组有两个好处：移动和插入只改一个块的记录，"自某序号以来的变化"只要查 `rev > since` 的块；以后接 CRDT 时，可移动列表本身也是同一类结构。排序键由服务端生成，客户端只说"放在哪个块后面"。

## 增量同步

### 游标

客户端持有一个**不透明的游标** `cursor`，表示"我已经拿到服务端到哪儿了"。一期里它编码了 `rev`，但接口里一律按不透明字符串处理，客户端不得解析。以后换成 CRDT 版本向量时，接口不变。

### 推送

客户端把"相对基准改了什么"提交上去。基准是它上次同步成功时的文档：

```jsonc
POST {prefix}/docs/{docId}/push
{
  "v": 1,
  "model": "blocks/v1",
  "pushId": "c7f1…",           // 客户端生成，用于幂等
  "base": "<cursor>",
  "changes": [
    { "op": "put", "id": "b1", "block": { … }, "baseHash": "9a0c…" }, // 改内容
    { "op": "put", "id": "b9", "block": { … }, "baseHash": null, "after": "b1" }, // 新块
    { "op": "move", "id": "b4", "after": "b9" },                       // 只移动
    { "op": "delete", "id": "b7", "baseHash": "11fe…" }
  ]
}
```

- `baseHash` 是这个块在基准里的哈希，新块为 `null`。服务端用它判断"对方是不是也改过"。
- `after` 是它在客户端文档里的前一个块，`null` 表示放在开头。只有新块和移动的块需要。
- 一次推送是一个原子单位：要么整体接受，要么整体不接受。拆分段落这类操作同时改一个块、插入一个块，部分接受会产生重复或丢字。

服务端处理：

1. 校验权限、大小上限和块结构。
2. `pushId` 已处理过时，原样返回上次的结果（客户端超时重试是安全的）。
3. 基准就是当前序号：直接接受。
4. 基准落后：取基准之后服务端改过的块，按下表逐块判断。没有冲突时在当前状态上接受（等于自动变基），有任何冲突则整体不接受。
5. 接受时在一个存储事务里写入块、分配新序号、记录 `pushId`，以文档头序号做比较交换，并发推送失败的一方自动重试第 4 步。

| 本地 | 服务端（基准之后） | 结果 |
| --- | --- | --- |
| 改了内容 | 没动 | 接受 |
| 改了内容 | 改成了同样的内容 | 接受，不算冲突 |
| 改了内容 | 改成了别的内容 | 冲突 `edit-edit` |
| 改了内容 | 删除了 | 冲突 `edit-delete` |
| 删除 | 改了内容 | 冲突 `delete-edit` |
| 删除 | 也删除了 | 接受 |
| 新块 | — | 接受；`after` 指向的块已被删除时，放到客户端顺序里离它最近的、仍然存在的前一个块之后 |
| 移动 | 也移动了 | 接受，后到的位置生效 |
| 移动 | 改了内容 | 接受，位置和内容各自生效 |
| 移动 | 删除了 | 接受删除，移动作废（不算冲突，块本来就没了） |

一期的冲突粒度是整块，不做块内文字的三方合并。块内合并可以以后加在同一张表里，不改协议。

响应：

```jsonc
// 接受
{ "status": "ok", "cursor": "<new>", "changes": [ … ] }  // changes：基准之后客户端还没拿到的服务端变化
// 冲突，什么都没写入
{ "status": "conflict", "cursor": "<head>", "changes": [ … ],
  "conflicts": [ { "id": "b1", "kind": "edit-edit", "server": { … } } ] }
```

`changes` 的格式和拉取相同。每个冲突项带上服务端当前的块（`server`）：客户端拉取时会跳过自己还没推送的块（连基准一起保留，推送时才能发现冲突），这些块的服务端版本可能早于客户端游标，不在 `changes` 里。客户端拿到冲突响应后先把不冲突的服务端变化合进本地，再处理冲突，最后以新游标重新推送。

### 拉取

```jsonc
GET {prefix}/docs/{docId}/changes?since=<cursor>&limit=2000
{ "cursor": "<cursor>", "more": false,
  "changes": [ { "id": "b1", "key": "a0V", "block": { … }, "hash": "…" },
               { "id": "b7", "deleted": true } ] }
```

- 按排序键返回 `rev > since` 的块和墓碑，客户端用 `key` 把新块放到正确位置。
- `more: true` 时用返回的游标继续拉，超大文档的首次加载也走这条路（`since` 为空）。
- `since` 早于墓碑保留起点时返回 `{ "reset": true, … }`，内容是全量的块（同样分页），客户端整篇替换并重新比较本地未推送的改动。

### 变化通知

一期默认轮询：编辑器获得焦点、页面重新可见时立即拉取，此外每 30 秒一次（可配置），文档头的 ETag 让没有变化时的请求很便宜。核心另外提供：

- `onCommit({ docId, cursor, blockIds, actor })` 钩子：宿主可以用自己的 WebSocket、SSE 或消息队列通知别的客户端，客户端收到后调用 `editor.sync.pull()`。
- 可选的 SSE 端点 `GET {prefix}/docs/{docId}/events`，只发"有新变化"的信号，不发内容。在 Workers 这类不适合长连接的环境里可以不开。

## 版本与快照

服务端版本直接复用编辑器的版本存储（`StoredVersionStore`）：内容寻址清单、块按内容去重、手动版本与命名版本永久保留、自动版本逐级稀疏。它只依赖 `KVStore` 接口；宿主在核心的 `versions` 选项里按文档给出一个 `KVStore`，SQL 存储提供 `createSqlVersions`（和块表放在同一个库里，一张 `kv` 表）。不传 `versions` 时版本功能关闭，`info.features.versions` 为 `false`。

- **手动版本**：`POST {prefix}/docs/{docId}/versions`，在服务端当前状态上创建。编辑器保存前会先推送完未同步的改动，否则版本里没有这些改动。暂不做幂等键，重复请求由"同一内容的自动版本不重复保存"兜底，手动版本会重复。
- **自动版本**：不需要后台定时器，在推送时判断，所以 Serverless 环境也能用：
  - 推送提交后，距离上一个版本超过 `autoEvery`（默认 30 分钟）就存一个；
  - 一次推送写入超过 `safePointBlocks`（默认 200 块）时，先把推送前的状态存成安全点；
  - 恢复前先存安全点；
  - 编辑器也照常生成自动版本（停止编辑 5 分钟、每 30 分钟、导入和大批量改动前的安全点），带 `trigger` 发给服务端，服务端按自动版本保存和清理。内容和上一个版本相同时不重复保存，所以几台设备同时在线也不会成倍增加。
  - 保留清理在每次保存自动版本后做，垃圾回收在 `maintenance(docId)` 里做。
- **版本记录**的 `contributors` 来自宿主的 `identify(ctx)`，`frontier` 存这个版本对应的游标（JSON 里是 `cursor` 字符串；以后存 CRDT 版本向量）。
- **读取接口**和编辑器的版本存储一一对应：列出、取单个、取清单节点、按哈希批量取块、改名备注置顶、删除。编辑器端的版本控制器改为依赖 `VersionBackend` 接口，浏览器里的 `StoredVersionStore` 和走 HTTP 的 `RemoteVersionStore` 是它的两个实现，历史面板和对比视图没有改。
- **删除文档**时连同版本一起删除（`VersionsOptions.remove`）。

服务端版本要在客户端显式打开：`createHttpSync({ versions: true })`。不打开时版本历史仍存在浏览器里，服务端没开版本时也不会报错。

## 恢复

两条路径，结果一样：

- **编辑器里恢复**：和本地版本相同，算出要改的块后作为一个撤销步骤应用到编辑器，再像普通编辑一样推送。用户可以撤销这次恢复。
- **服务端恢复**：`POST {prefix}/docs/{docId}/versions/{versionId}/restore`，给宿主后台或没有编辑器的场景用。先把当前状态存成安全点，再算出把当前文档变成这个版本的最少改动（保留块 id、尽量少移动，删掉的块按原 id 放回），作为一次普通提交写入，返回新游标。中途文档被别人改了就重算，最多 4 次。暂只支持整篇恢复。

别的客户端如果有未推送的改动，下次推送时按冲突表处理。

## 策略与配置

```ts
createServerCore({
  storage,
  authorize,          // (ctx, docId, action) => boolean | Promise<boolean>
  identify,           // (ctx) => { id, name? }，写进版本的参与者
  policy: {
    maxPushBytes: 4 << 20, maxBlocksPerPush: 5000, maxBlockBytes: 512 << 10,
    tombstoneDays: 30, autoEvery: 30 * 60_000, safePointBlocks: 200,
    retention: "default", // 沿用编辑器的逐级稀疏规则，也可以传函数
  },
  policyFor: (docId, ctx) => ({ /* 按文档覆盖 */ }),
  onCommit,
});
```

`authorize` 的动作有 `read`、`write`、`create`（推送到不存在的文档时）、`version`（手动版本、改名、保留）、`version.delete`、`restore`。

客户端打开文档时请求 `GET {prefix}/docs/{docId}/info`，拿到协议版本、模型、上限、可用功能和本用户能做什么（`{ protocol: 1, model: "blocks/v1", limits, features: { versions, restore, events }, can: { write, restore, … } }`）。编辑器据此设置只读、隐藏历史按钮，避免用户点了才报错。编辑器界面配置（工具栏、主题等）仍由宿主作为选项传入，不由服务端下发。

## 宿主直接调用的 API

不经过 HTTP，供宿主自己的业务使用：

- `importDocument(docId, blocks)`：用已有内容（例如宿主库里的 Markdown 经 `parseMarkdown`）初始化一篇文档。
- `getDocument(docId)`：取当前块，宿主可以 `serializeMarkdown` 后做渲染、搜索、导出。
- `deleteDocument(docId)`：宿主删除文档时调用，清掉块、墓碑、版本和去重记录。
- `maintenance(docId)`、`collectGarbage()`：见上文。

## 存储接口

两部分，SQL 实现共用一个连接：

- **DocStore**：文档头、块、去重记录。核心需要的操作只有：读文档头；按 id 批量读块；按 `rev > since` 和排序键分页读块；在一个事务里以期望序号做比较交换并写入一批块和去重记录；删除整篇文档。
- **KVStore**：编辑器已有的接口，给版本存储用。服务端实现要按 `docId` 分区，避免在全部文档上做 `keys()` 扫描（实现时核对 `StoredVersionStore` 的用法，必要时给接口加前缀扫描）。

提供的实现：`memory`（测试和演示）；`sql`，宿主传入一个执行器 `{ query(sql, params), transaction(fn) }`，支持 SQLite（含 Node 内置 `node:sqlite`、Bun、D1）和 PostgreSQL 两种方言，核心不直接依赖任何数据库驱动。建表语句随包提供，也可以导出给宿主的迁移工具。

## 客户端

编辑器增加 `sync` 选项：

```ts
import { createEditor } from "@yumg/yueditor";
import { createHttpSync } from "@yumg/yueditor/sync"; // 单独的子路径，不同步的页面不下载

createEditor("#editor", {
  storageKey: "post-42",                          // 离线缓存；不设时只存在内存里
  sync: createHttpSync({
    url: "/api/yueditor",
    docId: "post-42",
    headers: () => ({ authorization: `Bearer ${token()}` }),
  }),
  onSyncStatus: (status) => {},                   // "synced" | "syncing" | "offline" | "conflict" | "error"
});
```

- **基准加当前**：本地同时保存"上次同步成功的文档和游标"（基准）和当前文档。要推送的改动在推送时比较两者算出来，而不是记录操作日志，所以刷新、崩溃、离线多久都不会丢改动。编辑器的块是不可变对象，大多数时候按引用比较，`onChange` 的 `blockIds` 进一步缩小范围；`blockIds` 不可用时（撤销、源码编辑、整篇替换）按哈希比较全部块。
- **推送节奏**：停止输入约 1 秒后推送，同一时间只有一个推送在途；页面隐藏时立即推送（`fetch` 的 `keepalive`）。
- **远程变化进入编辑器**：存储层增加 `applyRemote(changes)`，来源 `origin: "remote"`，不产生撤销步骤。撤销栈里的快照同样套用远程变化（按块 id 替换、删除、插入），所以撤销只撤自己的改动，不会把别人的内容撤掉。光标所在的块被远程修改时保持光标在原来的偏移附近。
- **冲突处理**：默认不丢任何文字：两边都改了同一块时保留两个版本，服务端的版本留在原位，本地的版本作为新块插在它后面；一边删了、另一边改了时，保留改过的那一边。宿主可以传 `resolve(conflict)` 按块返回 `"both"`、`"mine"`、`"theirs"`，`onConflict` 在处理后收到结果，用来提示用户。处理完生成新的基准并重新推送。复用版本对比视图的冲突面板留到以后，届时作为另一种 `resolve`。
- **首次同步**：本地从没同步过、服务端已有这篇文档时，默认用服务端的内容替换本地（`initial: "server"`），避免把本地的示例内容并进去；`initial: "merge"` 保留本地的块。
- **多标签页**：一期各标签页独立同步，以服务端为准，会在下一次拉取时收敛；同一人在两个标签页改同一块会出现冲突提示。以后可以用 BroadcastChannel 在标签页之间共享一个同步连接。
- **状态显示**：状态栏显示同步状态，离线时编辑照常，恢复网络后自动推送。

## 以后接 CRDT

一期不引入 CRDT，但以下几处是刻意留出来的：

| 位置 | 一期 | 以后 |
| --- | --- | --- |
| 握手 `info.model` | `blocks/v1` | 增加 `crdt/…`，客户端按模型选择同步方式 |
| 游标、版本的 `frontier` | 不透明，内部编码序号 | 版本向量 |
| 服务端"文档模型"接口 | 块级合并与冲突表 | CRDT 合并（不产生冲突），存更新日志与检查点 |
| 传输 | HTTP 推拉加可选通知 | 草案里的 WebSocket 协议；鉴权钩子、策略、版本服务、适配器沿用 |
| 客户端 `sync` 选项 | `createHttpSync` | 另一个实现同一接口的提供方 |
| 冲突界面 | 由冲突响应驱动 | CRDT 不产生冲突时不出现 |
| 版本 | 块快照的内容寻址清单 | 不变：版本保存的是块快照，与同步模型无关 |

编辑器这边，所有修改都已经通过存储层的命令完成、块 id 稳定，这正是接 CRDT 的前提，保持不变。届时需要迁移的是服务端的块表和客户端的离线缓存，版本数据可以原样保留。

为了不焊死，一期实现遵守三条：游标在任何地方都不按数字解析；服务端的合并逻辑只在"文档模型"实现里，传输和存储不包含冲突规则；客户端同步提供方只通过公开的接口（`applyRemote`、`subscribeChanges`、`VersionStore`）接触编辑器。

## 安全

- 所有请求先过 `authorize`。`docId` 只是不透明字符串，核心不根据它推断归属。
- 校验块结构（`id`、`type` 为字符串，`props` 为对象，`content` 为文字片段数组）和大小上限，拒绝多余字段。核心不知道宿主注册了哪些自定义块，不按类型校验内容。
- 核心存的是编辑器的块数据，不负责 HTML 安全：宿主在服务端渲染给其他人看之前，按自己的白名单清洗（与包 README"注意事项"一致）。
- 限流由宿主在适配器之前做；核心只限制单次请求的体积和块数。
- 错误响应统一为 `{ error: { code, message } }`，`code` 取 `bad-request`、`unauthenticated`、`forbidden`、`not-found`、`too-large`、`conflict`、`unsupported`、`internal`，不回传内部异常。

## 包与目录

| 包或路径 | 内容 |
| --- | --- |
| `packages/server`，发布为 `@yumg/yueditor-server` | 服务 API、`blocks/v1` 模型、版本服务、策略、fetch 处理器 |
| `@yumg/yueditor-server/hono` | Hono 适配器（Hono 为可选 peer 依赖） |
| `@yumg/yueditor-server/storage/memory`、`/storage/sql` | 存储实现与建表语句 |
| `@yumg/yueditor/versions` | 新增的编辑器子路径，前后端共用的规范化、清单与版本存储 |
| `@yumg/yueditor/sync` 的 `createHttpSync` 与编辑器的 `sync` 选项 | 客户端 |
| `yueditor-examples/server` | 参考服务：Hono 加 `node:sqlite`，与示例页面放在一起 |

## 测试

- **模型单测**：冲突表的每一行；排序键生成；`after` 指向已删除块；幂等重试；墓碑过期后返回 `reset`。
- **收敛测试**：内存存储加多个模拟客户端，随机编辑、离线、乱序重试、重复推送、并发推送。断言：被确认的改动不会丢；同一 `pushId` 结果相同；只有两边都改过的块才报冲突；所有客户端处理完冲突后与服务端一致。
- **存储一致性套件**：同一组用例跑内存、SQLite、PostgreSQL 实现。
- **端到端**：演示站连参考服务，两个浏览器上下文编辑同一文档：断网编辑后恢复、撞车出冲突面板、恢复版本后另一端拉到结果。

## 分期

| 期 | 内容 | 完成标准 |
| --- | --- | --- |
| S1 服务核心 | 类型与接口、`blocks/v1` 模型、内存存储、fetch 处理器、Hono 适配器与参考服务 | 模型单测与收敛测试通过 |
| S2 客户端 | `@yumg/yueditor/versions` 子路径、`applyRemote` 与撤销栈变基、`createHttpSync`、离线缓存、状态显示、默认冲突处理 | 两个浏览器上下文的端到端用例通过 |
| S3 服务端版本 | 版本服务、自动版本与安全点、恢复、`RemoteVersionStore` | 历史面板接通服务端，恢复后另一端能拉到（单测已覆盖，浏览器端到端待跑） |
| S4 存储与文档 | SQL 存储（SQLite、PostgreSQL）与一致性套件、包 README、示例项目接入 | 一致性套件三种实现全部通过 |

S1 与 S4 的 SQL 存储可以在接口定下来后并行，S2 依赖 S1 的接口和协议格式但不依赖其实现。

## 待定

- 包名 `@yumg/yueditor-server` 是否合适。
- 是否一期就提供 PostgreSQL 方言，还是先只做 SQLite。
- 冲突面板的交互细节（是否允许在面板里直接编辑合并后的内容），S2 做原型后再定。
