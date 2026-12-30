import { toBase64 } from "./bytes";
import { send } from "./net";
import {
	HostingError,
	type ImageProvider,
	type PictureManager,
	type Settings,
} from "./types";

const API = "https://api.github.com";
const RAW = "https://raw.githubusercontent.com/{repo}/{branch}/{path}";

const FOLDER = {
	en: "Folder",
	zh: "文件夹",
};

/** "me/pictures" out of whatever of its address was pasted. */
export function repoOf(text: string): string {
	const [, repo] =
		/^(?:https?:\/\/github\.com\/|git@github\.com:)?([\w.-]+\/[\w.-]+?)(?:\.git)?(?:\/.*)?$/i.exec(
			text.trim(),
		) ?? [];
	if (!repo) throw new HostingError("field", "repo");
	return repo;
}

/** Without slashes around it, and without what would lead out of it. */
export const folderOf = (text = "") =>
	text
		.split("/")
		.map((part) => part.trim())
		.filter((part) => part && !/^\.+$/.test(part))
		.join("/");

export const encodePath = (path: string) =>
	path.split("/").map(encodeURIComponent).join("/");

async function ask(
	path: string,
	{ token }: Settings,
	init: RequestInit,
	onSent?: (part: number) => void,
): Promise<Response> {
	const request: RequestInit = {
		...init,
		// The same question a moment ago may have had another answer.
		cache: "no-store",
		headers: {
			accept: "application/vnd.github+json",
			authorization: `Bearer ${token}`,
			"x-github-api-version": "2022-11-28",
		},
	};
	return send(`${API}${path}`, request, "network", onSent);
}

async function problemOf(answer: Response): Promise<HostingError> {
	const { message = "" } = (await answer.json().catch(() => ({}))) as {
		message?: string;
	};
	if (answer.status === 401) return new HostingError("key", message);
	if (answer.status === 404) return new HostingError("missing", message);
	if (answer.status === 413) return new HostingError("tooLarge", message);
	if (answer.status === 429 || /rate limit/i.test(message))
		return new HostingError("busy", message);
	if (answer.status === 403) return new HostingError("access", message);
	return new HostingError("other", message || String(answer.status));
}

const TRIES = 3;
const wait = (ms: number) => new Promise((done) => setTimeout(done, ms));

/** The public address of a file, by its path in the repository. */
function addressOf({ repo, branch, address }: Settings, path: string) {
	const [owner, name] = repo.split("/");
	const parts: Record<string, string> = {
		repo,
		owner,
		name,
		branch: encodePath(branch),
		path: encodePath(path),
	};
	return (address || RAW).replace(
		/\{(\w+)\}/g,
		(all, key) => parts[key] ?? all,
	);
}

const pathOf = ({ folder }: Settings, name: string) =>
	folder ? `${folder}/${name}` : name;

/* ------------------------------ what is there ------------------------------ */

interface TreeEntry {
	path: string;
	type: string;
	sha: string;
	size?: number;
}

/** What `put` makes: anything else in the folder is somebody's own. */
const OURS = /^([0-9a-f]{2})\/[0-9a-f]{32}\.[a-z0-9]+$/;
/** More than that in one request may take GitHub too long. */
const AT_ONCE = 500;

/** The git behind the files: a cleaning of any size is one commit. */
function files(settings: Settings, signal: AbortSignal) {
	const { repo, branch, folder } = settings;
	const git = async <T>(path: string, method = "GET", body?: unknown) => {
		const answer = await ask(`/repos/${repo}/git/${path}`, settings, {
			method,
			signal,
			...(body !== undefined && { body: JSON.stringify(body) }),
		});
		if (!answer.ok) throw Object.assign(await problemOf(answer), { answer });
		return (await answer.json()) as T;
	};
	const treeOf = (sha: string, deep = "") =>
		git<{ tree: TreeEntry[] }>(`trees/${sha}${deep}`);
	const head = async () => {
		const { object } = await git<{ object: { sha: string } }>(
			`ref/heads/${encodePath(branch)}`,
		);
		const { tree } = await git<{ tree: { sha: string } }>(
			`commits/${object.sha}`,
		);
		return { commit: object.sha, tree: tree.sha };
	};
	/** For looking only: a name does for most branches, which saves two questions. */
	const top = async () =>
		/^[\w.-]+$/.test(branch) && !/^[0-9a-f]{40}$/i.test(branch)
			? branch
			: (await head()).tree;
	/** By name; `tree` is that of the whole repository. */
	const list = async (tree: string) => {
		let sha = tree;
		for (const part of folder ? folder.split("/") : []) {
			const inside = (await treeOf(sha)).tree;
			const next = inside.find(
				({ path, type }) => path === part && type === "tree",
			);
			if (!next) return new Map<string, TreeEntry>();
			sha = next.sha;
		}
		// Above 100,000 files not all come; the others are only not shown.
		const { tree: all } = await treeOf(sha, "?recursive=1");
		return new Map(
			all.flatMap((entry) =>
				entry.type === "blob" && OURS.test(entry.path)
					? [[entry.path, entry] as const]
					: [],
			),
		);
	};
	/** `choose` says what is to change, by what there is now; asked again when others were first. */
	const commit = async (
		message: string,
		choose: (
			there: Map<string, TreeEntry>,
		) => { name: string; sha: string | null }[],
	) => {
		for (let tried = 1; ; tried++) {
			const now = await head();
			const changes = choose(await list(now.tree));
			if (!changes.length) return;
			let { tree } = now;
			for (let at = 0; at < changes.length; at += AT_ONCE)
				tree = (
					await git<{ sha: string }>("trees", "POST", {
						base_tree: tree,
						tree: changes.slice(at, at + AT_ONCE).map(({ name, sha }) => ({
							path: pathOf(settings, name),
							mode: "100644",
							type: "blob",
							sha,
						})),
					})
				).sha;
			const made = await git<{ sha: string }>("commits", "POST", {
				message,
				tree,
				parents: [now.commit],
			});
			try {
				// Never by force: what came in between would be lost.
				await git(`refs/heads/${encodePath(branch)}`, "PATCH", {
					sha: made.sha,
					force: false,
				});
				return;
			} catch (error) {
				const { status } =
					(error as { answer?: Response }).answer ?? ({} as Response);
				if (![409, 422].includes(status) || tried === TRIES) throw error;
				await wait(400 * tried);
			}
		}
	};
	return { top, list, commit };
}

const counted = (count: number) =>
	`${count} ${count === 1 ? "picture" : "pictures"}`;

const manage: PictureManager = {
	place: ({ repo, branch, folder }) =>
		`${repo.toLowerCase()}@${branch}/${folder}`,
	async list(settings, signal) {
		const { top, list } = files(settings, signal);
		const all = await list(await top());
		return [...all].map(([name, { sha, size = 0 }]) => ({
			name,
			size,
			id: sha,
			address: addressOf(settings, pathOf(settings, name)),
		}));
	},
	remove: (pictures, settings, signal) =>
		files(settings, signal).commit(
			`Remove ${counted(pictures.length)}`,
			(there) =>
				pictures.flatMap(({ name, id }) =>
					there.get(name)?.sha === id ? { name, sha: null } : [],
				),
		),
	// Their bytes are in the history still.
	restore: (pictures, settings, signal) =>
		files(settings, signal).commit(
			`Bring back ${counted(pictures.length)}`,
			(there) =>
				pictures.flatMap(({ name, id }) =>
					there.has(name) ? [] : { name, sha: id },
				),
		),
};

/** Pictures in a public repository; each is a commit. */
export function github(): ImageProvider {
	return {
		id: "github",
		name: "GitHub",
		fields: [
			{
				key: "repo",
				label: { en: "Repository", zh: "仓库" },
				placeholder: "name/pictures",
				hint: {
					en: "It has to be public, or nobody else sees the pictures. [Make one](https://github.com/new)",
					zh: "必须是公开的，否则别人看不到图。[新建一个](https://github.com/new)",
				},
			},
			{
				key: "token",
				label: { en: "Token", zh: "令牌" },
				secret: true,
				placeholder: "github_pat_…",
				hint: {
					en: "Only for this repository, with “Contents: Read and write”. [Make one](https://github.com/settings/personal-access-tokens/new)",
					zh: "只选这一个仓库，权限只给 Contents 的“Read and write”。[新建令牌](https://github.com/settings/personal-access-tokens/new)",
				},
			},
			{
				key: "branch",
				label: { en: "Branch", zh: "分支" },
				optional: true,
				value: "main",
			},
			{ key: "folder", label: FOLDER, optional: true, value: "images" },
			{
				key: "address",
				label: { en: "Address", zh: "图片地址" },
				optional: true,
				placeholder: RAW,
				hint: {
					en: "Empty: GitHub's own, which may refuse some networks. Another one that serves the repository can take its place.",
					zh: "不填就用 GitHub 自己的地址，有的网络打不开或会被限制。可以换成另一个能打开这个仓库的地址。",
				},
				offers: [
					{
						label: "jsDelivr",
						value: "https://cdn.jsdelivr.net/gh/{repo}@{branch}/{path}",
					},
					{
						label: "GitHub Pages",
						value: "https://{owner}.github.io/{name}/{path}",
					},
				],
			},
		],
		tidy(settings) {
			const address = settings.address?.trim() ?? "";
			if (
				address &&
				!(/^https:\/\//i.test(address) && /\{path\}/.test(address))
			)
				throw new HostingError("field", "address");
			return {
				repo: repoOf(settings.repo),
				token: settings.token.trim(),
				branch: settings.branch?.trim() || "main",
				folder: folderOf(settings.folder),
				address,
			};
		},
		async check(settings, signal) {
			const answer = await ask(`/repos/${settings.repo}`, settings, { signal });
			if (!answer.ok) throw await problemOf(answer);
			const repo = (await answer.json()) as {
				private?: boolean;
				permissions?: { push?: boolean };
			};
			if (repo.private) throw new HostingError("private");
			if (repo.permissions?.push === false) throw new HostingError("access");
		},
		async put({ name, bytes }, settings, signal, onSent) {
			const { repo, branch } = settings;
			const path = pathOf(settings, name);
			const url = `/repos/${repo}/contents/${encodePath(path)}`;
			const body = JSON.stringify({
				message: `Add ${name}`,
				branch,
				content: toBase64(bytes),
			});
			for (let tried = 1; ; tried++) {
				const init = { method: "PUT", body, signal };
				const answer = await ask(url, settings, init, onSent);
				if (answer.ok) break;
				// "sha wasn't supplied": this very picture is there already.
				if (answer.status === 422 && /sha/i.test(await answer.clone().text()))
					break;
				// Something else was committed at the same moment.
				if (answer.status !== 409 || tried === TRIES)
					throw await problemOf(answer);
				await wait(400 * tried);
			}
			return addressOf(settings, path);
		},
		async find(name, settings, signal) {
			const path = pathOf(settings, name);
			const { repo, branch } = settings;
			const url = `/repos/${repo}/contents/${encodePath(path)}?ref=${encodeURIComponent(branch)}`;
			const answer = await ask(url, settings, { method: "HEAD", signal });
			return answer.ok ? addressOf(settings, path) : null;
		},
		manage,
	};
}
