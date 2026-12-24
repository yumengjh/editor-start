/** Used by the editor as `t("todo.…")`; a host can change them in `messages`. */
export const messages = {
	en: {
		todo: {
			due: "Due date",
			important: "Important",
			today: "Today",
			tomorrow: "Tomorrow",
			yesterday: "Yesterday",
			nextMonday: "Next Monday",
			noDate: "No date",
			previousMonth: "Previous month",
			nextMonth: "Next month",
			steps: "{{done}} of {{total}} steps done",
			finished: "{{count}} done",
			overdue: "Overdue",
		},
		versions: { props: { due: "Due date", important: "Important" } },
	},
	zh: {
		todo: {
			due: "日期",
			important: "重要",
			today: "今天",
			tomorrow: "明天",
			yesterday: "昨天",
			nextMonday: "下周一",
			noDate: "不设日期",
			previousMonth: "上个月",
			nextMonth: "下个月",
			steps: "{{total}} 步中完成了 {{done}} 步",
			finished: "已完成 {{count}} 项",
			overdue: "已过期",
		},
		versions: { props: { due: "日期", important: "重要" } },
	},
};
