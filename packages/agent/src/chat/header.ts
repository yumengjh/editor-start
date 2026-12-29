import { iconButton, make, makeIcon, pressable, setText } from "../editor";
import { icons } from "../icons";
import { shortModel } from "../run/connect";
import { seesPictures } from "../run/files";
import type { Thinking } from "../run/types";
import { chatOf } from "./usage";
import { type ViewContext, viewOf } from "./view";

const LEVELS: Thinking[] = ["off", "some", "much"];

/** Which model, how much it thinks; the conversations so far, and a new one. */
export function drawChatHeader(element: HTMLElement, context: ViewContext) {
	const { t, talk } = context;
	const view = viewOf(talk);
	const name = make("span", "ya-model-name");
	const level = make("span", "ya-model-level");
	const button = pressable(
		make("button", "ya-model-button", name, level, makeIcon(icons.unfold)),
		() => {
			if (menu) close();
			else if (talk.connections().length) open(false);
			else view.go({ at: "connect" });
		},
	);
	button.setAttribute("aria-haspopup", "menu");
	button.setAttribute("aria-expanded", "false");
	const history = iconButton(icons.history, t("agent.chat.history"), () =>
		view.go({ at: view.page.at === "history" ? "chat" : "history" }),
	);
	const fresh = iconButton(icons.newChat, t("agent.chat.new"), () => {
		talk.newChat();
		view.go({ at: "chat" });
	});
	const settings = iconButton(icons.settings, t("agent.settings.title"), () =>
		view.go({ at: view.page.at === "settings" ? "chat" : "settings" }),
	);
	const { showMarks } = context;
	const root = make(
		"div",
		"ya-top",
		button,
		...(showMarks
			? [iconButton(icons.list, t("agent.marks.open"), showMarks)]
			: []),
		history,
		settings,
		fresh,
	);
	element.append(root);

	let menu: HTMLElement | null = null;
	let drawMenu: (() => void) | null = null;

	const close = () => {
		if (!menu) return;
		const old = menu;
		menu = null;
		drawMenu = null;
		const had = old.contains(document.activeElement);
		button.setAttribute("aria-expanded", "false");
		document.removeEventListener("pointerdown", outside, true);
		document.removeEventListener("keydown", keys, true);
		old.inert = true;
		old.removeAttribute("data-open");
		window.setTimeout(() => old.remove(), 220);
		if (had) button.focus({ preventScroll: true });
	};
	const outside = (event: Event) => {
		if (event.target instanceof Node && !root.contains(event.target)) close();
	};
	const keys = (event: KeyboardEvent) => {
		if (event.key === "Escape") {
			event.preventDefault();
			event.stopPropagation();
			return close();
		}
		const rows = [
			...(menu?.querySelectorAll<HTMLButtonElement>("button") ?? []),
		];
		const at = rows.indexOf(document.activeElement as HTMLButtonElement);
		if (at < 0) return;
		if (event.key === "Tab") return close();
		const down = event.key === "ArrowDown" || event.key === "ArrowRight";
		const up = event.key === "ArrowUp" || event.key === "ArrowLeft";
		if (!down && !up) return;
		event.preventDefault();
		event.stopPropagation();
		rows[(at + (down ? 1 : -1) + rows.length) % rows.length].focus();
	};

	const open = (byKey: boolean) => {
		if (menu) return;
		const box = make("div", "ya-menu");
		menu = box;
		box.setAttribute("role", "menu");
		box.setAttribute("aria-label", t("agent.chat.modelMenu"));
		let drawn = "";
		const draw = () => {
			const now = talk.connection()?.id;
			const key = JSON.stringify([
				now,
				talk.thinking(),
				talk
					.connections()
					.map((each) => [each.id, each.name, each.model, seesPictures(each)]),
			]);
			// Or it would be another button by the time that a press is over.
			if (key === drawn) return;
			drawn = key;
			const rows = talk.connections().map((connection) => {
				const isOn = connection.id === now;
				const use = pressable(
					make(
						"button",
						"ya-menu-row",
						makeIcon(isOn ? icons.check : ""),
						make(
							"span",
							"ya-menu-words",
							make("span", "ya-menu-name", connection.model || connection.name),
							make(
								"span",
								"ya-menu-more",
								seesPictures(connection)
									? `${connection.name} · ${t("agent.chat.seesPictures")}`
									: connection.name,
							),
						),
					),
					() => {
						if (!isOn) talk.use(connection.id);
						close();
					},
				);
				use.setAttribute("role", "menuitemradio");
				use.setAttribute("aria-checked", String(isOn));
				const edit = iconButton(
					icons.edit,
					t("agent.chat.edit", { name: connection.name }),
					() => {
						close();
						view.go({ at: "connect", edit: connection });
					},
				);
				edit.setAttribute("role", "menuitem");
				const row = make("div", "ya-menu-line", use, edit);
				row.setAttribute("role", "none");
				return row;
			});
			const add = pressable(
				make(
					"button",
					"ya-menu-row",
					makeIcon(icons.more),
					make("span", "ya-menu-name", t("agent.chat.addModel")),
				),
				() => {
					close();
					view.go({ at: "connect" });
				},
			);
			add.setAttribute("role", "menuitem");
			const thinking = talk.thinking();
			const levels = make(
				"div",
				"ya-levels",
				...LEVELS.map((each) => {
					const one = pressable(
						make("button", "", t(`agent.chat.level.${each}`)),
						() => talk.setThinking(each),
					);
					one.setAttribute("role", "menuitemradio");
					one.setAttribute("aria-checked", String(each === thinking));
					return one;
				}),
			);
			levels.setAttribute("role", "group");
			levels.setAttribute("aria-label", t("agent.chat.thinkingMenu"));
			const line = make("hr", "ya-menu-rule");
			const label = make("p", "ya-menu-label", t("agent.chat.thinkingMenu"));
			label.setAttribute("aria-hidden", "true");
			const took = chatOf(context);
			const usage = pressable(
				make(
					"button",
					"ya-menu-row ya-menu-use",
					make("span", "ya-menu-name", t("agent.usage.here")),
					make("span", "ya-menu-more", took),
				),
				() => {
					close();
					view.go({ at: "usage", of: "chat", from: { at: "chat" } });
				},
			);
			usage.setAttribute("role", "menuitem");
			const all = [...box.querySelectorAll("button")];
			const at = all.indexOf(document.activeElement as HTMLButtonElement);
			box.replaceChildren(
				...rows,
				add,
				line,
				label,
				levels,
				...(took ? [make("hr", "ya-menu-rule"), usage] : []),
			);
			if (at >= 0) box.querySelectorAll("button")[at]?.focus();
		};
		draw();
		drawMenu = draw;
		root.append(box);
		button.setAttribute("aria-expanded", "true");
		document.addEventListener("pointerdown", outside, true);
		document.addEventListener("keydown", keys, true);
		// It has to be laid out once, or there is nothing to move from.
		box.getBoundingClientRect();
		box.setAttribute("data-open", "");
		if (byKey) box.querySelector("button")?.focus({ preventScroll: true });
	};
	button.addEventListener("keydown", (event) => {
		if (event.key !== "Enter" && event.key !== " " && event.key !== "ArrowDown")
			return;
		if (menu || !talk.connections().length) return;
		event.preventDefault();
		open(true);
	});

	const update = () => {
		const connection = talk.connection();
		const thinking = talk.thinking();
		setText(
			name,
			connection
				? shortModel(connection.model) || connection.name
				: t("agent.chat.connectTitle"),
		);
		setText(
			level,
			connection && thinking !== "off" ? t(`agent.chat.level.${thinking}`) : "",
		);
		button.title = connection ? t("agent.chat.modelMenu") : "";
		drawMenu?.();
	};
	update();
	const stop = talk.subscribe((run) => {
		if (run === undefined) update();
	});
	view.openMenu = () => open(true);
	return {
		destroy() {
			stop();
			close();
			view.openMenu = null;
			root.remove();
		},
	};
}
