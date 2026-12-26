import type { Block } from "../../../packages/folio/src/model/types";

/** What an ask does to the blocks: it finds a block by some words in it. */
export interface Editing {
	get(text: string): Block;
	say(text: string, markdown: string): void;
	swap(text: string, from: string, to: string): void;
	remove(text: string): void;
	after(text: string, markdown: string): void;
	move(text: string, behind: string): void;
}
export interface Ask {
	by: string;
	/** Words in a changed block, and the reason that is told with it. */
	why?: [string, string][];
	/** Blocks with any of these words are decided on together. */
	together?: string[][];
	edit(note: Editing): void;
}
export interface TrialNote {
	id: string;
	title: string;
	about: string;
	text: string;
	asks: Ask[];
	/** What the person changed after the ask. */
	since?(note: Editing): void;
}
type Rows = { text: string }[][][];
const rowsOf = (block: Block) => block.props.rows as Rows;

// All of it is made up.

const picture = (draw: string) =>
	`data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 640 360" width="640" height="360" font-family="sans-serif">${draw}</svg>`)}`;
const route = (stops: [number, number, string][], color: string) =>
	picture(
		`<rect width="640" height="360" fill="#e8f1ee"/><path d="M0 250q160-70 320-20t320-30v160H0z" fill="#b9d9ea"/><polyline fill="none" stroke="${color}" stroke-width="7" stroke-linejoin="round" points="${stops.map(([x, y]) => `${x},${y}`).join(" ")}"/>${stops
			.map(
				([x, y, name]) =>
					`<circle cx="${x}" cy="${y}" r="12" fill="#fff" stroke="${color}" stroke-width="6"/><text x="${x}" y="${y - 24}" font-size="26" text-anchor="middle" fill="#24343a">${name}</text>`,
			)
			.join("")}`,
	);
const oldRoute = route(
	[
		[90, 210, "车站"],
		[250, 110, "古城"],
		[430, 240, "码头"],
		[560, 130, "山顶"],
	],
	"#d9822b",
);
const newRoute = route(
	[
		[90, 210, "车站"],
		[430, 240, "码头"],
		[560, 130, "山顶"],
		[250, 110, "古城"],
	],
	"#2f7de1",
);

const chapters = [
	"选种",
	"育苗",
	"移栽",
	"浇水",
	"施肥",
	"搭架",
	"整枝",
	"授粉",
	"防虫",
	"采收",
];
const long = `# 阳台种番茄

${chapters
	.map(
		(name, i) => `## ${name}

这一步花的时间不多，但是${name}做得好不好，后面都看得出来。第 ${i + 1} 周开始准备，工具放在手边。

- 早上看一眼，太阳出来之前最好
- ${name}的时候戴手套

记下日期和天气，明年可以照着来。土面干了再动手，不要天天翻。

别人的经验只能参考，每个阳台的光照都不一样。`,
	)
	.join("\n\n")}
`;

export const notes: TrialNote[] = [
	{
		id: "meeting",
		title: "周会记录",
		about: "整理成结论和待办",
		text: `# 周会记录

发布时间定在下周，由小林负责。

- [ ] 通知测试组
- [ ] 准备发布说明

待定：是否需要加班。这一段后面大概用不上了。

这次的主要问题是时间不够，大家都觉得应该再往后放一放，但是没有人愿意先说出来。

| 事项 | 负责人 | 状态 |
| --- | --- | --- |
| 接口 | 小林 | 进行中 |
| 页面 | 小王 | 未开始 |
| 测试 | 小赵 | 等接口 |
| 旧文档 | 小林 | 不做了 |
| 发布 | 小周 | 下周 |

附：参会名单在群里。
`,
		asks: [
			{
				by: "工作助手",
				why: [
					["1 月 8 日", "会上说了具体的日子"],
					["通知所有用户", "讨论里提到，但没有写进待办"],
					["结论：", "把讨论的过程写成结论"],
					["参会名单", "名单放在最前面更好找"],
				],
				edit: (note) => {
					note.swap("发布时间", "下周", " 1 月 8 日");
					note.get("准备发布").props.checked = true;
					note.remove("待定");
					note.after("准备发布", "- [ ] 通知所有用户");
					note.say(
						"主要问题",
						"结论：推迟一周发布。周三前由小王确认页面进度，周五再碰一次。",
					);
					const rows = rowsOf(note.get("负责人"));
					const say = (row: number, column: number, text: string) => {
						rows[row][column] = [{ text }];
					};
					say(1, 1, "小孙");
					say(1, 2, "已完成");
					say(2, 2, "做了一半");
					say(3, 2, "可以开始");
					say(5, 2, "1 月 8 日");
					rows.splice(4, 1);
					note.move("附：参会", "周会记录");
				},
			},
		],
	},
	{
		id: "since",
		title: "搬家清单",
		about: "你后来也改了同一段，会怎样",
		text: `# 搬家清单

搬家公司约在周六上午，师傅会提前打电话。

纸箱还差十个，去楼下超市问问。

- [ ] 退宽带
- [ ] 改收货地址

冰箱提前一天断电，把水放干净。
`,
		asks: [
			{
				by: "生活助手",
				why: [
					["周日", "天气预报说周六有雨"],
					["网上买", "超市的纸箱大小不一"],
					["两天", "旧冰箱化冰慢"],
				],
				edit: (note) => {
					note.swap("搬家公司", "周六上午", "周日上午");
					note.say("纸箱还差", "纸箱还差十个，网上买一样大的，好堆。");
					note.swap("冰箱提前", "一天", "两天");
					note.after("改收货地址", "- [ ] 通知物业登记车牌");
				},
			},
		],
		since: (note) => {
			// 改了别的字：合得起来。
			note.swap("搬家公司", "提前打电话", "提前半小时打电话");
			// 改了同样的字：要自己选。
			note.say("纸箱还差", "纸箱够了，邻居送了一批。");
			// 整段删掉了。
			note.remove("冰箱提前");
		},
	},
	{
		id: "polish",
		title: "给新同事的信",
		about: "只润色字句",
		text: `# 给新同事的信

欢迎你加入我们。第一周不用着急做事情，先把环境装好，然后到处看看，认识一下大家就可以了。

我们每天早上十点钟会开一个很短的会，每个人说一下自己昨天做了什么事情、今天打算要做什么事情。

遇到问题的时候可以直接在群里面问，不用觉得不好意思，因为大家刚来的时候都问过很多很多的问题。

午饭一般是一起去吃的，如果你有忌口的话请提前告诉我。

Please feel free to reach out to anyone in the team if you have some question.
`,
		asks: [
			{
				by: "写作助手",
				why: [
					["不用着急上手", "说得短一点"],
					["any questions", "语法：questions 用复数"],
				],
				edit: (note) => {
					note.say(
						"欢迎你加入",
						"欢迎你加入我们。第一周不用着急上手，先把环境装好，到处看看，认识一下大家。",
					);
					note.say(
						"我们每天早上",
						"我们每天早上十点开一个很短的会，每个人说一下昨天做了什么、今天打算做什么。",
					);
					note.say(
						"遇到问题",
						"遇到问题直接在群里问，不用不好意思，大家刚来时都问过很多问题。",
					);
					note.say(
						"午饭一般",
						"午饭一般一起去吃，如果你有**忌口**，请提前告诉我。",
					);
					note.say(
						"Please feel",
						"Please feel free to reach out to anyone on the team if you have any questions.",
					);
				},
			},
		],
	},
	{
		id: "trip",
		title: "周末去海边",
		about: "换路线，图片和表格",
		text: `# 周末去海边

先去古城吃早饭，再坐船，傍晚上山看日落。

![路线](${oldRoute})

| 时间 | 去哪里 | 花费 |
| --- | --- | --- |
| 9:00 | 古城 | 40 |
| 13:00 | 码头坐船 | 120 |
| 17:00 | 山顶 | 0 |

- 带伞
- 带充电宝

> 船票要提前一天买。
`,
		asks: [
			{
				by: "旅行助手",
				why: [
					["先去码头", "下午风大，船可能停"],
					["svg", "路线跟着时间换了"],
				],
				edit: (note) => {
					note.say("先去古城", "先去码头坐船，再上山，傍晚回古城吃晚饭。");
					note.get("data:image").props.src = newRoute;
					const rows = rowsOf(note.get("花费"));
					rows[1] = [
						[{ text: "9:00" }],
						[{ text: "码头坐船" }],
						[{ text: "120" }],
					];
					rows[2] = [[{ text: "13:00" }], [{ text: "山顶" }], [{ text: "0" }]];
					rows[3] = [[{ text: "17:00" }], [{ text: "古城" }], [{ text: "60" }]];
					note.after("带充电宝", "- 带晕船药");
					note.remove("带伞");
				},
			},
		],
	},
	{
		id: "moves",
		title: "周末要做的事",
		about: "好几段换了位置",
		text: `# 周末要做的事

先把这周剩下的收尾。

- [ ] 给妈妈打电话
- [ ] 洗车
- [ ] 买菜，做四个人的饭
- [ ] 取快递，两件都在东门
- [ ] 修阳台的灯
- [ ] 把照片传给大家

晚上早点睡，周一要早起。
`,
		asks: [
			{
				by: "生活助手",
				why: [
					["取快递", "东门五点关门，先去"],
					["买菜", "顺路，取完快递就能买"],
					["给妈妈打电话", "下午她有空"],
				],
				edit: (note) => {
					note.move("取快递", "先把这周");
					note.move("买菜", "取快递");
					note.move("给妈妈打电话", "把照片");
				},
			},
		],
	},
	{
		id: "house",
		title: "搬家安排",
		about: "几处要一起改，还有连着的几段",
		text: `# 搬家安排

搬家定在周六上午九点，车已经约好。

需要的东西：

- [ ] 纸箱二十个
- [ ] 胶带和记号笔
- [ ] 旧床单，包易碎的

邻居那边周六之前要打一声招呼。

书先不装，最后一天再说。

阳台的花送给楼下。

旧沙发不要了。

水电燃气，周六当天抄表。

冰箱提前一天断电，把里面吃完。

重要的证件随身带，不要放进箱子。

到了先铺床，别的慢慢来。

第二天请大家吃饭。

路由器最后拆，到了最先装。
`,
		asks: [
			{
				by: "生活助手",
				why: [
					["搬家定在", "搬家公司周六没有车，改到周日"],
					["发消息", "补上通知的人"],
					["书先不装", "这几段和上周写的一样"],
				],
				together: [["搬家定在", "邻居那边", "水电燃气"]],
				edit: (note) => {
					note.swap("搬家定在", "周六", "周日");
					note.swap("邻居那边", "周六", "周日");
					note.swap("水电燃气", "周六", "周日");
					note.after(
						"旧床单",
						"- [ ] 给物业发消息，留好电梯\n- [ ] 给房东发消息，约时间交钥匙\n- [ ] 改快递的收货地址",
					);
					note.remove("书先不装");
					note.remove("阳台的花");
					note.remove("旧沙发");
				},
			},
		],
	},
	{
		id: "rewrite",
		title: "活动总结",
		about: "改了一大半，先看改好的",
		text: `# 活动总结

这次活动总的来说还是办得比较不错的。

来的人比我们一开始想的要多一些。

场地有一点点小，后来的人只能站着。

吃的东西准备得不太够，很快就没有了。

投影仪中间坏了一次，修了大概十分钟。

大家都说希望下次还能再来。

下次的时间还没有定下来。

谢谢所有来帮忙的人。
`,
		asks: [
			{
				by: "写作助手",
				edit: (note) => {
					note.say("总的来说", "活动办得不错，来了 86 人，比预计多 20 人。");
					note.say("一开始想的", "报名 60 人，现场又来了 26 人。");
					note.say(
						"场地有一点",
						"场地偏小，后来的人没有座位，下次要换大一间。",
					);
					note.say("吃的东西", "点心半小时就没了，下次按报名人数多备一半。");
					note.say("投影仪", "投影仪坏了十分钟，下次带一台备用的。");
					note.remove("大家都说");
					note.say("下次的时间", "下次暂定三月，月底前定日期。");
				},
			},
		],
	},
	{
		id: "code",
		title: "脚本备忘",
		about: "代码按行对比",
		text: `# 脚本备忘

统计每个人这个月的开销，数据从表格导出。

\`\`\`js
function total(items) {
  let sum = 0;
  for (const item of items) {
    sum += item.price;
  }
  return sum;
}

console.log(total(rows));
\`\`\`

运行之前先装 Node 18。
`,
		asks: [
			{
				by: "代码助手",
				why: [["reduce", "没有价格的行会算成 NaN，顺便写短"]],
				edit: (note) => {
					const { props } = note.get("function total");
					props.code = String(props.code)
						.replace(
							/ {2}let sum = 0;[\s\S]*?return sum;/,
							"  return items.reduce((sum, item) => sum + (item.price ?? 0), 0);",
						)
						.replace(
							"console.log(total(rows));",
							"console.log(total(rows).toFixed(2));",
						);
					note.swap("运行之前", "Node 18", "Node 24");
				},
			},
		],
	},
	{
		id: "two",
		title: "读书笔记",
		about: "两个助手改同一段",
		text: `# 读书笔记

作者认为习惯比意志力重要，因为意志力会用完，而习惯不需要每次都做决定。

我不太同意第三章，例子都是成功的人。

下次读：第四章到第六章。
`,
		asks: [
			{
				by: "写作助手",
				edit: (note) => {
					note.swap("作者认为", "意志力会用完", "意志力有限");
					note.say(
						"我不太同意",
						"我不太同意第三章：例子只挑了成功的人，没有说失败的。",
					);
				},
			},
			{
				by: "学习助手",
				why: [["（第 12 页）", "补上出处"]],
				edit: (note) => {
					note.swap("作者认为", "做决定。", "做决定（第 12 页）。");
					note.after("下次读", "- [ ] 找一个相反的例子");
				},
			},
		],
	},
	{
		id: "long",
		title: "阳台种番茄",
		about: "很长的一篇，改动隔得远",
		text: long,
		asks: [
			{
				by: "园艺助手",
				why: [
					["傍晚也行", "夏天早上来不及"],
					["第 9 周", "日期往后推了"],
				],
				edit: (note) => {
					note.say(
						"但是选种做得好",
						"这一步花的时间不多，但是选种做得好不好，后面都看得出来。买当年的种子，发芽率高得多。",
					);
					note.after("浇水的时候戴手套", "- 夏天改到傍晚也行，叶子不要沾水");
					note.say(
						"但是搭架做得好",
						"搭架要早，等苗倒了再扶容易伤根。竹竿插深一点，至少二十厘米。",
					);
					note.remove("授粉的时候戴手套");
					note.swap("但是采收做得好", "第 10 周", "第 12 周");
				},
			},
		],
	},
];

/** To try out marks: words, a list, a table and code. Nobody asks anything. */
export const toMark: TrialNote = {
	id: "mark",
	title: "小店开业准备",
	about: "选中几个字点“标记”，或者连着一句一句点",
	text: `# 小店开业准备

店面在老街的拐角，原来是一家修表铺。我们打算留下那面木头柜台，再把临街的窗户换成可以推开的。灯要暖一点，不要太亮。

大家必须在周五之前把自己的部分做完，不然就来不及了。要是有谁做不完，请马上说，不要等到最后一天。

## 还要做的事

- 和房东确认招牌的尺寸。他说过不能超过一米二。
- 试三种豆子，选一种做每天的咖啡
- 找人画菜单，字要大，远处也看得清

## 花了多少

| 项目 | 预算 | 花了 |
| --- | --- | --- |
| 咖啡机 | 12000 | 11800 |
| 桌椅 | 6000 | 7400 |
| 招牌 | 2000 | 还没有定 |

桌椅超了预算，因为运费没有算进去。以后每一项都要先问清楚运费，再决定买不买。

## 开门的时间

\`\`\`js
const hours = { open: "08:00", close: "18:00" };
const rest = ["周一"];
// 下雨天早点关门
function closesAt(rain) {
	return rain ? "16:00" : hours.close;
}
\`\`\`

开业那天先不做宣传，只请附近的邻居来坐坐。人少的时候，才看得出哪里不顺手。
`,
	asks: [],
	since: (note) => {
		note.say("大家必须", "周五之前能做完最好，做不完的提前说一声就行。");
		note.swap("店面在老街", "原来是一家修表铺", "以前是一家开了三十年的修表铺");
	},
};
