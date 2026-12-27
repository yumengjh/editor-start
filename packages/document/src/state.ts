/** What one editor shows of its document: worked out, never stored. */

import type { DocEditor } from "./editor";
import { fontStack } from "./fonts";
import { createProjector } from "./project";
import {
	createResolver,
	type Resolved,
	referenceTo,
	type Words,
} from "./resolve";
import { styleSheet } from "./styles";
import type { DocBlock, DocumentProps } from "./types";

const OWNER = "document";
let count = 0;

const settingsBlock = (blocks: readonly DocBlock[]) =>
	blocks.find((block) => block.type === "document");

export class DocumentState {
	resolved: Resolved;
	private resolve = createResolver();
	readonly words: Words;
	private readonly id = `yd${++count}`;
	private readonly styles = document.createElement("style");
	private readonly references = document.createElement("style");
	private listeners = new Set<() => void>();
	/** The settings as they last were. */
	private kept: DocBlock | undefined;

	constructor(private readonly editor: DocEditor) {
		const { t } = editor;
		this.words = {
			section: (n) => t("doc.section", { n }),
			appendix: (n) => t("doc.appendix", { n }),
			caption: (kind, n) => t(`doc.${kind}Number`, { n }),
		};
		this.resolved = this.resolve(editor.getBlocks(), {}, this.words);
	}

	private project = createProjector();
	forHtml<B extends DocBlock>(blocks: readonly B[]) {
		// Asked for while drawing, maybe before the first `update`: nothing is
		// changed here.
		const { styles, numbering = {} } = this.settings();
		return this.project(
			blocks,
			this.resolve(this.editor.getBlocks(), numbering, this.words),
			styles,
			this.editor.t("doc.lost"),
			fontStack,
		);
	}

	settings(): DocumentProps {
		return settingsBlock(this.editor.getBlocks())?.props ?? {};
	}

	/** Also makes the block they are in, and takes it away when nothing is left. */
	change(patch: Partial<DocumentProps>, coalesce?: string) {
		const blocks = this.editor.getBlocks();
		const old = settingsBlock(blocks);
		const props = Object.fromEntries(
			Object.entries({ ...old?.props, ...patch }).filter(
				([, value]) => value !== undefined,
			),
		);
		const rest = blocks.filter((block) => block !== old);
		this.kept = undefined;
		this.editor.store.commit(
			Object.keys(props).length
				? [{ id: old?.id ?? this.newId(), type: "document", props }, ...rest]
				: rest,
			{ coalesce },
		);
	}

	/** Another document in place of this one, with its settings. */
	replace(blocks: readonly DocBlock[], settings: DocumentProps) {
		const old = settingsBlock(this.editor.getBlocks());
		// Lines that others put there are not about how it looks.
		const { rest } = (old?.props ?? {}) as DocumentProps;
		const props = { ...(rest && { rest }), ...settings };
		this.kept = undefined;
		this.editor.store.commit([
			...(Object.keys(props).length
				? [{ id: old?.id ?? this.newId(), type: "document", props }]
				: []),
			...blocks,
		]);
	}

	private newId = () =>
		`doc${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

	/** After every change of the document; `edited`: by writing in it. */
	update(edited = false) {
		const { editor } = this;
		const blocks = editor.getBlocks();
		const settings = settingsBlock(blocks);
		// Everything was selected and deleted: nobody sees that the settings are
		// among it. They go in the panel, in the source, or with the document.
		if (edited && !settings && this.kept)
			return editor.store.commit([this.kept, ...blocks], { history: false });
		this.kept = settings;
		// Something was moved above it: it can only be written at the top.
		if (settings && blocks[0] !== settings)
			return editor.store.commit(
				[settings, ...blocks.filter((block) => block !== settings)],
				{ history: false },
			);
		editor.setHidden(OWNER, settings ? [settings.id] : []);
		const { styles, numbering = {} } = (settings?.props ?? {}) as DocumentProps;
		const scope = `[data-yd="${this.id}"]`;
		this.attach();
		// The menu of fonts is as tall as the page: over the bar above selected text.
		const sheet = `.fo-inline-toolbar{z-index:99}\n${styleSheet(scope, styles, fontStack)}`;
		const restyled = sheet !== this.styles.textContent;
		if (restyled) this.styles.textContent = sheet;
		const next = this.resolve(blocks, numbering, this.words);
		if (next === this.resolved && this.references.textContent !== "") {
			if (restyled) {
				editor.refresh();
				this.tell();
			}
			return;
		}
		this.resolved = next;
		this.references.textContent =
			`${scope}{--yd-lost:${JSON.stringify(editor.t("doc.lost"))}}\n` +
			// A name has no quotes in it, see isLabel.
			[...next.byLabel]
				.map(
					([label, { text }]) =>
						`.folio${scope} a[href="${referenceTo(label)}"]::before{content:${cssText(text)};color:var(--fo-primary);text-decoration:none}`,
				)
				.join("\n");
		editor.refresh();
		this.tell();
	}

	/** The editor's root is not there yet when a plugin is set up. */
	private attach() {
		const { root } = this.editor;
		if (!root || root.dataset.yd === this.id) return;
		root.dataset.yd = this.id;
		const place = root.getRootNode();
		(place instanceof ShadowRoot ? place : document.head).append(
			this.styles,
			this.references,
		);
	}

	private tell() {
		for (const listener of this.listeners) listener();
	}

	subscribe(listener: () => void) {
		this.listeners.add(listener);
		return () => {
			this.listeners.delete(listener);
		};
	}

	destroy() {
		const { root } = this.editor;
		if (root?.dataset.yd === this.id) delete root.dataset.yd;
		this.styles.remove();
		this.references.remove();
		this.listeners.clear();
	}
}

/** A string in CSS: a heading's own words may be in it. */
const cssText = (text: string) =>
	`"${text.replace(/["\\\n\r\f<]/g, (c) => `\\${c.charCodeAt(0).toString(16)} `)}"`;
