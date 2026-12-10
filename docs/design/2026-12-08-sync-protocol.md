# Folio 同步协议与后端需求

- 日期：2026-12-08
- 状态：草案，未实现。一期改走 HTTP 块级增量同步，见 [文档服务核心设计](2026-12-10-server-core.md)；本文的 WebSocket 与 CRDT 方案留作以后接多人实时协作时参考
- 范围：同步数据面、版本和附件控制面、后端选型要求。总体设计见 [Folio 超大文档、实时协作与版本对比设计](2026-12-08-large-doc-collab-design.md)。

## 连接与帧格式

一条 WebSocket 连接绑定一篇文档。升级请求完成身份认证并检查 Origin，客户端再发送 `hello`。服务端校验文档权限、协议版本、订阅范围和纪元，返回 `welcome`，随后补发数据。生产连接使用 WSS。可通过已有会话或经 HTTPS 换发的一次性短期票据认证，票据绑定文档和用户。

协议 v1 每条消息占一个二进制 WebSocket 消息。头部为四字节 ASCII `FOLI`、一字节版本 `1`、一字节消息类型，以及四字节大端消息体长度。帧含头部上限为 16 MiB，消息体长度须与实收字节一致。收到未知协议版本时结束握手，客户端可升级或改连支持该版本的端点。升级时可同时部署两版端点，待旧客户端退场后下线旧版。

标量采用大端编码。`uint` 为非负 u64 且须落在 JavaScript 安全整数范围内。`text` 和 `blob` 以 u32 长度开头，分别承载严格 UTF-8 和原始字节，文本长度为 1–1,024 字节。列表以 u32 项数开头，最多 4,096 项，含流 ID 的列表中每个流 ID 唯一。`?` 字段以一字节的 `0` 或 `1` 表示缺失或存在。枚举按下列顺序以从零开始的 u8 编码。

- `scope` 依序是 `docId:text, epoch:uint`。
- `StreamState` 依序是 `streamId:text, vector:blob?`。向量属于对应流和纪元。
- `UpdateGroup` 依序是 `scope, id:text, updates:list`。组非空，每项依序是 `streamId:text, update:blob`，其中 `update` 由 CRDT 适配器解释。
- `role` 依序是 `reader`、`commenter`、`editor`。`tier` 依序是 `S`、`L`。`reason` 依序是 `history-pruned`、`missing-snapshot`、`epoch-changed`。

| 类型 | 方向 | 消息体字段顺序 |
| --- | --- | --- |
| 1 `hello` | 客户端 → 服务端 | `docId, clientId, epoch?, afterSeq?, streams:list<StreamState>` |
| 2 `welcome` | 服务端 → 客户端 | `scope, role, tier, rootStreamId, headSeq, streams:list<StreamState>` |
| 3 `push` | 客户端 → 服务端 | `group:UpdateGroup` |
| 4 `update` | 服务端 → 客户端 | `group:UpdateGroup, seq` |
| 5 `ack` | 服务端 → 客户端 | `scope, id, seq` |
| 6 `presence` | 双向 | `scope, clientId, state`。`state` 以一字节 `0` 表示清除，`1` 后接至多 64 KiB 的 blob |
| 7 `subscribe` | 客户端 → 服务端 | `scope, requestId, stream:StreamState, afterSeq?` |
| 8 `unsubscribe` | 客户端 → 服务端 | `scope, streamId` |
| 9 `replayDone` | 服务端 → 客户端 | `scope, requestId?, throughSeq` |
| 10 `resync` | 服务端 → 客户端 | `scope, reason, streamIds:list<text>`。列表非空 |
| 11 `snapshot` | 服务端 → 客户端 | `scope, streamId, snapshotId, seq, offset, totalBytes, vector?, data:blob` |
| 12 `epochChange` | 服务端 → 客户端 | 新纪元的 `scope` |
| 13 `role` | 服务端 → 客户端 | `scope, role` |
| 14 `backpressure` | 服务端 → 客户端 | `retryAfterMs` |
| 15 `error` | 服务端 → 客户端 | `code, id?, message?, retryAfterMs?` |

`docId`、`clientId`、`rootStreamId`、`streamId`、`id`、`requestId`、`snapshotId` 和 `message` 是 `text`。`epoch`、`afterSeq`、`headSeq`、`seq`、`throughSeq`、`offset`、`totalBytes` 和 `retryAfterMs` 是 `uint`。`update.seq` 与 `ack.seq` 从 1 开始。未知标签、无效 UTF-8、重复流和多余字节均视为坏帧。

## 握手与补发

客户端为每个持有的流提供版本向量。附带 `afterSeq` 或向量时，`hello` 同时提供缓存所属的 `epoch`。首次连接可省略这些字段。服务端在 `welcome` 返回当前纪元、根流、角色、服务端向量及握手时捕获的日志位置 `headSeq`。S 档根流包含整篇文档，L 档根流包含骨架。根流由服务端纳入订阅。

同步层传递不透明更新和向量，适配器确定客户端缺失的更新。服务端补发日志或可用检查点之后的更新，实时更新从握手捕获位置之后续接。`replayDone.throughSeq` 是包含端点的水位，无 `requestId` 时对应 `hello`，有 `requestId` 时对应一次分片订阅。客户端已安装检查点并处理水位前所有相关组后，将水位和本地状态一并持久化。订阅过滤可以造成序号空洞。重放和实时通道都使用 `update`。

快照按 `offset` 升序发送，属于同一 `streamId`、`snapshotId`、`seq` 和 `totalBytes`。仅首段带 `vector`。空快照可用零长度一帧，非空快照的分段均有数据，段尾不得超过 `totalBytes`。客户端收齐后原子替换该流的缓存，再应用快照 `seq` 之后的更新。完成快照及追赶后才发送该流的 `replayDone`。快照中断时取消本次组装并重新请求。

## 更新、确认与离线队列

- 每个编辑命令分配一个稳定组 ID。客户端将 CRDT 本地更新与待发送组写入本地存储，重连沿用原组 ID 和字节。组标识的作用域是 `(docId, epoch, id)`。
- 服务端验证角色、纪元、流范围和组内更新。在同一持久化事务中写入去重记录、组成员及文档单调递增的 `seq`。提交成功后才能发送 `ack` 并广播。收到相同 ID、相同字节的重试时，返回原确认和序号。相同 ID 携带不同组内容时，返回 `conflict`。
- `ack` 确认服务端已保存该组。客户端仅在对应确认已持久化后清除待发送项。其他客户端同步进度由各自的向量和水位记录。
- 断开期间继续编辑并持久化排队。重连先握手和追赶，再按本地依赖顺序重发未确认项。在线背压时同样保留待发送项，按服务端延迟提示与有抖动的退避恢复发送。
- 传输允许重复投递。接收端记录已应用的组成员，重复数据和重放信号不应重复产生编辑器变更。每个流的应用水位与快照一起持久化，内存去重索引可从已持久化水位及少量未完成成员恢复。

## 在场状态

`presence` 使用独立的临时消息，状态内容由适配器承载。包含稳定光标和选区、当前块与视口顶部块，身份和显示资料以认证会话为准。服务端绑定并校验 `clientId`，对每个客户端每 50 ms 至多广播一次状态。合并待发送状态时保留最新值。离线、超时或主动离开时清除，重连重新广播当前状态。该通道可丢弃过期数据，无持久化确认，也不进入快照、增量日志、版本或离线队列。

## L 档分片与事务组

- 先恢复骨架，再订阅视口所在分片与前后预取范围。按 `subscribe.stream` 传入该分片的向量，`afterSeq` 只能引用这份缓存的已应用位置。每次订阅用独立 `requestId` 关联追赶结束。若缓存失效，服务端发 `resync` 后提供快照及后续增量。
- 分片离开视口且回收预算不足时，按 LRU 驱逐，先保存分片状态和向量，再发送 `unsubscribe`。含活跃选区、正在编辑或未确认更新的分片保持订阅。骨架始终保持订阅，未加载分片上的块显示占位。
- 跨流命令作为一个 `push` 组提交，服务端整组验证并原子持久化。对每个接收方投影为其订阅的全部受影响流，非空投影用一个 `update` 发送。适配器收齐当前投影后一起导入并发布一次变更事件。遇到因果依赖未满足时暂存，补齐后统一发布。
- 后续订阅可能重新看到相同组 ID 的其他流成员。接收端按 `(epoch, groupId, streamId)` 或对应流的因果状态去重。已接收骨架成员不会掩盖后来加载的内容成员。骨架引用的未知内容先占位，已删除骨架下的孤儿内容由压缩清理。

## 版本与恢复接口

控制面使用带认证的 HTTPS JSON，请求中的不透明字节若需走 JSON 则使用 Base64。以下是资源语义和建议路径，`docId`、版本 ID、清单哈希及请求 ID 都按不透明字符串处理。

| 操作 | 接口 | 语义 |
| --- | --- | --- |
| 创建 | `POST /docs/{docId}/versions` | 编辑者提交 `epoch`、已确认的 `afterSeq`、`requestId`、名称与说明。服务端在包含已确认更新的状态上创建，按 `requestId` 幂等。自动版本由服务端调度 |
| 列出 | `GET /docs/{docId}/versions?before&limit` | 最新在前，返回版本记录和下一页游标 |
| 取清单 | `GET /docs/{docId}/versions/{versionId}/manifest` | 返回根引用。按需从同一版本下的 `manifest/{hash}` 取子节点 |
| 取块 | `POST /docs/{docId}/versions/{versionId}/blocks` | 接收有上限的哈希列表，返回该版本可达的规范化块内容 |
| 恢复 | `POST /docs/{docId}/versions/{versionId}/restore` | 编辑者提交 `epoch`、基准 `afterSeq`、`requestId` 和恢复范围。服务端校验基准，打安全版本，并将保留块 ID 的正向 Tx 编成当期纪元的更新组 |

版本记录沿用 `VersionInfo` 的内容寻址根、创建时间、类型、参与者、触发原因和统计。恢复范围可为整篇或一组对比变更。基准落后时返回 `conflict`，客户端用当前状态重新预览。回包包含已提交的更新组 ID 和日志序号。恢复经普通更新通道传播，可按编辑器事务撤销。哈希资源的读取权限从文档和版本可达性继承。

## 附件

`POST /docs/{docId}/assets/uploads` 由编辑者申请上传，提交文件大小、类型、摘要和上传请求 ID。服务端检查配额，返回限定对象、大小和有效期的上传授权。上传后向对应资源提交完成请求，服务端核对大小、摘要和文档归属，再提供可写入文档的稳定附件引用。下载授权随文档权限检查，可通过鉴权转发或临时读取地址实现。资产回收考虑当前文档与保留版本中的引用。

## 鉴权与角色

| 角色 | 可用能力 |
| --- | --- |
| `reader` | 读文档、订阅分片、查看版本和附件、发送受限的临时在场状态 |
| `commenter` | 读者能力，加评论相关的控制面操作。评论启用后由专用权限和资源处理 |
| `editor` | 评论者能力，加文档更新、手动版本、恢复和附件上传 |

服务端对 `push`、读取分片、版本内容和附件逐次执行权限检查。`role` 同步角色变化，新权限即时用于服务端判断。浏览器以最新角色调整交互。权限撤销时停止发送对应数据，客户端保留仍待处理的本地编辑并提示用户处置。

## 纪元迁移与裁剪

S 档升级到 L 档时，服务端冻结旧纪元写入，完成最后一个持久化水位的检查点，再生成新骨架与内容分片。提交新根、文档档位和递增后的纪元后发布 `epochChange`。旧纪元的组得到 `stale-epoch`，客户端重新握手并装载新快照。旧待发组仍保存在本地，客户端先相对旧基准提取编辑意图，再把这些意图应用到新纪元并分配新组 ID。无法自动对齐的改动由用户处理。版本的内容寻址清单跨纪元可读，恢复始终生成当前纪元的操作。

支持 shallow snapshot 的适配器可依据保留窗和持久化基准裁剪 CRDT 历史。历史已裁剪的客户端收到 `resync` 和 `history-pruned`，通过同样的意图重放方式恢复本地改动。无浅快照能力的候选后端需要定义独立的快照压缩和重基线机制。发布新检查点前确保其覆盖指定日志水位，仍待因果依赖的更新须与检查点一同保留，或继续保留其原始日志直到可安全重放。

## 错误与背压

`error.code` 按下表从零开始编码。`id` 关联触发的组或请求，`retryAfterMs` 仅在建议延后时发送。

| 编码 | 错误 | 客户端动作 |
| --- | --- | --- |
| 0 | `unsupported-version` | 切换兼容端点或升级 |
| 1 | `bad-frame` | 停止使用该连接，记录协议错误 |
| 2 | `unauthenticated` | 更新凭证后重连 |
| 3 | `forbidden` | 停止相应权限的请求，保留本地未同步内容 |
| 4 | `not-found` | 刷新文档或分片目录 |
| 5 | `stale-epoch` | 重新握手并按纪元迁移流程处理待发组 |
| 6 | `invalid-update` | 保留待发内容并进入错误恢复流程 |
| 7 | `conflict` | 检查请求 ID 或用新基准重做操作 |
| 8 | `overloaded` | 按延迟提示退避，暂停新组发送 |
| 9 | `internal` | 保留原组 ID 和字节，退避后重试 |
| 10 | `too-large` | 申请可用的快照分段，或缩小下一次编辑事务 |

服务端限制连接数、待发组数、持久化队列字节数和快照组装体积。达到高水位时发 `backpressure` 并暂停接收新编辑组。缓冲持续满载时关闭连接，客户端从持久化水位重连。可合并的在场状态优先丢弃旧值，已确认更新的重放保障由持久化日志与检查点提供。单个事务组受消息体积上限约束，超大操作应在适配器上层规划为有明确边界的事务。

## 服务端职责与选型

服务端负责原子持久化更新组、稳定去重、检查点压缩、补发和纪元迁移。检查点和增量日志分别有可追溯的流向量及水位。调度层按文档协调自动版本，使用同一版本水位记录参与者，按保留策略清理版本，再以保留根做标记清除。索引层从已提交增量维护大纲、全文搜索和统计，标注所覆盖水位，跨分片批处理与更新组保持一致。对象内容发布后再提交引用，回收进程只删除已确认不可达的内容。

| 候选 | 可借用的能力 | 需要验证或补充的能力 |
| --- | --- | --- |
| 自研 Node 或 Go，Postgres 与对象存储 | 可直接实现本协议，以数据库事务组织序号、去重和更新组，快照及附件放对象存储 | 适配器的运行时与部署方式、分片路由、服务端物化和历史裁剪，以及崩溃恢复和运维成本 |
| Yjs 生态，如 y-websocket 或 Hocuspocus | 有文档与 awareness 转发和现成客户端。Hocuspocus 提供认证、持久化及跨实例转发扩展 | 验证确认发生在持久化之后、事务组和纪元如何落地。跨实例转发和持久化分别评估。 [y-websocket](https://github.com/yjs/y-websocket) · [Hocuspocus hooks](https://tiptap.dev/docs/hocuspocus/server/hooks) · [Hocuspocus Redis](https://tiptap.dev/docs/hocuspocus/server/extensions/redis) |
| Loro 同步方案 | 参考协议有房间、分段更新与确认，提供客户端和轻量服务端。Loro 适配器可导出浅快照 | 验证参考服务的确认与耐久性，补充分片事务组、权限、版本存储和索引。裁剪后重连需实测。 [Loro 协议仓库](https://github.com/loro-dev/protocol) · [Loro 持久化](https://loro.dev/docs/tutorial/persistence) · [Loro 导入导出](https://loro.dev/docs/api/js) |

选型实测应覆盖 1 万、10 万和 100 万块的首次打开、重连、单流更新和跨流组。记录 p95 同步延迟、CPU、内存、断线积压与追赶时间、检查点大小和存储放大。故障用例覆盖写入前后崩溃、重复组、乱序、丢确认、分区、权限变更、分片淘汰、快照恢复和纪元切换。通过协议语义与持久性验证后，再比较部署、可观测性、备份恢复和维护成本。

`packages/folio/src/provider/protocol.ts` 提供 v1 类型与编解码。`MemoryHub` 支持虚拟时钟、延迟、乱序、重复和分区，适合验证更新组投递与收敛。实际连接鉴权、分片调度、持久化与控制面接口须由后续 Provider 和后端实现。
