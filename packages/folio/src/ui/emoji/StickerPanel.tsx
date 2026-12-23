import { useCallback, useEffect, useRef, useState } from "react";
import { safeImageSrc } from "../../model/media";
import type { StickerItem, StickerOptions, StickerPack } from "../../options";
import { useRuntime } from "../context";
import { keepFocus } from "../Dropdown";
import { Icons } from "../icons";
import { StickerImage } from "../StickerImage";
import { pickFiles } from "../uploads";

/** What a host answered last: shown at once while it is asked again. */
const known = new WeakMap<StickerOptions["packs"], StickerPack[]>();

/** The host's sticker packs, as the second part of the emoji panel. */
export function StickerPanel({
	source,
	search,
	docked,
	onPick,
}: {
	source: StickerOptions;
	/** Lower case; "" for all. */
	search: string;
	docked: boolean;
	onPick(sticker: StickerItem): void;
}) {
	const { t, keyboard, prepareStickers } = useRuntime();
	const { packs: load, add, manage, edit = true } = source;
	const list = useRef<HTMLDivElement>(null);
	const [packs, setPacks] = useState(() => known.get(load) ?? null);
	const [failed, setFailed] = useState(false);
	const [adding, setAdding] = useState(false);
	const live = useRef(true);
	useEffect(() => {
		live.current = true;
		return () => {
			live.current = false;
		};
	}, []);

	const refresh = useCallback(async () => {
		try {
			const next = await load();
			known.set(load, next);
			if (!live.current) return;
			setPacks(next);
			setFailed(false);
		} catch (error) {
			console.error("Folio: loading the stickers failed", error);
			if (live.current) setFailed(true);
		}
	}, [load]);
	useEffect(() => void refresh(), [refresh]);

	/** Run something of the host's that may change the packs. */
	const change = async (act: () => unknown, held = false) => {
		// The screen that makes stickers comes back here: the panel waits. A
		// page of the host's own does not have to.
		keyboard.held = held;
		try {
			await act();
		} catch (error) {
			console.error("Folio: changing the stickers failed", error);
			if (live.current) setFailed(true);
			return;
		} finally {
			keyboard.held = false;
		}
		await refresh();
	};
	const addTo = (packId?: string) =>
		pickFiles({ accept: "image/*", multiple: true }, async (files) => {
			setAdding(true);
			await change(async () => {
				const made = edit ? await prepareStickers(files, source) : files;
				if (made?.length) await add?.(made, packId);
			}, true);
			if (live.current) setAdding(false);
		});

	const press = docked ? keepFocus : undefined;
	const addButton = (packId?: string) =>
		add ? (
			<button
				type="button"
				className="fo-sticker-add"
				aria-label={t("sticker.add")}
				title={t("sticker.add")}
				disabled={adding}
				onMouseDown={press}
				onClick={() => addTo(packId)}
			>
				{adding ? (
					<span className="fo-load-spinner" aria-hidden="true" />
				) : (
					<Icons.Plus size={22} />
				)}
			</button>
		) : null;
	const grid = (items: StickerItem[], first?: React.ReactNode) => (
		<div className="fo-sticker-grid">
			{first}
			{items.map((item) => (
				<button
					key={item.id}
					type="button"
					className="fo-sticker-choice"
					data-emoji=""
					title={item.name || undefined}
					aria-label={item.name || t("sticker.title")}
					onMouseDown={press}
					onClick={() => onPick(item)}
				>
					<StickerImage src={safeImageSrc(item.src)} name="" lazy />
				</button>
			))}
		</div>
	);

	const found =
		search && packs
			? packs
					.flatMap((pack) => pack.stickers)
					.filter((s) => s.name.toLowerCase().includes(search))
			: null;
	const total = packs?.reduce((sum, pack) => sum + pack.stickers.length, 0);
	return (
		<>
			{!found && packs && (packs.length > 1 || manage) ? (
				<div className="fo-emoji-tabs fo-sticker-tabs">
					{packs.map((pack) => (
						<button
							key={pack.id}
							type="button"
							className="fo-emoji-tab"
							title={pack.label}
							aria-label={pack.label}
							onMouseDown={press}
							onClick={() => {
								const target = Array.from(
									list.current?.querySelectorAll<HTMLElement>("section") ?? [],
								).find((el) => el.dataset.section === pack.id);
								if (list.current && target)
									list.current.scrollTop = target.offsetTop;
							}}
						>
							{pack.stickers[0] ? (
								<StickerImage
									src={safeImageSrc(pack.stickers[0].src)}
									name=""
								/>
							) : (
								pack.label.slice(0, 1)
							)}
						</button>
					))}
					{manage ? (
						<button
							type="button"
							className="fo-emoji-tab fo-sticker-manage"
							title={t("sticker.manage")}
							aria-label={t("sticker.manage")}
							onMouseDown={press}
							onClick={() => void change(manage)}
						>
							<Icons.Sliders size={18} />
						</button>
					) : null}
				</div>
			) : null}
			<div ref={list} className="fo-emoji-list">
				{failed ? (
					<p className="fo-emoji-empty" role="alert">
						{t("sticker.loadFailed")}{" "}
						<button
							type="button"
							className="fo-text-btn sm"
							onMouseDown={press}
							onClick={() => void refresh()}
						>
							{t("lazy.retry")}
						</button>
					</p>
				) : null}
				{!packs ? (
					failed ? null : (
						<p className="fo-emoji-empty">
							<span className="fo-load-spinner" aria-hidden="true" />
						</p>
					)
				) : found ? (
					found.length ? (
						grid(found)
					) : (
						<p className="fo-emoji-empty">{t("sticker.none")}</p>
					)
				) : (
					<>
						{packs.map((pack) => (
							<section key={pack.id} data-section={pack.id}>
								<h3>{pack.label}</h3>
								{grid(pack.stickers, addButton(pack.id))}
							</section>
						))}
						{packs.length ? null : grid([], addButton())}
						{total ? null : (
							<p className="fo-emoji-empty">{t("sticker.empty")}</p>
						)}
					</>
				)}
			</div>
		</>
	);
}
