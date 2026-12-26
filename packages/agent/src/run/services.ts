export interface Service {
	id: string;
	name: string;
	format: "openai" | "responses" | "anthropic" | "gemini";
	url: string;
	direct: "yes" | "stripped" | "silent" | "no";
}

/** Base URLs. Local servers must also allow the origin of the page. */
export const services: readonly Service[] = [
	{
		id: "openai",
		name: "OpenAI",
		format: "responses",
		direct: "yes",
		url: "https://api.openai.com/v1",
	},
	{
		id: "anthropic",
		name: "Anthropic",
		format: "anthropic",
		direct: "yes",
		url: "https://api.anthropic.com",
	},
	{
		id: "gemini",
		name: "Gemini",
		format: "gemini",
		direct: "yes",
		url: "https://generativelanguage.googleapis.com",
	},
	{
		id: "openrouter",
		name: "OpenRouter",
		format: "openai",
		direct: "yes",
		url: "https://openrouter.ai/api/v1",
	},
	{
		id: "deepseek",
		name: "DeepSeek",
		format: "openai",
		direct: "yes",
		url: "https://api.deepseek.com/v1",
	},
	{
		id: "qwen",
		name: "通义千问",
		format: "openai",
		direct: "yes",
		url: "https://dashscope.aliyuncs.com/compatible-mode/v1", // unverified
	},
	{
		id: "siliconflow",
		name: "硅基流动",
		format: "openai",
		direct: "yes",
		url: "https://api.siliconflow.cn/v1",
	},
	{
		id: "xai",
		name: "xAI",
		format: "openai",
		direct: "yes",
		url: "https://api.x.ai/v1",
	},
	{
		id: "kimi",
		name: "Kimi",
		format: "openai",
		direct: "stripped",
		url: "https://api.moonshot.cn/v1", // unverified
	},
	{
		id: "minimax",
		name: "MiniMax",
		format: "openai",
		direct: "stripped",
		url: "https://api.minimax.io/v1", // unverified
	},
	{
		id: "ark",
		name: "火山方舟",
		format: "openai",
		direct: "silent",
		url: "https://ark.cn-beijing.volces.com/api/v3", // unverified
	},
	{
		id: "zhipu",
		name: "智谱",
		format: "openai",
		direct: "no",
		url: "https://open.bigmodel.cn/api/paas/v4", // unverified
	},
	{
		id: "ollama",
		name: "Ollama",
		format: "openai",
		direct: "yes",
		url: "http://localhost:11434/v1",
	},
	{
		id: "lmstudio",
		name: "LM Studio",
		format: "openai",
		direct: "yes",
		url: "http://localhost:1234/v1",
	},
];

const prefixes = [
	["sk-ant-", "anthropic"],
	["AIza", "gemini"],
	["sk-or-", "openrouter"],
	["sk-proj-", "openai"],
	["sk-svcacct-", "openai"],
	["xai-", "xai"],
];

export function detect(key: string): Service | null {
	const match = prefixes.find(([prefix]) => key.startsWith(prefix));
	if (!match) return null;
	return services.find((service) => service.id === match[1]) ?? null;
}

export function checkUrl(
	url: string,
	page: { protocol: string; hostname: string },
): "ok" | "mixed" | "bad" {
	if (!/^https?:\/\/[^/\\\s]/i.test(url) || /[\\\s]/.test(url)) return "bad";
	let target: URL;
	try {
		target = new URL(url);
	} catch {
		return "bad";
	}
	if (target.username || target.password) return "bad";
	if (page.protocol !== "https:" || target.protocol === "https:") return "ok";
	const host = target.hostname;
	if (host === "localhost" || host === "127.0.0.1" || host === "[::1]")
		return "ok";
	return "mixed";
}
