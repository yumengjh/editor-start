/** Used by the editor as `t("images.…")`; a host can change them in `messages`. */
export const messages = {
	en: {
		images: {
			title: "Where pictures are kept",
			keys: "Keys of the places for pictures",
			keywords: "image picture hosting github s3 upload",
			inDocument: "In the document",
			inDocumentNote:
				"Nothing is sent anywhere. Documents with many pictures become large.",
			warning:
				"Whoever has the address of a picture can look at it, also when the document is encrypted.",
			save: "Try it and use it",
			again: "Try it and keep it",
			saving: "Trying it with a tiny picture…",
			inUse: "In use: new pictures go here.",
			keyHere: "Kept. Type to replace it.",
			keyMissing: "The key is not on this device. Fill it in to go on.",
			show: "Show",
			hide: "Hide",
			thisDocument: "This document",
			none: "No pictures in the document itself.",
			count_one: "1 picture in the document itself, {{size}}",
			count: "{{count}} pictures in the document itself, {{size}}",
			sendAll: "Send them",
			progress: "{{done}} of {{total}} sent",
			stop: "Stop",
			leaveOut: "Keep the pictures of this document in it",
			send: "Send to {{name}}",
			takeBack: "Take back into the document",
			sending: "Being sent",
			failed: "Still in the document. {{why}}",
			retry: "Try again",
			notTaken: "Could not be taken back. {{why}}",
			problem: {
				field: "Something is missing, or cannot be right.",
				key: "The key is wrong or over.",
				access: "The key may not write there.",
				missing:
					"It is not there, or the key does not see it: look at the name and what the key is for.",
				private: "It is private: others would not see the pictures.",
				network: "No connection.",
				cors: "The other side does not answer this page: no connection, or it does not allow it (CORS).",
				busy: "Too many at once. Try again later.",
				tooLarge: "The picture is too large for it.",
				unreadable:
					"It was sent, but its address does not show it. Another address may do.",
				insecure: "This only works on a page with https.",
				other: "It did not work.",
			},
		},
	},
	zh: {
		images: {
			title: "图片存放",
			keys: "图床的密钥",
			keywords: "图床 图片存放 上传 tuchuang tupian github s3",
			inDocument: "文档里",
			inDocumentNote: "图片和文字存在一起，不传到别处。图片多的文档会比较大。",
			warning: "图床上的图，拿到地址的人都能看，文档加密了也一样。",
			save: "试一下，然后用它",
			again: "试一下，然后保存",
			saving: "正在用一张很小的图试…",
			inUse: "正在使用，新图片会传到这里。",
			keyHere: "已保存，要换再填",
			keyMissing: "这台设备上没有密钥，填上才能继续用。",
			show: "显示",
			hide: "隐藏",
			thisDocument: "这一篇",
			none: "没有图片存在文档里。",
			count_one: "{{count}} 张图存在文档里，共 {{size}}",
			count: "{{count}} 张图存在文档里，共 {{size}}",
			sendAll: "传到图床",
			progress: "已传 {{done}} / {{total}}",
			stop: "停下",
			leaveOut: "这一篇的图片只存在文档里",
			send: "传到 {{name}}",
			takeBack: "收回到文档里",
			sending: "正在传",
			failed: "还存在文档里。{{why}}",
			retry: "再试",
			notTaken: "没有收回来。{{why}}",
			problem: {
				field: "有一项没有填，或者填得不对。",
				key: "密钥不对，或者过期了。",
				access: "这个密钥不能往里写。",
				missing:
					"找不到它，或者密钥看不到它：看看名字对不对、密钥是不是给它的。",
				private: "它是私有的，别人看不到里面的图。",
				network: "连不上网络。",
				cors: "对方没有回答这个网页：连不上，或者没有允许跨域（CORS）。",
				busy: "一下子太多了，过一会儿再试。",
				tooLarge: "这张图太大，对方不收。",
				unreadable: "传上去了，但是用地址打不开。可以换一个图片地址。",
				insecure: "只能在 https 的网页上用。",
				other: "没有成功。",
			},
		},
	},
};

export type Translate = (
	key: string,
	vars?: Record<string, string | number>,
) => string;

/** Without an editor, such as on a page of settings. Keys are `images.…`, as there. */
export function translator(locale: string): Translate {
	const texts = locale.startsWith("zh") ? messages.zh : messages.en;
	return (key, vars) => {
		let found: unknown = texts;
		for (const part of key.split("."))
			found = (found as Record<string, unknown> | undefined)?.[part];
		return typeof found === "string"
			? found.replace(/\{\{(\w+)\}\}/g, (_, name) => String(vars?.[name] ?? ""))
			: key;
	};
}
