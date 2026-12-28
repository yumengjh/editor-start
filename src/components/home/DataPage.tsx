import { type FolioAPI, useT } from "@folio/editor/react";
import { type FormEvent, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import type { AgentPlugin } from "../../../packages/agent/src/index";
import {
	type Archive,
	ArchiveError,
	createTransfer,
	type Difference,
	documentsOf,
	type FoundPart,
	type ImportMode,
	type PartInfo,
	readArchive,
	settingsOf,
	TEXT,
} from "../../../packages/folio/src/transfer";

/*
 * What is kept here into a file, and back: the questions that an application
 * asks around the editor's `createTransfer`. Loaded once it is wanted.
 */

/** These tell the assistant what to do, also when somebody else wrote them. */
const TELLS = ["agent/memory", "agent/skills", "agent/options"];

/** The last import, to take it back also after the menu was closed. */
let last: { undo(): Promise<void> } | null = null;

interface Props {
	editor: FolioAPI;
	agent: AgentPlugin | null;
	say(words: string): void;
}

const transferOf = ({ editor, agent }: Props, t: (key: string) => string) =>
	createTransfer({
		storage: editor.storage,
		plugins: agent ? [agent] : [],
		documents: documentsOf(editor),
		own: [settingsOf(editor)],
		t,
	});
/** Which message says what went wrong. */
const failed = (error: unknown) => {
	if (error instanceof ArchiveError) return `errors.${error.code}`;
	console.error("[demo]", error);
	return "errors.other";
};
const changes = ({ added, changed, removed }: Difference) =>
	added + changed + removed > 0;

function Password({
	label,
	value,
	fresh,
	onChange,
}: {
	label: string;
	value: string;
	fresh?: boolean;
	onChange(value: string): void;
}) {
	return (
		<input
			className="home-field"
			type="password"
			autoComplete={fresh ? "new-password" : "off"}
			aria-label={label}
			placeholder={label}
			value={value}
			onChange={(e) => onChange(e.target.value)}
		/>
	);
}

export function ExportPage(props: Props & { done(): void }) {
	const { t } = useTranslation("translation", { keyPrefix: "app.home.data" });
	const of = useT();
	// biome-ignore lint/correctness/useExhaustiveDependencies: of one editor, while the page is open
	const transfer = useMemo(() => transferOf(props, of), []);
	const [parts, setParts] = useState<PartInfo[] | null>(null);
	const [chosen, setChosen] = useState<string[]>([]);
	const [password, setPassword] = useState("");
	const [again, setAgain] = useState("");
	const [error, setError] = useState("");
	const [busy, setBusy] = useState(false);
	useEffect(() => {
		transfer.list().then(
			(found) => {
				setParts(found.parts);
				setChosen(found.parts.filter((p) => p.chosen).map(({ id }) => id));
			},
			(reason) => setError(failed(reason)),
		);
	}, [transfer]);

	const secret = parts?.some((p) => p.secret && chosen.includes(p.id));
	const ready = chosen.length > 0 && (password ? password === again : !secret);
	const save = async (event: FormEvent) => {
		event.preventDefault();
		if (!ready || busy) return;
		setBusy(true);
		setError("");
		try {
			const file = await transfer.pack({
				parts: chosen,
				password: password || undefined,
			});
			const link = document.createElement("a");
			link.href = URL.createObjectURL(file);
			const now = new Date();
			const two = (n: number) => String(n).padStart(2, "0");
			link.download = `folio-${now.getFullYear()}-${two(now.getMonth() + 1)}-${two(now.getDate())}.json`;
			link.click();
			setTimeout(() => URL.revokeObjectURL(link.href), 60_000);
			props.say(t("exported"));
			props.done();
		} catch (reason) {
			setError(failed(reason));
			setBusy(false);
		}
	};
	return (
		<form className="home-data" onSubmit={save}>
			{parts?.map(({ id, title, count, known }) => (
				<label key={id} className="fo-toggle-row">
					<span>
						{known ? title : t("unknown", { name: title })}
						{count > 1 ? <small> {count}</small> : null}
					</span>
					<input
						type="checkbox"
						checked={chosen.includes(id)}
						onChange={(e) =>
							setChosen(
								e.target.checked
									? [...chosen, id]
									: chosen.filter((each) => each !== id),
							)
						}
					/>
					<span className="fo-switch" aria-hidden="true" />
				</label>
			))}
			<Password
				fresh
				label={t(secret ? "passwordNeeded" : "passwordMaybe")}
				value={password}
				onChange={setPassword}
			/>
			{password ? (
				<>
					<Password
						fresh
						label={t("again")}
						value={again}
						onChange={setAgain}
					/>
					<p>{t(again && again !== password ? "differs" : "forgotten")}</p>
				</>
			) : (
				<p>{t(secret ? "secretWhy" : "plain")}</p>
			)}
			{error ? <p role="alert">{t(error)}</p> : null}
			<button type="submit" className="home-go" disabled={!ready || busy}>
				{t("export")}
			</button>
		</form>
	);
}

type Choice = ImportMode | "skip";

export function ImportPage(props: Props) {
	const { t } = useTranslation("translation", { keyPrefix: "app.home.data" });
	const of = useT();
	const { editor } = props;
	// biome-ignore lint/correctness/useExhaustiveDependencies: of one editor, while the page is open
	const transfer = useMemo(() => transferOf(props, of), []);
	const picker = useRef<HTMLInputElement>(null);
	const [file, setFile] = useState<File | null>(null);
	const [locked, setLocked] = useState(false);
	const [password, setPassword] = useState("");
	const [found, setFound] = useState<{
		archive: Archive;
		documents: Record<string, string | null>;
		parts: FoundPart[];
	} | null>(null);
	const [choice, setChoice] = useState<Record<string, Choice>>({});
	const [error, setError] = useState("");
	const [busy, setBusy] = useState(false);
	const [done, setDone] = useState(last);
	const [undone, setUndone] = useState(false);

	const open = async (from: File, password?: string) => {
		setError("");
		setBusy(true);
		try {
			const archive = await readArchive(from, password);
			// This page has one document: the first one of the file goes there.
			const documents = Object.fromEntries(
				archive.documents.map(({ id }, i) => [
					id,
					i === 0 ? (editor.storageKey ?? null) : null,
				]),
			);
			const { parts } = await transfer.inspect(archive, documents);
			setChoice(
				Object.fromEntries(
					parts.map(({ id, modes, would }) => {
						const [first] = modes.filter((m) => would[m] && changes(would[m]));
						// What is here is never replaced unless that was chosen.
						return [id, !first || first === "replace" ? "skip" : first];
					}),
				),
			);
			setFound({ archive, documents, parts });
			setLocked(false);
		} catch (reason) {
			const isLocked =
				reason instanceof ArchiveError &&
				(reason.code === "locked" || reason.code === "password");
			setLocked(isLocked);
			if (!(reason instanceof ArchiveError && reason.code === "locked"))
				setError(failed(reason));
		}
		setBusy(false);
	};
	const pick = (from: File | undefined) => {
		if (!from) return;
		setFile(from);
		setFound(null);
		setPassword("");
		void open(from);
	};
	const take = async () => {
		if (!found || busy) return;
		const parts = Object.fromEntries(
			Object.entries(choice).filter(
				(each): each is [string, ImportMode] => each[1] !== "skip",
			),
		);
		setBusy(true);
		setError("");
		try {
			const { undo } = await transfer.unpack(found.archive, {
				parts,
				documents: found.documents,
			});
			last = { undo };
			setDone(last);
			setFound(null);
			setFile(null);
		} catch (reason) {
			setError(failed(reason));
		}
		setBusy(false);
	};
	const back = async () => {
		if (!done || busy) return;
		setBusy(true);
		setError("");
		try {
			await done.undo();
			last = null;
			setDone(null);
			setUndone(true);
		} catch (reason) {
			setError(failed(reason));
		}
		setBusy(false);
	};

	const pickButton = (label: string, isMain: boolean) => (
		<button
			type="button"
			className={isMain ? "home-go" : "home-other"}
			disabled={busy}
			onClick={() => picker.current?.click()}
		>
			{label}
		</button>
	);
	const words = (part: FoundPart) => {
		const mode = choice[part.id];
		const would = mode === "skip" ? undefined : part.would[mode];
		if (!would) return null;
		if (part.id === TEXT && would.changed) return t("textGoes");
		return (["added", "changed", "removed"] as const)
			.filter((what) => would[what])
			.map((what) => t(what, { n: would[what] }))
			.join(t("comma"));
	};
	return (
		<div className="home-data">
			<input
				ref={picker}
				type="file"
				accept=".json,application/json"
				hidden
				onChange={(e) => {
					pick(e.target.files?.[0]);
					// The same one can be picked again.
					e.target.value = "";
				}}
			/>
			{done && !file ? (
				<>
					<output>{t("imported")}</output>
					<button
						type="button"
						className="home-other"
						disabled={busy}
						onClick={back}
					>
						{t("undo")}
					</button>
					{pickButton(t("another"), false)}
				</>
			) : null}
			{!done && !file ? (
				<>
					{undone ? <output>{t("undone")}</output> : null}
					<p>{t("importWhat")}</p>
					{pickButton(t("pick"), true)}
				</>
			) : null}
			{file && locked ? (
				<form
					onSubmit={(e) => {
						e.preventDefault();
						if (password && !busy) void open(file, password);
					}}
				>
					<p>{t("locked")}</p>
					<Password
						label={t("password")}
						value={password}
						onChange={setPassword}
					/>
					<button
						type="submit"
						className="home-go"
						disabled={!password || busy}
					>
						{t("unlock")}
					</button>
				</form>
			) : null}
			{found ? (
				<>
					<p>
						{t("from", {
							date: new Date(found.archive.at).toLocaleDateString(),
						})}
						{found.archive.documents.length > 1
							? t("onlyFirst", { title: found.archive.documents[0].title })
							: ""}
						{found.archive.skipped
							? t("skipped", { n: found.archive.skipped })
							: ""}
					</p>
					{found.parts.map((part) => {
						const modes = part.modes.filter((mode) => {
							const would = part.would[mode];
							return would && changes(would);
						});
						const loses =
							choice[part.id] === "replace" &&
							Boolean(part.would.replace?.removed || part.id === TEXT);
						return (
							<div key={part.id} className="home-part">
								<span>
									{part.known ? part.title : t("unknown", { name: part.title })}
									{part.count > 1 ? <small> {part.count}</small> : null}
								</span>
								{modes.length ? (
									<select
										aria-label={part.title}
										value={choice[part.id]}
										onChange={(e) =>
											setChoice({
												...choice,
												[part.id]: e.target.value as Choice,
											})
										}
									>
										{modes.map((mode) => (
											<option key={mode} value={mode}>
												{t(`modes.${mode}`)}
											</option>
										))}
										<option value="skip">{t("modes.skip")}</option>
									</select>
								) : (
									<small>{t("same")}</small>
								)}
								{words(part) ? (
									<small className="home-would" data-loses={loses}>
										{words(part)}
									</small>
								) : null}
							</div>
						);
					})}
					{found.parts.some(
						({ id }) => TELLS.includes(id) && choice[id] !== "skip",
					) ? (
						<p>{t("tells")}</p>
					) : null}
					<button
						type="button"
						className="home-go"
						disabled={
							busy || Object.values(choice).every((mode) => mode === "skip")
						}
						onClick={take}
					>
						{t("import")}
					</button>
				</>
			) : null}
			{error ? <p role="alert">{t(error)}</p> : null}
			{file && !busy ? pickButton(t("another"), false) : null}
		</div>
	);
}
