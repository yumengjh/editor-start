import type { Point } from "../core/geometry";
import { BACKGROUNDS, type BoardColor } from "../core/model";
import { BOARD_TOOLS } from "../options";
import { pickImages, saveFile } from "../view/files";
import type { BoardView } from "../view/view";
import { button, h } from "./dom";
import { icons } from "./icons";
import { Inspector, noteChoices, shapeChoices } from "./inspector";
import { type MenuItem, openMenu, segments } from "./menu";
import { Popovers } from "./popover";
import { Tray } from "./tray";

/** Everything that floats over the board: bars, menus and panels. */
export class Chrome {
	private readonly layer = h("div", { class: "yb-layer" });
	private readonly status = h("div", {
		class: "yb-toast",
		attrs: { role: "status" },
	});
	private undo!: HTMLButtonElement;
	private redo!: HTMLButtonElement;
	private zoom!: HTMLButtonElement;
	private dock!: HTMLElement;
	private tray!: Tray;
	private bar!: HTMLElement;
	private barKey = "";
	private barSize = { w: 0, h: 0 };
	private toastTimer: ReturnType<typeof setTimeout> | undefined;
	private readonly popovers: Popovers;
	private readonly inspector: Inspector;

	constructor(private readonly view: BoardView) {
		view.root.append(this.layer);
		this.popovers = new Popovers({
			root: view.root,
			layer: this.layer,
			focus: () => view.focus(),
		});
		this.inspector = new Inspector(view, this.popovers);
		// Buttons do not take the focus from the board: its keys keep working.
		this.layer.addEventListener("mousedown", (e) => {
			if ((e.target as HTMLElement).closest("input")) return;
			e.preventDefault();
			if (!view.root.contains(document.activeElement)) view.focus();
		});
		this.build();
	}

	destroy() {
		clearTimeout(this.toastTimer);
		this.popovers.destroy();
	}

	build() {
		const { view } = this;
		const m = view.messages;
		this.closePopover();
		this.barKey = "";
		this.undo = button(m.undo, icons.undo, () => view.undo());
		this.redo = button(m.redo, icons.redo, () => view.redo());
		const more = button(m.more, icons.more, () => this.boardMenu(more));
		const done = view.settings.onDone
			? h(
					"button",
					{
						class: "yb-done",
						attrs: { type: "button" },
						on: {
							click: () => {
								view.endEdit();
								view.settings.onDone?.(view);
							},
						},
					},
					m.done,
				)
			: null;
		this.zoom = h("button", {
			class: "yb-zoom-value",
			label: m.zoomReset,
			attrs: { type: "button" },
			on: { click: () => view.setZoom(1) },
		});
		this.dock = h("div", {
			class: "yb-glass yb-dock",
			attrs: { role: "toolbar", "aria-label": m.tools.label },
		});
		this.tray = new Tray(view, this.popovers, () => view.setTool("select"));
		this.bar = h("div", {
			class: "yb-glass yb-bar",
			attrs: { role: "toolbar" },
		});
		if (!view.readOnly) this.buildDock();
		this.layer.replaceChildren(
			...(view.readOnly
				? []
				: [h("div", { class: "yb-glass yb-top-left" }, this.undo, this.redo)]),
			h(
				"div",
				{ class: "yb-top-right" },
				h("div", { class: "yb-glass" }, more),
				done,
			),
			h(
				"div",
				{ class: "yb-glass yb-zoom" },
				button(m.zoomOut, icons.minus, () =>
					view.setZoom(view.getZoom() / 1.25),
				),
				this.zoom,
				button(m.zoomIn, icons.plus, () => view.setZoom(view.getZoom() * 1.25)),
			),
			...(view.readOnly ? [] : [this.dock, this.tray.el, this.bar]),
			this.status,
		);
		this.refresh();
	}

	private buildDock() {
		const { view } = this;
		const m = view.messages;
		const actions = {
			draw: () => view.setTool("pen"),
			sticky: (anchor: HTMLElement) => this.stickyPanel(anchor),
			shape: (anchor: HTMLElement) => this.shapePanel(anchor),
			text: () => {
				this.closePopover();
				view.addText();
			},
			image: async () => {
				this.closePopover();
				await view.addImages(await pickImages());
			},
		};
		for (const tool of view.settings.tools ?? BOARD_TOOLS) {
			if (!(tool in actions)) continue;
			const item = button(m.tools[tool], icons[tool], () =>
				actions[tool](item),
			);
			item.dataset.tool = tool;
			this.dock.append(item);
		}
		this.dock.hidden = !this.dock.childElementCount;
	}

	/* ------------------------------- updates ------------------------------ */

	/** Called with every frame that is drawn. */
	refresh() {
		const { view } = this;
		const { store } = view;
		this.undo.disabled = !store.canUndo;
		this.redo.disabled = !store.canRedo;
		const zoom = `${Math.round(view.camera.z * 100)}%`;
		if (this.zoom.textContent !== zoom) this.zoom.textContent = zoom;
		if (view.readOnly) return;
		const drawing = view.getTool() !== "select";
		view.root.dataset.mode = drawing ? "draw" : "select";
		this.dock.inert = drawing;
		this.tray.el.inert = !drawing;
		this.tray.refresh();
		this.refreshBar();
	}

	private refreshBar() {
		const { view } = this;
		const selected = view.editing ? [] : view.store.selected;
		const hidden = !selected.length || view.busy;
		this.bar.dataset.open = String(!hidden);
		this.bar.inert = hidden;
		if (hidden) {
			if (!selected.length && this.popovers.from(this.bar)) this.closePopover();
			return;
		}
		const key = Inspector.key(selected);
		if (key !== this.barKey) {
			this.barKey = key;
			this.bar.replaceChildren(...this.inspector.items(selected));
			this.barSize = { w: this.bar.offsetWidth, h: this.bar.offsetHeight };
		}
		const anchor = view.anchorRect();
		if (!anchor) return;
		const { w, h: height } = this.barSize;
		// Clear of the connection points and the handle that rotates.
		const above = anchor.y - height - 34;
		const below = anchor.y + anchor.h + 40;
		const y =
			above >= 60 ? above : below + height < view.height - 84 ? below : 60;
		const x = anchor.x + anchor.w / 2 - w / 2;
		const left = Math.min(Math.max(8, x), Math.max(8, view.width - w - 8));
		const place = `${Math.round(left)}px ${Math.round(y)}px`;
		// Chrome has it since 104; phones may carry an older WebView.
		if ("translate" in this.bar.style) this.bar.style.translate = place;
		else
			(this.bar as HTMLElement).style.transform =
				`translate(${place.replace(" ", ", ")})`;
	}

	/* ------------------------------- panels ------------------------------- */

	private stickyPanel(anchor: HTMLElement) {
		const { view } = this;
		const m = view.messages;
		const pick = (color: BoardColor) => {
			this.closePopover();
			view.addSticky(color);
		};
		this.popovers.open(anchor, noteChoices(m, pick), m.tools.sticky);
	}

	private shapePanel(anchor: HTMLElement) {
		const { view } = this;
		const m = view.messages;
		const choices = shapeChoices(m, {
			shape: (kind) => {
				this.closePopover();
				view.addShape(kind);
			},
			line: (route, arrowEnd) => {
				this.closePopover();
				view.addLine(route, arrowEnd);
			},
		});
		this.popovers.open(anchor, choices, m.tools.shape);
	}

	/* -------------------------------- menus ------------------------------- */

	private openMenu(
		anchor: HTMLElement | Point,
		groups: readonly (readonly MenuItem[])[],
		extra?: HTMLElement,
	) {
		const { more } = this.view.messages;
		openMenu(this.popovers, anchor, more, groups, extra);
	}

	contextMenu(at: Point) {
		const { view } = this;
		const { actions, zoomFit } = view.messages;
		this.openMenu(
			at,
			view.store.selection.size
				? this.inspector.menu()
				: [
						[
							{
								label: actions.paste,
								icon: icons.paste,
								disabled: !view.canPaste,
								run: () => view.pasteCopied(undefined, view.toBoard(at)),
							},
							{
								label: actions.selectAll,
								icon: icons.selectAll,
								disabled: view.isEmpty(),
								run: () => view.selectAll(),
							},
							{ label: zoomFit, icon: icons.fit, run: () => view.zoomToFit() },
						],
					],
		);
	}

	private boardMenu(anchor: HTMLElement) {
		const { view } = this;
		const m = view.messages;
		const empty = view.isEmpty();
		const file = (type: string, make: () => Promise<Blob>) => async () => {
			try {
				const blob = await make();
				const name = `${m.board}.${type}`;
				const own = view.settings.saveFile;
				if (own) await own(new File([blob], name, { type: blob.type }));
				else saveFile(blob, name);
			} catch (error) {
				view.fail(m.exportFailed, error);
			}
		};
		const groups: MenuItem[][] = [
			[
				{ label: m.zoomFit, icon: icons.fit, run: () => view.zoomToFit() },
				...(view.readOnly
					? []
					: [
							{
								label: m.actions.selectAll,
								icon: icons.selectAll,
								disabled: empty,
								run: () => view.selectAll(),
							},
						]),
			],
			[
				{
					label: m.actions.exportPng,
					icon: icons.export,
					disabled: empty,
					run: file("png", () => view.toPng()),
				},
				{
					label: m.actions.exportSvg,
					icon: icons.export,
					disabled: empty,
					run: file(
						"svg",
						async () => new Blob([view.toSvg()], { type: "image/svg+xml" }),
					),
				},
			],
		];
		if (view.readOnly) return this.openMenu(anchor, groups);
		groups.push([
			{
				label: m.actions.clear,
				icon: icons.trashSmall,
				danger: true,
				disabled: empty,
				// Undo brings it back, so there is no question first.
				run: () => {
					view.endEdit();
					view.store.commit([]);
				},
			},
		]);
		const background = segments(
			m.background.label,
			view.store.background,
			BACKGROUNDS.map((value) => ({ value, label: m.background[value] })),
			(value) => {
				view.endEdit();
				view.store.setBackground(value);
			},
		);
		this.openMenu(
			anchor,
			groups,
			h("div", { class: "yb-menu-extra" }, background),
		);
	}

	/* ------------------------------- popover ------------------------------ */

	closePopover(): boolean {
		return this.popovers.close();
	}

	toast(message: string) {
		this.status.textContent = message;
		this.status.dataset.open = "true";
		clearTimeout(this.toastTimer);
		this.toastTimer = setTimeout(() => {
			this.status.dataset.open = "false";
		}, 3500);
	}
}
