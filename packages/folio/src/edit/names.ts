/** What cameras, phones, chats and editors call a picture by themselves. */
const BY_ITSELF =
	/^(?:img|image|images|dsc[nf]?|pic|picture|photo|pxl|mvimg|screenshot|screen shot|capture|snipaste|clipboard|paste|pasted|download|file|unnamed|untitled|noname|sticker|gif|mmexport|wx camera|tmp|temp|copy|new|图片|照片|截图|截屏|屏幕截图|屏幕快照|微信图片|微信截图|qq图片|企业微信截图|贴纸|表情|未命名|无标题|副本|粘贴的图片|下载|新建)(?=$|[^a-z\u4e00-\u9fff])/iu;
/** Numbers, dates, hashes, and what is put between them. */
const isNoWord = (part: string) =>
	/^(?:[\d年月日时分秒]*|wa\d+|copy|副本|at|am|pm|上午|下午)$/i.test(part) ||
	(/^[\da-f]{4,}$/i.test(part) && /\d/.test(part));

/**
 * Whether the name of a sticker tells nobody what it shows: none, or that of
 * the file it once was, such as `IMG_2034` or `微信图片_20261227`.
 */
export function isNameless(name: string): boolean {
	const plain = name
		.replace(/\.\w{2,5}$/, "")
		.replace(/_/g, " ")
		.trim();
	if (!plain) return true;
	return plain
		.replace(BY_ITSELF, "")
		.split(/[\s.,:()[\]-]+/)
		.every(isNoWord);
}
