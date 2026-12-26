import { describe, expect, it } from "vitest";
import { checkUrl, detect, services } from "./services";

const page = { protocol: "https:", hostname: "notes.example" };

describe("services", () => {
	it("distinguishes preflight restrictions from missing error headers", () => {
		const direct = Object.fromEntries(services.map((s) => [s.name, s.direct]));
		expect(direct).toEqual({
			OpenAI: "yes",
			Anthropic: "yes",
			Gemini: "yes",
			OpenRouter: "yes",
			DeepSeek: "yes",
			通义千问: "yes",
			硅基流动: "yes",
			xAI: "yes",
			Kimi: "stripped",
			MiniMax: "stripped",
			火山方舟: "silent",
			智谱: "no",
			Ollama: "yes",
			"LM Studio": "yes",
		});
		for (const service of services)
			expect(checkUrl(service.url, page)).toBe("ok");
	});

	it("only recognizes distinctive, case-sensitive prefixes at the start", () => {
		expect(detect("sk-ant-")?.format).toBe("anthropic");
		expect(detect("AIza")?.format).toBe("gemini");
		expect(detect("sk-or-")?.name).toBe("OpenRouter");
		expect(detect("sk-proj-")?.format).toBe("responses");
		expect(detect("xai-")?.name).toBe("xAI");
		for (const prefix of ["", "sk-", "sk-other", "aiza", " sk-ant-", "xsk-or-"])
			expect(detect(prefix)).toBeNull();
	});

	it("allows loopback but identifies mixed content even on a local page", () => {
		for (const host of ["localhost", "127.0.0.1", "[::1]"])
			expect(checkUrl(`http://${host}:1234/v1`, page)).toBe("ok");
		for (const host of [
			"192.168.1.2",
			"10.0.0.1",
			"localhost.example",
			"[fd00::1]",
		]) {
			const url = `http://${host}/v1`;
			expect(checkUrl(url, { ...page, hostname: "localhost" })).toBe("mixed");
			expect(checkUrl(url, { ...page, protocol: "http:" })).toBe("ok");
			expect(checkUrl(`https://${host}/v1`, page)).toBe("ok");
		}
	});

	it("rejects malformed, relative, credentialed and non-HTTP addresses", () => {
		for (const url of [
			"",
			"//host",
			"https:///v1",
			"https://a:99999",
			"http://a b",
			"https://user@host",
			"file:///v1",
			"javascript:void(0)",
		])
			expect(checkUrl(url, page)).toBe("bad");
	});
});
