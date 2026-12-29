import { toBase64 } from "./bytes";
import { HostingError, type ImageProvider, type Settings } from "./types";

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

export async function send(
	url: string,
	init: RequestInit,
	blocked: "network" | "cors" = "network",
): Promise<Response> {
	try {
		return await fetch(url, init);
	} catch (error) {
		if (init.signal?.aborted) throw error;
		throw new HostingError(navigator.onLine === false ? "network" : blocked);
	}
}

async function ask(
	path: string,
	{ token }: Settings,
	init: RequestInit,
): Promise<Response> {
	return send(`${API}${path}`, {
		...init,
		// The same question a moment ago may have had another answer.
		cache: "no-store",
		headers: {
			accept: "application/vnd.github+json",
			authorization: `Bearer ${token}`,
			"x-github-api-version": "2022-11-28",
		},
	});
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
		async put({ name, bytes }, settings, signal) {
			const { repo, branch, folder, address } = settings;
			const path = encodePath(folder ? `${folder}/${name}` : name);
			const body = JSON.stringify({
				message: `Add ${name}`,
				branch,
				content: toBase64(bytes),
			});
			for (let tried = 1; ; tried++) {
				const answer = await ask(`/repos/${repo}/contents/${path}`, settings, {
					method: "PUT",
					body,
					signal,
				});
				if (answer.ok) break;
				// "sha wasn't supplied": this very picture is there already.
				if (answer.status === 422 && /sha/i.test(await answer.clone().text()))
					break;
				// Something else was committed at the same moment.
				if (answer.status !== 409 || tried === TRIES)
					throw await problemOf(answer);
				await wait(400 * tried);
			}
			const [owner, repository] = repo.split("/");
			const parts: Record<string, string> = {
				repo,
				owner,
				name: repository,
				branch: encodePath(branch),
				path,
			};
			return (address || RAW).replace(
				/\{(\w+)\}/g,
				(all, key) => parts[key] ?? all,
			);
		},
	};
}
