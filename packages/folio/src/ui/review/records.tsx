import {
	type KeyboardEvent as ReactKeyboardEvent,
	useLayoutEffect,
	useMemo,
	useRef,
	useState,
} from "react";
import type { Block } from "../../model/types";
import {
	applyChanges,
	blockIdOf,
	kindOf,
	sameBlock,
} from "../../review/changes";
import type { ReviewRecord } from "../../review/types";
import { RuntimeContext, useRuntime } from "../context";
import { Leaving } from "../floating";
import { shadowRuntime } from "../shadow";
import { ModifiedBlock, PlainBlock } from "../versions/DiffBlocks";
import { dateFormats } from "../versions/format";
import { VersionIcons } from "../versions/icons";
import type { ShownRecords } from "./host";

const MARKS = { added: "+", removed: "−", modified: "~", moved: "↕" };

/** Who wanted what in the document, why, and what became of it. */
export function Records({ shown }: { shown: ShownRecords }) {
	const runtime = useRuntime();
	const { t, root, review } = runtime;
	const { records, blockId } = shown;
	const ref = useRef<HTMLDivElement>(null);
	const formats = useMemo(() => dateFormats(t), [t]);
	const nameOf = (record: ReviewRecord) =>
		record.by ?? t(record.own ? "review.me" : "review.records.unnamed");
	const names = [...new Set(records.map(nameOf))];
	const [name, setName] = useState<string | null>(null);
	const listed = name
		? records.filter((record) => nameOf(record) === name)
		: records;
	const days: Array<{ day: string; records: ReviewRecord[] }> = [];
	for (const record of listed) {
		const day = formats.day(record.at);
		const last = days[days.length - 1];
		if (last?.day === day) last.records.push(record);
		else days.push({ day, records: [record] });
	}

	useLayoutEffect(() => {
		const { activeElement } = document;
		ref.current
			?.querySelector<HTMLElement>("[data-autofocus]")
			?.focus({ preventScroll: true });
		return () => {
			if (activeElement instanceof HTMLElement && activeElement.isConnected)
				activeElement.focus({ preventScroll: true });
		};
	}, []);

	const onKeyDown = (e: ReactKeyboardEvent) => {
		if (e.key !== "Escape") return;
		e.preventDefault();
		e.stopPropagation();
		review.closeRecords();
	};

	const title = t(blockId ? "review.records.ofBlock" : "review.records.title");
	const page = (
		<div
			ref={ref}
			className="fo-versions is-paged fo-records"
			role="dialog"
			aria-modal="true"
			aria-label={title}
			onKeyDown={onKeyDown}
		>
			<section
				className="fo-versions-page is-list"
				data-place="top"
				data-leaves=""
				data-entering=""
			>
				<header className="fo-versions-top">
					<button
						type="button"
						className="fo-icon-btn"
						data-autofocus=""
						title={t("versions.close")}
						aria-label={t("versions.close")}
						onClick={() => review.closeRecords()}
					>
						<VersionIcons.Back size={20} />
					</button>
				</header>
				<div className="fo-versions-list">
					<h2 className="fo-versions-page-title">{title}</h2>
					{names.length > 1 ? (
						<div className="fo-records-names">
							{[null, ...names].map((each) => (
								<button
									key={each ?? "\u0000"}
									type="button"
									className="fo-text-btn"
									aria-pressed={each === name}
									onClick={() => setName(each)}
								>
									{each ?? t("review.records.everyone")}
								</button>
							))}
						</div>
					) : null}
					{days.map(({ day, records }) => (
						<div key={day}>
							<h3 className="fo-versions-day">{day}</h3>
							{records.map((record) => (
								<Entry
									key={record.id}
									record={record}
									name={nameOf(record)}
									time={formats.time(record.at)}
								/>
							))}
						</div>
					))}
					{records.length ? null : (
						<p className="fo-versions-blank">{t("review.records.empty")}</p>
					)}
				</div>
			</section>
		</div>
	);
	return root.current ? (
		<Leaving of={ref} layer={root.current}>
			{page}
		</Leaving>
	) : (
		page
	);
}

function Entry({
	record,
	name,
	time,
}: {
	record: ReviewRecord;
	name: string;
	time: string;
}) {
	const runtime = useRuntime();
	const { t, store, options, review } = runtime;
	const { change, accepted, cut } = record;
	const { before, after, why } = change;
	const kind = kindOf(change);
	const now = store.get(blockIdOf(change));

	/** Bring one state of the block back, as an edit like any other. */
	const put = (block: Block) => {
		const { blocks } = store.state;
		store.commit(
			applyChanges(blocks, [
				{
					id: "r",
					group: "r",
					before: now,
					after: { ...block, id: blockIdOf(change) },
					place: change.place,
				},
			]),
			{ focus: null },
		);
		review.closeRecords();
		store.scrollToBlock(blockIdOf(change), "center");
	};
	const button = (block: Block | undefined, label: string) =>
		block && !cut && !options.readOnly && !(now && sameBlock(now, block)) ? (
			<button type="button" className="fo-text-btn" onClick={() => put(block)}>
				{label}
			</button>
		) : null;
	const older = button(before, t("review.records.useBefore"));
	const newer =
		before && after && sameBlock(before, after)
			? null
			: button(after, t("review.records.useAfter"));

	return (
		<article className="fo-record">
			<p className="fo-record-head">
				<strong>{name}</strong>
				<span>{time}</span>
				{record.edited ? <span>{t("review.edited")}</span> : null}
				<span className={accepted ? "is-accepted" : "is-rejected"}>
					{t(
						record.direct
							? "review.records.direct"
							: accepted
								? "review.records.accepted"
								: "review.records.rejected",
					)}
				</span>
			</p>
			{why ? <p className="fo-record-why">{why}</p> : null}
			<div className={`fo-versions-row is-${kind}`}>
				<span className="fo-versions-mark" aria-hidden="true">
					{MARKS[kind]}
				</span>
				<div className="fo-versions-row-body">
					{cut ? (
						<p className="fo-record-cut">{t("review.records.cut")}</p>
					) : (
						<RuntimeContext.Provider value={shadowRuntime(runtime)}>
							{kind === "modified" && before && after ? (
								<ModifiedBlock
									before={before}
									after={after}
									index={0}
									ordinal={1}
								/>
							) : (
								<PlainBlock
									block={(after ?? before) as Block}
									index={0}
									ordinal={1}
								/>
							)}
						</RuntimeContext.Provider>
					)}
				</div>
			</div>
			{older || newer ? (
				<div className="fo-record-tools">
					{older}
					{newer}
				</div>
			) : null}
		</article>
	);
}
