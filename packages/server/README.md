# @yumg/yueditor-server

`@yumg/yueditor-server` 是可嵌入的 Yueditor 文档服务核心。它用 `blocks/v1` 模型存储和同步有序的块，处理增量拉取、提交去重和块级冲突。核心公开 Web 标准的 `Request → Response` 处理器，Hono 是参考接入方式。路由挂载、身份验证、文档权限、持久化和定时清理由宿主负责。

当前范围包括文档同步、服务端版本与恢复，以及宿主管理 API。事件端点尚未提供。账户、文件上传、富文本清洗和块内协同合并由宿主或客户端处理。

后端是 Rust，或者服务器内存很小时，可以用 [Rust 版](https://github.com/yumengjh/editor-start/blob/main/packages/server-rs/README.md)：协议和 SQLite 的表都相同，还没有服务端版本和 PostgreSQL。反过来，存大文件的接口（`blobs/v1`）只有 Rust 版有，这个核心没有。客户端的[端到端加密](https://github.com/yumengjh/editor-start/blob/main/packages/folio/README.md#端到端加密)要用它，所以加密同步请接 Rust 版。

## 安装

```sh
pnpm add @yumg/yueditor-server
```

包以 ESM 发布，运行时包含版本模块中用到的规范化与哈希函数。`@yumg/yueditor` 是可选 peer 依赖，TypeScript 项目需要它来解析公开声明引用的 `Block` 类型。Node.js 宿主需要 Node.js 20 或更新版本。使用内置 SQLite 适配器建议使用 Node.js 22.13 或更新版本。

从仓库构建时，先生成编辑器声明，再构建服务端。服务端 JS 产物直接从版本模块源码打包。

```sh
pnpm --dir packages/folio build
pnpm --dir packages/server build
```

## 最小接入

下面的 `authenticate(request)` 和 `canAccess(user, docId, action)` 由宿主实现。前者验证请求并返回用户或 `null`，后者查询该用户的文档权限。

### Fetch 处理器

```js
import { createFetchHandler, createServerCore } from "@yumg/yueditor-server";
import { createMemoryStorage } from "@yumg/yueditor-server/storage/memory";

const core = createServerCore({
  storage: createMemoryStorage(),
  authorize: (user, docId, action) =>
    user === null || user === undefined ? false : canAccess(user, docId, action),
});

const prefix = "/api/yueditor";
const handle = createFetchHandler(core, { prefix, context: authenticate });
```

把该前缀下的请求交给 `handle(request)`，并返回得到的 `Response`。如果框架已验证该请求，也可以调用 `handle(request, user)`。

### Hono

```js
import { Hono } from "hono";
import { honoHandler } from "@yumg/yueditor-server/hono";

const app = new Hono();
app.all(`${prefix}/*`, honoHandler(core, {
  prefix,
  context: (c) => authenticate(c.req.raw),
}));
```

### Express

Express 可通过一层薄适配器使用 Fetch 处理器。将此路由挂在 `express.json()` 等会消费请求流的中间件之前。`req.originalUrl` 保留挂载前缀。当前没有官方 Express 适配器。

```js
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import express from "express";

const app = express();
app.use(prefix, async (req, res, next) => {
  try {
    const hasBody = req.method !== "GET" && req.method !== "HEAD";
    const request = new Request(new URL(req.originalUrl, "https://app.example.com"), {
      method: req.method,
      headers: req.headers,
      ...(hasBody ? { body: Readable.toWeb(req), duplex: "half" } : {}),
    });
    const response = await handle(request);
    res.status(response.status);
    for (const [name, value] of response.headers) res.set(name, value);
    if (response.body) await pipeline(Readable.fromWeb(response.body), res);
    else res.end();
  } catch (error) {
    next(error);
  }
});
```

将 `https://app.example.com` 换成宿主对外使用的固定来源。

## 存储

`createMemoryStorage()` 适合测试和单进程演示，进程退出后数据丢失。`createSqlStorage()` 持久化文档头、块和推送记录，宿主提供 `SqlExecutor`。`migrate()` 用 `CREATE … IF NOT EXISTS` 应用建表和索引语句，也可以用 `schemaSql(dialect, table?)` 将语句交给已有迁移工具。`table` 是可选表名前缀，默认为 `yueditor_`。初始化和迁移须使用同一前缀。

### Node SQLite

```js
import { DatabaseSync } from "node:sqlite";
import { nodeSqliteExecutor } from "@yumg/yueditor-server/storage/node-sqlite";
import { createSqlStorage, migrate } from "@yumg/yueditor-server/storage/sql";

const db = new DatabaseSync("yueditor.db");
const executor = nodeSqliteExecutor(db);
await migrate(executor, "sqlite");
const storage = createSqlStorage({ executor, dialect: "sqlite" });
```

将 `storage` 传给 `createServerCore`。SQLite 写事务采用 `BEGIN IMMEDIATE`。停止服务时，等正在执行的请求结束后关闭 `db`。

### PostgreSQL

下面使用宿主安装的 `pg`。每笔事务独占一个池连接，并将 `RETURNING` 产生的行交回核心。使用其他驱动时实现同一执行器契约即可。

```js
import { Pool } from "pg";
import { createSqlStorage, migrate } from "@yumg/yueditor-server/storage/sql";

const pool = new Pool({ connectionString: process.env.DATABASE_URL });
const executor = {
  async query(sql, params) {
    return (await pool.query(sql, params)).rows;
  },
  async transaction(fn) {
    const client = await pool.connect();
    let discard = false;
    try {
      await client.query("BEGIN ISOLATION LEVEL READ COMMITTED");
      const result = await fn({
        async query(sql, params) {
          return (await client.query(sql, params)).rows;
        },
      });
      await client.query("COMMIT");
      return result;
    } catch (error) {
      try {
        await client.query("ROLLBACK");
      } catch {
        discard = true;
      }
      throw error;
    } finally {
      client.release(discard);
    }
  },
};

await migrate(executor, "postgres");
const storage = createSqlStorage({ executor, dialect: "postgres" });
```

块按 `(key, id)` 排序和分页。`key` 必须使用二进制排序，SQLite 使用默认 `BINARY`，PostgreSQL 使用 `COLLATE "C"`。采用自定义迁移时，应保留生成的排序规则和索引。

## HTTP 接口

下表的路径相对于挂载前缀。将 `docId` 作为单个路径段编码。成功请求使用 JSON，错误响应为 `{ error: { code, message } }`。

| 方法与路径 | 请求 | 响应 |
| --- | --- | --- |
| `GET /docs/{docId}/info` | 无查询参数 | `InfoResponse` 包含 `protocol: 1`、`model: "blocks/v1"`、`exists`、`limits`、`features` 和 `can`。 |
| `GET /docs/{docId}/changes` | 首次省略 `since`，后续传已同步的 `since`，翻页时传上一页的 `next` 作为 `page`。可传 `limit`。 | `PullResponse` 包含 `exists` 和 `changes`。中间页有 `next`，末页有 `cursor`。`reset: true` 表示收齐各页后用返回的块替换整个本地文档。 |
| `POST /docs/{docId}/push` | `application/json`，`PushRequest` 包含 `v: 1`、`model: "blocks/v1"`、`pushId`、`base` 和 `changes`。从未同步的客户端使用空 `base`。 | `PushResponse` 的 `status` 为 `ok` 或 `conflict`，两者都带 `cursor` 和 `changes`。成功时带 `keys`，冲突时带 `conflicts`。两者都可能带 `pull: true`，要求客户端先补拉。 |

`changes` 中的块更新包含 `{ id, key, block, hash }`，删除包含 `{ id, deleted: true }`。推送支持 `put`、`move`、`delete`。`put` 带完整块和 `baseHash`，新增块的 `baseHash` 为 `null`。`move` 带 `after`，新增块也必须带 `after`，值为 `null` 时放到开头。`delete` 带 `baseHash`。

推送成功后先应用服务端的 `changes`，再使用响应的 `keys` 更新本次写入块的排序键。带 `pull: true` 的成功响应要求从旧 `base` 补拉后再保存新游标。若响应为 `conflict`，其中的游标是服务端文档头。`conflicts` 为空且有 `pull: true` 时，先重新拉取整篇文档，再发起推送。HTTP `409` 用于请求级冲突，例如复用 `pushId` 却改变请求内容。块编辑冲突通过 HTTP `200` 中的 `status: "conflict"` 表达。

已记录的成功推送在保留期内以同一 `pushId` 和相同请求体重试，会返回第一次的响应。

## 冲突规则

一批推送要么全部接受，要么在发现冲突时整批拒绝。对比依据是客户端基准之后服务端的块变化。

| 本地操作 | 服务端操作 | 结果 |
| --- | --- | --- |
| 编辑 | 无变化或改成相同内容 | 接受 |
| 编辑 | 改成不同内容 | `edit-edit` |
| 编辑 | 删除 | `edit-delete` |
| 删除 | 改内容 | `delete-edit` |
| 删除 | 已删除 | 接受，保持删除 |
| 新增 | 锚点已删除 | 依据墓碑保留的排序键定位，查不到锚点时从文档开头定位 |
| 移动 | 移动 | 接受，后提交的位置生效 |
| 移动 | 改内容 | 接受，保留新内容和新位置 |
| 移动 | 删除 | 保持删除，忽略移动 |

## 策略

核心先应用 `DEFAULT_POLICY`，再合并 `policy` 和 `policyFor(docId)`，最后者覆盖前者。`core.policy(docId)` 返回生效值。

| 字段 | 默认值 | 含义 |
| --- | ---: | --- |
| `maxPushBytes` | 4 MiB | 单次推送请求体上限 |
| `maxChangesPerPush` | 5,000 | 单次推送操作数上限 |
| `maxBlockBytes` | 512 KiB | 单块大小上限 |
| `maxPullLimit` | 2,000 | 拉取单页最大块数。只看块数，不看大小，块普遍很大时调低它 |
| `tombstoneMs` | 30 天 | 删除墓碑保留时间，配置单位为毫秒 |
| `pushRecordMs` | 7 天 | 推送去重记录保留时间，配置单位为毫秒 |
| `autoEvery` | 30 分钟 | 开了版本时，推送距上一个版本超过这么久就存一个自动版本 |
| `safePointBlocks` | 200 | 开了版本时，一次推送写入超过这么多块，先把推送前的状态存成安全点 |

## 版本

传 `versions` 选项打开服务端版本历史，不传时版本接口返回 `415`，错误码 `unsupported`。SQL 存储用同一个库：

```ts
import { createSqlStorage, createSqlVersions, migrate } from "@yumg/yueditor-server/storage/sql";

await migrate(executor, "sqlite"); // 同时建版本用的 kv 表
const core = createServerCore({
	storage: createSqlStorage({ executor, dialect: "sqlite" }),
	versions: createSqlVersions({ executor, dialect: "sqlite" }),
	identify: (ctx) => ctx.userId, // 记为版本的参与者
	authorize,
});
```

其他存储实现 `versions: { kv(docId), remove?(docId) }`：`kv` 为每篇文档返回一个 `KVStore`（`@yumg/yueditor/versions` 导出接口和内存实现 `MemoryKV`），同一篇文档返回同一个，不同文档不能共用。`remove` 在删除文档时调用。

- **自动版本**：推送提交后距上一个版本超过 `autoEvery` 就存一个；一次推送写入超过 `safePointBlocks` 时先存推送前的状态；恢复前先存。编辑器传了 `versions: true` 时也会把它的自动版本发过来。内容和上一个版本相同时不重复保存。
- **权限**：读取版本用 `read`，保存、改名、置顶用 `version`，删除用 `version.delete`，服务端恢复同时需要 `write` 和 `version`。`info.can` 里的 `version`、`deleteVersion` 告诉客户端能否操作。
- **恢复**：`core.versions.restore(ctx, docId, versionId)` 把文档改回这个版本，作为一次普通提交，其他客户端照常拉取。编辑器里的恢复不走这个接口，而是本地应用后推送，用户可以撤销。
- 保留清理在保存自动版本后做，`maintenance(docId)` 里回收不再被引用的块。

| 方法与路径 | 请求 | 响应 |
| --- | --- | --- |
| `GET /docs/{docId}/versions` | 可传 `before`（上一页最后一个版本的 id）和 `limit`（默认 50，最多 200） | `{ versions }`，新的在前 |
| `POST /docs/{docId}/versions` | `{ name?, note? }` 存手动版本；`{ trigger }` 存自动版本 | `201`，版本记录 |
| `GET /docs/{docId}/versions/{versionId}` | 无 | 版本记录 |
| `PATCH /docs/{docId}/versions/{versionId}` | `{ name?, note?, pinned? }`，空字符串清除 | 版本记录 |
| `DELETE /docs/{docId}/versions/{versionId}` | 无 | `204` |
| `POST /docs/{docId}/versions/{versionId}/restore` | 无 | `{ cursor }` |
| `POST /docs/{docId}/versions/manifests` | `{ ids }`，1 到 20 个 | `{ roots, nodes }`，版本清单的根和所有节点 |
| `POST /docs/{docId}/versions/blocks` | `{ hashes }` | `{ blocks }`，按内容哈希 |

版本记录的字段和编辑器的 `VersionInfo` 相同，只是 `frontier` 换成了游标字符串 `cursor`。版本 id 放进路径前要做 URL 编码。

## 同步整个应用

客户端的 [`createLibrarySync`](https://github.com/yumengjh/editor-start/blob/main/packages/folio/README.md#同步整个应用) 让每台设备都有应用的全部内容。它只用上面的文档接口，核心不用配置：一篇叫 `index` 的文档记录所有条目，每个条目的正文另有一篇，名字以条目 id 开头。删掉条目后，它的正文只是被清空，文档本身还在；核心没有替客户端删除文档的接口。

还原数据库备份之后，**每台设备都要从头同步**：服务端一旦追上设备上次的游标，设备就发现不了数据变旧了。做法和代价见客户端说明里的“服务端还原了备份”。

这些名字里没有用户，**多个用户共用一个核心时，要在交给处理器之前给 `docId` 加上用户**：

```js
async function serve(request) {
  const user = await authenticate(request);
  if (!user) return new Response(null, { status: 401 });
  const url = new URL(request.url);
  url.pathname = url.pathname.replace("/docs/", `/docs/${encodeURIComponent(`${user.id}/`)}`);
  return handle(new Request(url, request), user);
}
```

之后 `authorize`、`onCommit` 和宿主管理 API 用的都是加过用户的 `docId`，长度仍不能超过 256 个字符。

## 宿主管理 API

| 方法 | 行为 |
| --- | --- |
| `core.importDocument(docId, blocks)` | 用现有块创建文档并返回 `{ cursor }`，文档已存在时抛出冲突错误。 |
| `core.getDocument(docId)` | 返回 `{ cursor, blocks }`，块按文档顺序排列，文档不存在时返回 `null`。 |
| `core.deleteDocument(docId)` | 删除指定文档、块和推送记录。 |
| `core.maintenance(docId)` | 按策略清理过期墓碑和推送记录，由宿主调度。 |

## 注意事项

- 宿主必须验证用户身份并实现 `authorize` 的 `read`、`write` 和 `create` 判断。宿主管理 API 不经过 HTTP 鉴权，调用方负责权限控制。
- 把 `docId`、同步游标和翻页令牌当作不透明值。客户端应保存并原样传回游标和令牌。
- 核心校验同步载荷，但不会对块内容做 HTML 清洗。宿主负责渲染和导出途径的内容安全。
- PostgreSQL 当前只验证了 SQL 生成和参数绑定，未运行真实数据库集成测试。
- 没有大文件接口：`info.features` 里没有 `blobs`，`/blobs/…` 返回 `404`。没有加密的同步用不到它，图片的 data URL 就在块里，受 `maxBlockBytes` 限制。
- 没有实时变化通知（`info.features.events` 为 `false`）：客户端靠拉取看到别人的改动。宿主有自己的推送通道时，可以在 `onCommit` 里通知客户端，客户端收到后调用 `editor.sync.pull()`。
- 手动保存版本没有幂等键，同一请求重复发送会存两个版本。
