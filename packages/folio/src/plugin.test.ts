import { afterEach, describe, expect, it, vi } from "vitest";
import { getSlashItems } from "./blocks/registry";
import {
	commands,
	createBlock,
	createTranslator,
	EditorStore,
	extendSchema,
	installPlugin,
	parseMarkdown,
	serializeHtml,
	serializeMarkdown,
} from "./core";
import { defineBlock, extendBlock } from "./define";
import type { PluginButton } from "./plugin";
import { applyRules, gather, transformPasted } from "./ui/plugins/extras";
import { keyLabel, matchesKey } from "./ui/plugins/keys";
import { placeItems } from "./ui/plugins/place";
import { shortcutGroups } from "./ui/shortcuts";

const undo: (() => void)[] = [];
afterEach(() => {
	for (const off of undo.splice(0)) off();
});

const quoteOwner = {
	toMarkdown: (markdown: string, block: { props: { by?: string } }) =>
		block.props.by ? `${markdown} — ${block.props.by}` : markdown,
	// biome-ignore lint/suspicious/noExplicitAny: a block with any props
	fromMarkdown: (block: any) => {
		const text = block.content?.[0]?.text ?? "";
		const m = text.match(/ — (\w+)$/);
		return m
			? {
					...block,
					content: [{ text: text.slice(0, m.index) }],
					props: { ...block.props, by: m[1] },
				}
			: block;
	},
};

describe("extendSchema", () => {
	it("keeps something of its own in the Markdown of a built-in type", () => {
		undo.push(extendSchema("quote", quoteOwner));
		const [block] = parseMarkdown("> To be — Hamlet\n");
		expect(block.props.by).toBe("Hamlet");
		expect(block.content).toEqual([{ text: "To be" }]);
		expect(serializeMarkdown([block])).toBe("> To be — Hamlet\n");
	});

	it("takes it back, and forgets what was cached", () => {
		const block = createBlock("quote", { by: "Me" }, [{ text: "a" }]);
		const store = new EditorStore([block]);
		expect(store.getMarkdown()).toBe("> a\n");
		const off = extendSchema("quote", quoteOwner);
		expect(serializeMarkdown([block])).toBe("> a — Me\n");
		off();
		expect(serializeMarkdown([block])).toBe("> a\n");
	});

	it("applies several in order, and '*' to every type", () => {
		undo.push(
			extendSchema("quote", { toHtml: (html) => `${html}<i>1</i>` }),
			extendSchema("*", { toHtml: (html) => `${html}<i>2</i>` }),
		);
		expect(serializeHtml(parseMarkdown("> a\n"))).toMatch(/<i>1<\/i><i>2<\/i>/);
		expect(serializeHtml(parseMarkdown("b\n"))).toMatch(/b.*<i>2<\/i>/);
	});

	it("works on a type that comes later, and survives it coming again", () => {
		undo.push(extendSchema("late", { defaults: () => ({ color: "red" }) }));
		const define = () =>
			defineBlock({
				type: "late",
				defaults: () => ({ size: 1 }),
				slash: false,
			});
		define();
		define();
		expect(createBlock("late").props).toEqual({ size: 1, color: "red" });
	});

	it("decides what Enter carries over", () => {
		const block = createBlock("todo", { tag: "x" }, [{ text: "ab" }]);
		const split = () => {
			const store = new EditorStore([block]);
			commands.splitBlock(store, block.id, 2, 2);
			return store.state.blocks[1].props.tag;
		};
		expect(split()).toBeUndefined();
		undo.push(
			extendSchema("todo", { split: (_, from) => ({ tag: from.props.tag }) }),
		);
		expect(split()).toBe("x");
	});
});

describe("definitions", () => {
	it("makes a text block of its own", () => {
		defineBlock({
			type: "aside",
			schema: {
				content: true,
				toMarkdown: (block, ctx) => `~ ${ctx.inline(block.content)}`,
			},
			className: () => "aside",
			slash: { label: "Aside", turnInto: true },
		});
		const block = createBlock("aside", {}, [{ text: "hi" }]);
		expect(serializeMarkdown([block])).toBe("~ hi\n");
		expect(serializeHtml([block])).toContain("hi");
		const store = new EditorStore([block]);
		expect(store.getStats().words).toBe(1);
		expect(getSlashItems().find((i) => i.id === "aside")?.turnInto).toBe(true);
	});

	it("keeps a text block without Markdown of its own whole", () => {
		defineBlock({
			type: "plain-aside",
			schema: { content: true },
			slash: false,
		});
		const block = createBlock("plain-aside", { a: 1 }, [{ text: "hi" }]);
		const [read] = parseMarkdown(serializeMarkdown([block]));
		expect(read).toMatchObject({
			type: "plain-aside",
			props: { a: 1 },
			content: [{ text: "hi" }],
		});
	});

	it("can be asked for by a page without an editor", () => {
		const plugin = {
			name: "page-only",
			blocks: [{ type: "page-only", defaults: () => ({ n: 1 }) }],
			extend: { quote: quoteOwner },
		};
		installPlugin(plugin);
		installPlugin(plugin);
		expect(createBlock("page-only").props).toEqual({ n: 1 });
		const [block] = parseMarkdown("> a — Me\n");
		expect(serializeMarkdown([block])).toBe("> a — Me\n");
	});

	it("lets looks add up", () => {
		undo.push(
			extendBlock("quote", { className: () => "one" }),
			extendBlock("*", { className: () => "all" }),
		);
		const extras = gather([
			{ name: "look", extend: { quote: { className: () => "two" } } },
		]);
		const names = (type: string) =>
			extras.looks(type).map((l) => l.className?.(createBlock("quote")));
		expect(names("quote").filter(Boolean)).toEqual(["one", "all", "two"]);
		expect(names("paragraph").filter(Boolean)).toEqual(["all"]);
		// The same objects each time: the views in them stay mounted.
		expect(extras.looks("quote")[2]).toBe(extras.looks("quote")[2]);
	});
});

describe("messages of plugins", () => {
	const plugins = [
		{
			messages: {
				en: { memo: { a: "A", b: "B {{n}}" }, blocks: { todo: "Task" } },
				zh: { memo: { a: "甲" } },
				"zh-TW": { memo: { a: "甲（繁）" } },
			},
		},
	];
	it("come after the host's and before the built-in ones", () => {
		const t = createTranslator({ locale: "en", plugins });
		expect(t("memo.a")).toBe("A");
		expect(t("memo.b", { n: 2 })).toBe("B 2");
		expect(t("blocks.todo")).toBe("Task");
		const host = createTranslator({
			locale: "en",
			plugins,
			messages: { memo: { a: "Mine" } },
		});
		expect(host("memo.a")).toBe("Mine");
	});
	it("fall back to English, but not over the language's own texts", () => {
		const t = createTranslator({ locale: "zh-CN", plugins });
		expect(t("memo.a")).toBe("甲");
		expect(t("memo.b", { n: 2 })).toBe("B 2");
		expect(t("blocks.todo")).not.toBe("Task");
		expect(createTranslator({ locale: "zh-TW", plugins })("memo.a")).toBe(
			"甲（繁）",
		);
		expect(createTranslator({ locale: "fr", plugins })("memo.a")).toBe("A");
	});
});

describe("placeItems", () => {
	const button = (key: string, header: PluginButton["in"]["header"]) => ({
		key,
		title: key,
		in: { header },
	});
	const place = (items: string[], buttons: PluginButton[]) =>
		placeItems(items, buttons, (b) => b.in.header).map((item) =>
			typeof item === "string" ? item : `[${item.key}]`,
		);
	it("puts buttons where they ask to be, or last", () => {
		expect(
			place(
				["a", "b"],
				[
					button("x", { before: "b" }),
					button("y", { after: "x" }),
					button("z", { after: "gone" }),
					button("w", true),
					button("no", undefined),
				],
			),
		).toEqual(["a", "[x]", "[y]", "b", "[z]", "[w]"]);
	});
	it("puts one in the place of a built-in item, if that is there", () => {
		const x = button("x", { instead: "b" });
		expect(place(["a", "b", "c"], [x])).toEqual(["a", "[x]", "c"]);
		expect(place(["a", "c"], [x])).toEqual(["a", "c"]);
		// Not visible: it is not among the buttons, and the item stays.
		expect(place(["a", "b", "c"], [])).toEqual(["a", "b", "c"]);
	});
	it("goes by the host's list first, also for a button of another bar", () => {
		expect(
			place(
				["b", "no", "x", "a"],
				[button("x", true), button("no", undefined)],
			),
		).toEqual(["b", "[no]", "[x]", "a"]);
	});
});

describe("shortcuts of plugins", () => {
	const press = (init: Partial<KeyboardEvent>) =>
		({
			key: "",
			code: "",
			ctrlKey: false,
			metaKey: false,
			altKey: false,
			shiftKey: false,
			...init,
		}) as KeyboardEvent;
	it("match exactly their modifiers, Mod by system", () => {
		const d = { key: "D", code: "KeyD", shiftKey: true };
		expect(
			matchesKey("Mod-Shift-d", press({ ...d, metaKey: true }), true),
		).toBe(true);
		expect(
			matchesKey("Mod-Shift-d", press({ ...d, ctrlKey: true }), true),
		).toBe(false);
		expect(
			matchesKey("Mod-Shift-d", press({ ...d, ctrlKey: true }), false),
		).toBe(true);
		expect(matchesKey("Mod-d", press({ ...d, metaKey: true }), true)).toBe(
			false,
		);
	});
	it("know a letter by its key where ⌥ types something else", () => {
		expect(
			matchesKey(
				"Alt-d",
				press({ key: "∂", code: "KeyD", altKey: true }),
				true,
			),
		).toBe(true);
		expect(matchesKey("Mod--", press({ key: "-", ctrlKey: true }), false)).toBe(
			true,
		);
	});
	it("are written as the system does", () => {
		expect(keyLabel("Mod-Shift-d", true)).toBe("⌘ ⇧ D");
		expect(keyLabel("Mod-Alt-Enter", false)).toBe("Ctrl Alt ↵");
		expect(keyLabel("Mod-.", true)).toBe("⌘ .");
	});
	it("are among the editor's, or in a part of their own", () => {
		const run = () => true;
		const groups = shortcutGroups({
			t: (key) => key,
			mac: true,
			extras: gather([
				{ name: "a", keys: { "Mod-1": { label: "One", run }, "Mod-2": run } },
				{
					name: "b",
					keys: { "Mod-3": { label: "Three", run } },
					keyHelp: {
						title: "Mine",
						items: [{ keys: ["Enter", "Shift-Enter"], label: "In a card" }],
					},
				},
			]),
			modes: ["wysiwyg"],
			saves: false,
			versions: false,
			keys: true,
			slash: true,
			typing: true,
		});
		const itemsOf = (id: string) => groups.find((g) => g.id === id)?.items;
		expect(itemsOf("general")).toContainEqual({ keys: "⌘ 1", label: "One" });
		expect(JSON.stringify(itemsOf("general"))).not.toContain("Three");
		expect(groups.find(({ id }) => id === "plugin:b")).toEqual({
			id: "plugin:b",
			title: "Mine",
			items: [
				{ keys: "⌘ 3", label: "Three" },
				{ keys: "↵ / ⇧ ↵", label: "In a card" },
			],
		});
		expect(groups.at(-1)?.id).toBe("markdown");
	});
});

describe("input rules", () => {
	const open = (type: string, text: string) => {
		const block = createBlock(type, {}, [{ text }]);
		const store = new EditorStore([block]);
		return { store, block, runs: block.content ?? [] };
	};
	it("replaces what was typed and sets the block", () => {
		const { store, block, runs } = open("paragraph", "x !! y");
		const rule = {
			match: /!! /,
			apply: () => ({
				type: "callout",
				props: { variant: "danger" },
				text: "‼ ",
			}),
		};
		expect(applyRules([rule], store, block, runs, 5, {} as never)).toBe(true);
		expect(store.state.blocks[0]).toMatchObject({
			type: "callout",
			props: { variant: "danger" },
			content: [{ text: "x ‼ y" }],
		});
	});
	it("only looks right before the caret, in its types", () => {
		const { store, block, runs } = open("paragraph", "!! later");
		const apply = vi.fn(() => ({ text: "" }));
		expect(
			applyRules([{ match: /!!/, apply }], store, block, runs, 8, {} as never),
		).toBe(false);
		expect(
			applyRules(
				[{ match: /!!/, types: ["todo"], apply }],
				store,
				block,
				runs,
				2,
				{} as never,
			),
		).toBe(false);
		expect(apply).not.toHaveBeenCalled();
	});
});

describe("hidden blocks", () => {
	const make = () => {
		const blocks = ["a", "b", "c", "d"].map((text) =>
			createBlock("paragraph", {}, [{ text }]),
		);
		const store = new EditorStore(blocks);
		return { store, ids: blocks.map((b) => b.id) };
	};
	it("adds the lists of several owners up", () => {
		const { store, ids } = make();
		store.setHidden("one", [ids[0]]);
		store.setHidden("two", [ids[0], ids[1]]);
		store.setHidden("one", []);
		expect(ids.map((id) => store.isHidden(id))).toEqual([
			true,
			true,
			false,
			false,
		]);
	});
	it("says nothing when nothing changes", () => {
		const { store, ids } = make();
		store.setHidden("one", [ids[0]]);
		const heard = vi.fn();
		store.subscribe(heard);
		store.setHidden("one", [ids[0]]);
		store.setHidden("two", []);
		expect(heard).not.toHaveBeenCalled();
	});
	it("shows the block with the caret, and one that is to get it", () => {
		const { store, ids } = make();
		store.setHidden("one", [ids[1]]);
		store.setActive(ids[1]);
		expect(store.isHidden(ids[1])).toBe(false);
		store.setActive(null);
		expect(store.isHidden(ids[1])).toBe(true);
		store.focus(ids[1], "start");
		expect(store.isHidden(ids[1])).toBe(false);
	});
	it("moves over what is not seen, and leaves the document whole", () => {
		const { store, ids } = make();
		store.setHidden("one", [ids[1], ids[2]]);
		commands.moveBy(store, [ids[0]], 1);
		expect(store.state.blocks.map((b) => b.id)).toEqual([
			ids[1],
			ids[2],
			ids[3],
			ids[0],
		]);
		commands.moveBy(store, [ids[3]], -1);
		expect(store.state.blocks[2].id).toBe(ids[3]);
		expect(store.getMarkdown()).toContain("b");
	});
});

describe("updateBlocks", () => {
	it("is one undo step, merges props and takes undefined ones away", () => {
		const blocks = ["a", "b"].map((text) =>
			createBlock("todo", { due: "x" }, [{ text }]),
		);
		const store = new EditorStore(blocks);
		const ids = blocks.map((b) => b.id);
		commands.updateBlocks(store, ids, {
			props: { due: undefined, important: true },
		});
		for (const block of store.state.blocks) {
			expect("due" in block.props).toBe(false);
			expect(block.props.important).toBe(true);
		}
		store.undo();
		expect(store.state.blocks.map((b) => b.props.due)).toEqual(["x", "x"]);
		expect(store.state.canUndo).toBe(false);
	});
	it("changes nothing when it would stay the same", () => {
		const block = createBlock("todo", {}, [{ text: "a" }]);
		const store = new EditorStore([block]);
		commands.updateBlocks(store, [block.id], { props: { checked: false } });
		commands.updateBlocks(store, [block.id], () => null);
		expect(store.state.revision).toBe(0);
	});
	it("gives text to a block that had none", () => {
		const block = createBlock("divider");
		const store = new EditorStore([block]);
		commands.updateBlocks(store, [block.id], {
			type: "paragraph",
			content: [{ text: "new" }],
		});
		expect(store.state.blocks[0]).toMatchObject({
			type: "paragraph",
			content: [{ text: "new" }],
		});
	});
	it("turns blocks into another type with their text", () => {
		const block = createBlock("paragraph", {}, [{ text: "a" }]);
		const store = new EditorStore([block]);
		commands.updateBlocks(store, [block.id], {
			type: "heading",
			props: { level: 2 },
		});
		expect(store.getMarkdown()).toBe("## a\n");
	});
});

describe("transformPasted", () => {
	it("goes through every plugin, and leaves text and files alone", () => {
		const editor = {} as never;
		const add = (text: string) => ({
			name: text,
			transformPasted: (blocks: ReturnType<typeof createBlock>[]) => [
				...blocks,
				createBlock("paragraph", {}, [{ text }]),
			],
		});
		const extras = gather([add("one"), add("two")]);
		const payload = { kind: "blocks" as const, blocks: [] };
		expect(transformPasted(extras, payload, editor).blocks).toHaveLength(2);
		const text = { kind: "text" as const, text: "a" };
		expect(transformPasted(extras, text, editor)).toBe(text);
	});
});
