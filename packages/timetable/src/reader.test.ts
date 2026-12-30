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
});
