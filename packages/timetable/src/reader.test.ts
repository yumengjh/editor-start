import { describe, expect, it } from "vitest";
import { installPlugin } from "../../folio/src/plugin";
import { renderToHtml } from "../../folio/src/render-server";
import { todoReader } from "../../todo/src/reader";
import { timetableReader } from "./reader";

describe("a document that is only shown", () => {
	installPlugin(timetableReader);
	installPlugin(todoReader);
	const markdown = `\`\`\`timetable
start: 2027-03-01
weeks: 16
Mon 1-2 | 高等数学 | A101 | | 1-8
\`\`\`

- [ ] 交作业 📅 2027-03-01 ⏫`;

	it("has the table drawn, in the language asked for", () => {
		const { html } = renderToHtml({ markdown }, { locale: "zh" });
		expect(html).toMatch(/class="tt" data-still/);
		expect(html).toContain("周一");
		expect(renderToHtml({ markdown }, {}).html).toContain("Mon");
	});

	it("has the date and the star of a to-do once, and not in its text", () => {
		// The editor's own plugin may be there as well.
		installPlugin({ ...todoReader });
		const { html } = renderToHtml({ markdown }, { locale: "zh" });
		expect(html.match(/yt-facts/g)).toHaveLength(1);
		expect(html).toContain("2027年3月1日");
		expect(html).not.toContain("📅");
	});

	it("has how many steps of a to-do are done, and strikes out only the text", () => {
		const { html } = renderToHtml(
			{
				markdown:
					"- [x] 甲\n    - [x] 乙\n    - [ ] 丙\n        - [ ] 丁\n- [ ] 戊",
			},
			{ locale: "zh" },
		);
		expect(html.match(/>\d\/\d</g)).toEqual([">1/2<", ">0/1<"]);
		expect(html).toContain('aria-label="2 步中完成了 1 步"');
		expect(html).toContain(
			'<input type="checkbox" disabled checked> <span class="task-text">甲</span>',
		);
	});
});
