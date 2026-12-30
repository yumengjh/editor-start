import { type Bytes, hex, sha256 } from "./bytes";
import { encodePath, folderOf } from "./github";
import { send } from "./net";
import { HostingError, type ImageProvider } from "./types";

const utf8 = (text: string) => new TextEncoder().encode(text) as Bytes;

async function hmac(key: Bytes, text: string): Promise<Bytes> {
	const algorithm = { name: "HMAC", hash: "SHA-256" };
	const usable = await crypto.subtle.importKey("raw", key, algorithm, false, [
		"sign",
	]);
	return new Uint8Array(await crypto.subtle.sign("HMAC", usable, utf8(text)));
}

export interface Signing {
	method: string;
	url: string;
	/** In small letters, without `host`. */
	headers: Record<string, string>;
	/** SHA-256 of what is sent. */
	payload: string;
	accessKey: string;
	secretKey: string;
	region: string;
	date: Date;
}

/** All headers to send: AWS's Signature Version 4, which the others speak too. */
export async function sign(request: Signing): Promise<Record<string, string>> {
	const { method, payload, accessKey, secretKey, region, date } = request;
	const { host, pathname, searchParams } = new URL(request.url);
	const time = date.toISOString().replace(/[-:]|\.\d+/g, "");
	const day = time.slice(0, 8);
	const headers: Record<string, string> = {
		...request.headers,
		"x-amz-content-sha256": payload,
		"x-amz-date": time,
	};
	const all: Record<string, string> = { ...headers, host };
	const names = Object.keys(all).sort();
	const signed = names.join(";");
	searchParams.sort();
	const canonical = [
		method,
		pathname,
		searchParams.toString().replace(/\+/g, "%20"),
		...names.map((name) => `${name}:${all[name].trim()}`),
		"",
		signed,
		payload,
	].join("\n");
	const scope = `${day}/${region}/s3/aws4_request`;
	const text = [
		"AWS4-HMAC-SHA256",
		time,
		scope,
		await sha256(utf8(canonical)),
	].join("\n");
	let key = utf8(`AWS4${secretKey}`);
	for (const part of [day, region, "s3", "aws4_request"])
		key = await hmac(key, part);
	const signature = hex(await hmac(key, text));
	return {
		...headers,
		authorization: `AWS4-HMAC-SHA256 Credential=${accessKey}/${scope},SignedHeaders=${signed},Signature=${signature}`,
	};
}

function addressOf(text: string, key: string): string {
	const address = text.trim().replace(/\/+$/, "");
	try {
		const { protocol, search, hash } = new URL(address);
		if (/^https?:$/.test(protocol) && !search && !hash) return address;
	} catch {
		// Not one at all.
	}
	throw new HostingError("field", key);
}

/** What went wrong comes as `<Code>` and `<Message>`. */
const tagOf = (xml: string, tag: string) =>
	new RegExp(`<${tag}>([^<]*)</${tag}>`).exec(xml)?.[1] ?? "";

/** Any place that speaks S3: AWS, Cloudflare R2, Alibaba OSS, Tencent COS, MinIO. */
export function s3(): ImageProvider {
	return {
		id: "s3",
		name: "S3",
		fields: [
			{
				key: "bucket",
				label: { en: "Bucket address", zh: "存储桶地址" },
				placeholder: "https://bucket.s3.us-east-1.amazonaws.com",
				hint: {
					en: "With the bucket in it, as the service shows it. For R2: https://….r2.cloudflarestorage.com/bucket. The bucket has to allow PUT from this page (CORS).",
					zh: "带上桶的名字，服务商的页面里能复制到。R2 是 https://….r2.cloudflarestorage.com/桶名。桶的跨域设置（CORS）要允许这个网页用 PUT。",
				},
			},
			{
				key: "region",
				label: { en: "Region", zh: "区域" },
				optional: true,
				placeholder: "auto",
				hint: {
					en: "Such as us-east-1 or cn-hangzhou. R2 needs none.",
					zh: "例如 us-east-1、cn-hangzhou。R2 不用填。",
				},
			},
			{ key: "accessKey", label: "Access Key", secret: true },
			{ key: "secretKey", label: "Secret Key", secret: true },
			{
				key: "folder",
				label: { en: "Folder", zh: "文件夹" },
				optional: true,
				value: "images",
			},
			{
				key: "address",
				label: { en: "Public address", zh: "公开地址" },
				optional: true,
				placeholder: "https://img.example.com",
				hint: {
					en: "What stands before the folder when others look at a picture. Empty: the address of the bucket.",
					zh: "别人看图时，文件夹前面的那一段。不填就是存储桶地址。",
				},
			},
		],
		tidy(settings) {
			const bucket = addressOf(settings.bucket, "bucket");
			return {
				bucket,
				region: settings.region?.trim() || "auto",
				accessKey: settings.accessKey.trim(),
				secretKey: settings.secretKey.trim(),
				folder: folderOf(settings.folder),
				address: settings.address?.trim()
					? addressOf(settings.address, "address")
					: "",
			};
		},
		async put({ name, type, bytes }, settings, signal, onSent) {
			const { bucket, region, accessKey, secretKey, folder, address } =
				settings;
			const path = encodePath(folder ? `${folder}/${name}` : name);
			const url = `${bucket}/${path}`;
			const headers = await sign({
				method: "PUT",
				url,
				headers: {
					// It never changes: its name says what is in it.
					"cache-control": "public, max-age=31536000, immutable",
					"content-type": type,
				},
				payload: await sha256(bytes),
				accessKey,
				secretKey,
				region,
				date: new Date(),
			});
			const init = { method: "PUT", headers, body: bytes, signal };
			const answer = await send(url, init, "cors", onSent);
			if (answer.ok) return `${address || bucket}/${path}`;
			const xml = await answer.text().catch(() => "");
			const code = tagOf(xml, "Code");
			const detail = [code, tagOf(xml, "Message")].filter(Boolean).join(": ");
			if (/InvalidAccessKeyId|SignatureDoesNotMatch|InvalidToken/.test(code))
				throw new HostingError("key", detail);
			if (/AuthorizationHeaderMalformed|InvalidRegion/.test(code))
				throw new HostingError("field", "region");
			if (answer.status === 403) throw new HostingError("access", detail);
			if (answer.status === 404) throw new HostingError("missing", detail);
			if (answer.status === 413) throw new HostingError("tooLarge", detail);
			if (answer.status === 429 || answer.status === 503)
				throw new HostingError("busy", detail);
			throw new HostingError("other", detail || String(answer.status));
		},
	};
}
