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

在编辑器的设置里点“图片存放”，填好后点“试一下”：真的传一张很小的图，再用地址打开，成功才算数。

| 选项 | 说明 | 默认 |
| --- | --- | --- |
| `providers` | 能选哪些地方，按这个顺序。每一家是一个对象，见[自己加一家](#自己加一家) | 必填 |
| `settings` | 在编辑器的设置面板里放一行“图片存放”，写着现在存在哪。自己有设置页的宿主关掉它，用 `drawSettings` 或 `openSettings` | `true` |

| 方法 | 说明 |
| --- | --- |
| `images.openSettings(editor)` | 打开设置，给自己的按钮用 |
| `images.sendAll(editor)` | 把这一篇存在文档里的图都传上去 |

## 图片怎么走

1. 贴进来的图先存进文档，马上看得到，也马上保存。
2. 在后台上传，一张一张来。传完用地址打开一次，读得到，才把文档里的换成地址。读不到会再试，最多 90 秒（GitHub Pages 要先生成，约一分钟）。
3. 哪一步没成，图片都还在文档里，下面有一行说明和“再试”。断网的，恢复后自动再传；上传到一半关了页面的，下次打开这篇接着传（要有 `storageKey`）。

- **先存再换，不会丢图**：不用等上传完才能离开。
- 换成地址**不是一步撤销**：撤销历史里的那张也一起换掉，撤销、重做都不会把大图带回来。
- **自动传的只有用户自己新加的**：插入、粘贴、拖进来的，和裁剪后的。打开时就在的、别的设备同步来的、撤销回来的不传；想传的话选中图片点“传到图床”，或在设置里传整篇。
- 文件名由内容算出：`3f/9a…c2.webp`。同一张图只存一份，也不带原来的文件名，那里可能有人名。
- 上传前去掉照片里的拍摄地点、时间和机型（JPEG、PNG、WebP），保留方向。
- 压缩用编辑器的 `compressImages`，和存在文档里时一样。宿主自己写了 `uploadImage` 的，图片不经过这里。
- “收回到文档里”：下载回来存进文档，是一步撤销。图床上的那份不会删，别的文档可能在用。
- 附件、贴纸和画板块里的图不传。[画在文字上](../board/README.md#直接在文字上画)的图片会传，别的插件的块也可以：在 `schema.pictures` 里说出有哪些图，见编辑器的[插件说明](../folio/README.md)。

**图床上的图是公开的**：拿到地址的人都能看，文档加密了也一样。设置里写着这一句。某一篇可以选“这一篇的图片只存在文档里”。

## 存了什么

都在 `editor.storage` 里：

| 名字 | 内容 |
| --- | --- |
| `images/settings` | 用哪一家、仓库、文件夹等 |
| `images/secrets` | 令牌和密钥，标成 `secret`：不进普通的导出和同步。设置里只写“已保存”，不再显示 |
| `images/waiting`、`images/notes` | 每一篇的：哪几张还没传、这一篇不传 |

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

每张图是一次提交。同时有别的提交时自动重试三次。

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

设置表照着 `fields` 画。`tidy(settings)` 整理用户填的，`check(settings, signal)` 在保存前先查一次，都可以不写。出错抛 `HostingError`，界面用它自己的话说明；第二个参数是服务的原话，只在设置里显示。同一时间只会有一次 `put`。同名的已经在了，就是同一张图，当作成功。

提供商**不是编辑器的插件**，它不认识编辑器，所以也能单独用。为什么这样分见[插件之间怎么联动](../../docs/design/2026-12-24-plugins.md#插件之间怎么联动)。
