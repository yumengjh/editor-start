import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { iconSvg, icons } from "./icons";
import {
	at,
	BottomBar,
	Icon,
	IconButton,
	Menu,
	OverlayHost,
	Screen,
	Segments,
	SwipeRow,
	TextButton,
	ToastHost,
	UiProvider,
} from "./react";
import { reachesEdges } from "./safeArea";

const file = (path: string) =>
	readFileSync(fileURLToPath(new URL(path, import.meta.url)), "utf8");
const css = file("./ui.css").replace(/\/\*[\s\S]*?\*\//g, "");
const nothing = () => {};

describe("the safe area", () => {
	it("is the page's in an app, and in a browser that says so", () => {
		expect(reachesEdges(47, 844, 844)).toBe(true);
		// Safari: its bar is over the page, and it says 0.
		expect(reachesEdges(0, 664, 844)).toBe(true);
	});

	it("is not the page's between the bars of Chrome on iOS", () => {
		expect(reachesEdges(47, 674, 844)).toBe(false);
	});
});

describe("ui.css", () => {
	it("only has classes of its own", () => {
		const others = [...css.matchAll(/\.([a-z][\w-]*)/g)]
			.map((match) => match[1])
			.filter((name) => !name.startsWith("ui-"));
		expect(others).toEqual([]);
	});

	it("draws every class the components write", () => {
		const written = readdirSync(
			fileURLToPath(new URL("./react", import.meta.url)),
		).flatMap((name) =>
			[...file(`./react/${name}`).matchAll(/["' `](ui-[a-z-]+)/g)].map(
				(match) => match[1],
			),
		);
		expect(written.length).toBeGreaterThan(20);
		for (const name of new Set(written)) expect(css).toContain(`.${name}`);
	});

	it("takes its colors from the variables", () => {
		expect(css).not.toMatch(/#[\da-f]{3,8}\b|rgba?\(|hsla?\(/i);
	});

	it("uses variables that tokens.css has", () => {
		const tokens = file("./tokens.css");
		for (const [, name] of css.matchAll(/var\((--ui-[\w-]+)/g))
			expect(tokens).toContain(`${name}:`);
	});
});

describe("icons", () => {
	it("are the same as markup and as a component", () => {
		for (const name of Object.keys(icons) as (keyof typeof icons)[])
			expect(renderToStaticMarkup(<Icon name={name} size={20} />)).toBe(
				iconSvg(name, 20),
			);
	});
});

describe("the components", () => {
	it("render without a browser, in the app's words", () => {
		const html = renderToStaticMarkup(
			<UiProvider labels={{ back: "返回" }}>
				<Screen
					title="设置"
					onBack={nothing}
					actions={<IconButton icon="more" label="更多" onClick={nothing} />}
				>
					<Segments
						label="主题"
						value="a"
						options={[
							["a", "浅色"],
							["b", "深色"],
						]}
						onChange={nothing}
					/>
					<SwipeRow
						label="一行"
						current
						actions={[{ label: "删除", short: "删除", run: nothing }]}
						onClick={nothing}
					>
						一行
					</SwipeRow>
				</Screen>
				<BottomBar>
					<TextButton label="恢复" onClick={nothing} />
				</BottomBar>
				<OverlayHost />
				<ToastHost />
			</UiProvider>,
		);
		expect(html).toContain('aria-label="返回"');
		expect(html).toContain('aria-pressed="true">浅色');
		expect(html).toContain('class="ui-row" aria-current="true"');
		expect(html).not.toContain("ui-overlay");
	});

	it("say in a menu what is on and what is off", () => {
		const html = renderToStaticMarkup(
			<UiProvider>
				<Menu
					anchor={at(0, 0)}
					label="更多"
					groups={[
						[
							{ label: "只读", checked: false, run: nothing },
							{ label: "分组", checked: true, run: nothing },
							{ label: "全选", run: nothing },
						],
					]}
				/>
			</UiProvider>,
		);
		expect(html.match(/role="menuitem\w*"( aria-checked="\w+")?/g)).toEqual([
			'role="menuitemcheckbox" aria-checked="false"',
			'role="menuitemcheckbox" aria-checked="true"',
			'role="menuitem"',
		]);
	});

	it("show in a menu what is used most as icons, and a way back", () => {
		const html = renderToStaticMarkup(
			<UiProvider>
				<Menu
					anchor={at(0, 0)}
					label="本篇设置"
					onBack={nothing}
					tiles={[
						{ label: "查找", icon: "search", run: nothing },
						{ label: "置顶", icon: "pin", checked: true, run: nothing },
					]}
					groups={[[{ label: "字体…", opens: true, run: nothing }]]}
				/>
			</UiProvider>,
		);
		expect(html).toMatch(/ui-menu-back"[^>]*><svg.*?<span>本篇设置<\/span>/);
		expect(html).toContain(
			'role="menuitemcheckbox" aria-checked="true" class="ui-menu-tile"',
		);
		expect(html.match(/<hr\/>/g)).toHaveLength(1);
	});

	it("say when the provider is missing", () => {
		expect(() =>
			renderToStaticMarkup(<Menu anchor={at(0, 0)} label="" groups={[]} />),
		).toThrow("UiProvider");
	});
});
