# @yumg/yueimages

[Yueditor](../folio/README.md) 的图床插件：图片传到用户自己的地方（GitHub，或任何 S3），文档里只留地址。没有别的依赖。

默认不开。用户没有选地方之前，图片和以前一样存在文档里，什么都不会发出去。

```ts
import { createEditor } from "@yumg/yueditor";
import { imageHosting } from "@yumg/yueimages";
import { github } from "@yumg/yueimages/github";
import { s3 } from "@yumg/yueimages/s3";
import "@yumg/yueimages/style.css";

const images = imageHosting({ providers: [github(), s3()] });
createEditor("#editor", { storageKey: "post-42", plugins: [images] });
```

在编辑器的设置里点“图片存放”，填好后点“试一下”：真的传一张很小的图，再用地址打开，成功才算数。用上以后只写着用的是哪里，要改点“更改”。

| 选项 | 说明 | 默认 |
| --- | --- | --- |
| `providers` | 能选哪些地方，按这个顺序。每一家是一个对象，见[自己加一家](#自己加一家) | 必填 |
| `documents` | 所有文档在哪里，用来找出没人用的图，见[管理图片](#管理图片)。不写就只能看，不能删 | 无 |
| `settings` | 在编辑器的设置面板里放两行：“图片存放”，写着现在存在哪；“管理图片”，写着有几张，能看的地方才有。自己有设置页的宿主关掉它，见[放在应用自己的页面里](#放在应用自己的页面里) | `true` |

| 方法 | 说明 |
| --- | --- |
| `images.openSettings(editor)` | 打开“图片存放”，给自己的按钮用 |
| `images.openManager(editor)` | 打开“管理图片”。没有选好地方，或那里不能看，就什么也不做 |
| `images.sendAll(editor)` | 把这一篇存在文档里的图都传上去 |

## 图片怎么走

1. 贴进来的图先存进文档，马上看得到，也马上保存。
2. 在后台上传，一张一张来。传完用地址打开一次，读得到，才把文档里的换成地址。读不到会再试，最多 90 秒（GitHub Pages 要先生成，约一分钟）。
3. 哪一步没成，图片都还在文档里，下面有一行说明和“再试”。断网的，恢复后自动再传；上传到一半关了页面的，下次打开这篇接着传（要有 `storageKey`）。

**传到哪一步了**：选中图片，工具栏里“传到图床”的那个按钮就是状态。

| 按钮的样子 | 意思 | 指上去的提示 |
| --- | --- | --- |
| 云和向上的箭头 | 还在文档里，没有在传 | 传到图床 |
| 一直转的圈 | 前面还有别的，或正在压小 | 等着传 |
| 慢慢填满的圈 | 正在传 | 正在传，40% |
| 又转起来 | 传完了，正在用地址打开试试 | 传完了，正在看能不能打开 |
| 换成向下的箭头 | 已经在图床上，文档里是地址 | 收回到文档里 |

圈按真正发出去的字节算。传的时候按不动它；没成时变回云，图片下面写原因。整篇传时，设置里写着“已传 2 / 5”。

- **先存再换，不会丢图**：不用等上传完才能离开。
- 换成地址**不是一步撤销**：撤销历史里的那张也一起换掉，撤销、重做都不会把大图带回来。
- **自动传的只有用户自己新加的**：插入、粘贴、拖进来的，和裁剪后的。打开时就在的、别的设备同步来的、撤销回来的不传；想传的话选中图片点“传到图床”，或在设置里传整篇。
- 文件名由内容算出：`3f/9a…c2.webp`。同一张图只存一份，也不带原来的文件名，那里可能有人名。
- 上传前去掉照片里的拍摄地点、时间和机型（JPEG、PNG、WebP），保留方向。
- **压两次，各管各的**：编辑器的 `compressImages` 在存进文档时把超过 300 KB 或长边超过 2048 的缩小；插件在上传前把 50 KB 以上的 PNG、JPEG、BMP、AVIF 再试着转成 WebP（质量 0.85），**小了一成以上才换**，否则传原来的。
  - 已经是 WebP 的不再压；GIF、SVG、会动的 PNG 和 AVIF 不动。
  - Safari 写不出 WebP：没有透明的 PNG 改试 JPEG，别的原样传。所以格式不保证统一。
  - 只影响图床上的那份，文档里的在换成地址之前不变。
  - 设置里“上传前把图片压小”可以关，默认开，所有文档共用。
  - 已经在图床上的不重新压：内容一变名字就变，每篇的地址都要改。
- **同一张不传两遍**：收回以后再传、把原图又贴一遍，都先查有没有传过，再问 GitHub 还在不在，在就直接换成原来的地址。那里已经被手工删掉的会重新传。S3 不问，照样发一次，同名覆盖。
- 宿主自己写了 `uploadImage` 的，图片不经过这里。
- “收回到文档里”：下载回来存进文档，是一步撤销。图床上的那份不会马上删，别的文档可能在用；没人用了，由[清理](#管理图片)删。
- 附件、贴纸和画板块里的图不传。[画在文字上](../board/README.md#直接在文字上画)的图片会传，别的插件的块也可以：在 `schema.pictures` 里说出有哪些图，见编辑器的[插件说明](../folio/README.md)。

**图床上的图是公开的**：拿到地址的人都能看，文档加密了也一样。设置里写着这一句。某一篇可以选“这一篇的图片只存在文档里”。

## 管理图片

选好 GitHub 以后，设置里多一行“管理图片”，和“图片存放”并排：有几张、多大、每张用在哪几篇，一键清理没人用的。S3 还没有。

```ts
import { documentsOf } from "@yumg/yueditor/transfer";

imageHosting({ providers: [github()], documents: documentsOf }); // 只有一篇文档的页面

imageHosting({
	providers: [github()],
	documents: {
		// 可以不写：等别的设备写的都到了；到不了就抛错，那句话会给用户看
		ready: async () => sync.now(),
		// 所有文档，回收站里还能找回来的也要列出来
		list: async () => [{ id: "42", title: "旅行" }],
		// 读不出来要抛错或返回 null，不要返回空的：那会当成“里面没有图”
		read: async (id) => blocks,
		// 有版本历史才写；没有就返回 null
		versions: async (id) => ({ store }),
	},
});
```

`documents` 和导出用的 `DocumentSource` 形状一样，可以传同一个，但要注意它有没有列出回收站。

**怎样算在用**：按文件名找，不看域名，换过图片地址也认得。算在用的有：每一篇的正文、版本历史、别的插件存的内容（例如还没处理的修改建议），和现在开着的编辑器里出现过的（撤销还能回来）。有一篇读不出来，就什么都不能删，并写出是哪一篇。`ready` 或 `list` 抛错（例如还没同步好）也一样：图照常列出来，上面写“图床上的图都在下面，只是现在不能清理”，后面跟着抛出的那句话，所以那句话要写给用户看。

分成三组：

| 组 | 是什么 | 能不能删 |
| --- | --- | --- |
| 在用 | 上面任何一处有 | 不能 |
| 没人用 | 从这里传的，哪里都没有 | “清理”一次删掉传了超过 7 天的；7 天以内的可以一张张删 |
| 不确定 | 没有从这里传过的记录：别的应用传的，或装这个版本以前传的 | 只能一张张看过再删 |

- 打开时把“在用”而没有记录的补上记录，从那天起算。
- 按“清理”先只显示要删的那几张，再问一次；真的删之前重新查一遍，这时又用上了的不删。
- **删了能恢复**：每次清理下面留一行“恢复”，图回到原来的地址，并重新算 7 天。
- **打开先显示上次的**，写着“正在更新…”，好了再换。这时按本机知道的分类；真的删之前一定等 `ready`。
- **删的时候**：那几张变淡、转圈，底部的条写着做到哪一步，做完写“删掉了”和“恢复”。离开这一页也接着做。
- **删到一半刷新、关掉或断网**：下次打开这一页会重新查一遍有没有人用，接着删完，不再问。
- 刚删的 10 分钟内不再列出来：GitHub 可能还没有处处更新。它的地址也可能还能打开几分钟。
- 不认识的文件不显示也不碰：只看设置的文件夹里 `3f/9a…c2.webp` 这种名字。“试一下”用的那个小点也不显示。
- 同一张图删了以后再贴，会重新传。

**查不到的**：贴到别的网站上的地址；还没有同步过来的设备上的文档。几台设备一起用时，先同步再清理。

**不会让仓库变小**：GitHub 上删文件是一次新的提交，旧的还在历史里，所以才能恢复。[GitHub 建议](https://docs.github.com/en/repositories/creating-and-managing-repositories/repository-limits)仓库不超过 10 GB。真要省空间，靠上传前压小。

### 放在应用自己的页面里

```ts
import { imageManager, imagePlace, imageSettings } from "@yumg/yueimages";

const place = imagePlace({ storage, providers });
place.get(); // { name: "GitHub", canManage: true, count: 12, size: 3400000 }
place.subscribe(draw); // React 里直接给 useSyncExternalStore

const settings = imageSettings(page, { storage, providers, locale: "zh" });
const pictures = imageManager(other, { storage, providers, documents, locale: "zh" });
pictures.destroy();
```

- `imagePlace` 给设置页的那两行用：`name` 没有就是存在文档里；`canManage` 是真才放“管理图片”。`count` 和 `size` 是上次看到的，没看过就没有；它不联网。
- `imageSettings` 和 `imageManager` 是两页，各自独立，放在哪里由应用定。
- `storage` 要和编辑器用同一个：同一个 `storage` 在一页里只有一份状态，这里改了，开着的编辑器马上照新的做。

## 存了什么

都在 `editor.storage` 里：

| 名字 | 内容 |
| --- | --- |
| `images/settings` | 用哪一家、仓库、文件夹、要不要压小等 |
| `images/secrets` | 令牌和密钥，标成 `secret`：不进普通的导出和同步。设置里只写“已保存”，不再显示 |
| `images/waiting`、`images/notes` | 每一篇的：哪几张还没传、这一篇不传 |
| `images/sent` | 从这里传过的：哪个仓库的哪张、什么时候 |
| `images/cleaned` | 每次清理删了哪些，恢复时用；没做完的有 `pending` |
| `images/seen` | 上次看到的列表：名字、大小、编号。变了才写，超过 3000 张不存 |

别的设备同步到了选择、但没有密钥时，图片先存在文档里，设置里会请用户填。

## 只要设置，不要编辑器

应用自己的设置页可以直接放这张表，选好后所有用同一个 `storage` 的编辑器马上生效：

```ts
import { imageSettings } from "@yumg/yueimages";

const view = imageSettings(element, { storage, providers: [github(), s3()], locale: "zh" });
view.destroy();
```

`translate(key, vars)` 换掉文案，键和编辑器里一样是 `images.…`；全部文案在 `messages` 里，编辑器里用它的 `messages` 选项改。

## GitHub

| 要填的 | 说明 |
| --- | --- |
| 仓库 | `名字/仓库`，贴完整网址也行。必须公开，私有的不会通过 |
| 令牌 | 用只管这一个仓库的（fine-grained），权限只给 Contents 的 Read and write |
| 分支、文件夹 | 默认 `main`、`images` |
| 图片地址 | 不填是 `raw.githubusercontent.com`。它对没有登录的访问有限制，有的网络打不开；可以换成 jsDelivr、GitHub Pages（要先在仓库里打开）或自己的域名，能用的有 `{repo}` `{owner}` `{name}` `{branch}` `{path}` |

每张图是一次提交，一次清理或恢复不管多少张也是一次。同时有别的提交时自动重试三次，从不强推。

## S3

AWS、Cloudflare R2、阿里云 OSS、腾讯云 COS、MinIO 都行。签名（Signature V4）在浏览器里做，密钥不经过别的服务器。

| 要填的 | 说明 |
| --- | --- |
| 存储桶地址 | 连桶名一起，例如 `https://桶.s3.us-east-1.amazonaws.com`；R2、MinIO 是 `https://…/桶` |
| 区域 | 例如 `us-east-1`，不填是 `auto`（R2） |
| Access Key、Secret Key | |
| 文件夹 | 默认 `images` |
| 公开地址 | 别人看图用的域名，不填就是存储桶地址 |

桶要允许这个网页跨域：

```json
[{ "AllowedOrigins": ["https://你的网页"], "AllowedMethods": ["PUT", "GET"], "AllowedHeaders": ["*"] }]
```

没有允许时，浏览器只说“连不上”，分不出是断网还是没有允许，所以提示里两种都写。只能在 https（或 localhost）的网页上用。

## 自己加一家

```ts
import { HostingError, type ImageProvider } from "@yumg/yueimages";

const mine: ImageProvider = {
	id: "mine", // 存着的设置靠它找，不要改
	name: "我的图床",
	fields: [
		{ key: "server", label: "地址" },
		{ key: "key", label: { en: "Key", zh: "密钥" }, secret: true, hint: "在[这里](https://…)新建" },
	],
	async put({ name, type, bytes }, { server, key }, signal) {
		const answer = await fetch(`${server}/${name}`, { method: "PUT", body: bytes, headers: { "content-type": type, authorization: key }, signal });
		if (answer.status === 401) throw new HostingError("key");
		if (!answer.ok) throw new HostingError("other", String(answer.status));
		return `${server}/${name}`; // 公开的地址
	},
};
```

设置表照着 `fields` 画。`tidy(settings)` 整理用户填的，`check(settings, signal)` 在保存前先查一次，都可以不写。出错抛 `HostingError`，界面用它自己的话说明；第二个参数是服务的原话，只在设置里显示。同一时间只会有一次 `put`。`put` 的第四个参数 `onSent(0 到 1)` 可以报告传了多少，不报告时进度圈一直转。同名的已经在了，就是同一张图，当作成功。

想让它也能管理图片，加一个 `manage: { place, list, remove, restore? }`（类型 `PictureManager`）：

- `place(settings)`：这个地方的名字，换一个仓库就不同，用来记哪张传到了哪里。
- `list`：只列出 `put` 会写的那种名字，别的文件不要给出来。
- `remove`：已经不在的不算错。`restore` 不写，就是删了不能恢复，界面上没有“恢复”。

提供商**不是编辑器的插件**，它不认识编辑器，所以也能单独用。为什么这样分见[插件之间怎么联动](../../docs/design/2026-12-24-plugins.md#插件之间怎么联动)。
