/** XML as it is in office files, without the DOM: this also runs on a server. */
export interface Xml {
	name: string;
	attrs: Record<string, string>;
	children: Xml[];
	/** Of a leaf; what stands between elements is not kept. */
	text: string;
}

const NAMED: Record<string, string> = {
	amp: "&",
	lt: "<",
	gt: ">",
	quot: '"',
	apos: "'",
};
const plain = (text: string) =>
	text.replace(/&(?:#x([\da-f]+)|#(\d+)|(\w+));/gi, (all, hex, dec, name) => {
		if (name) return NAMED[name] ?? all;
		const code = hex ? Number.parseInt(hex, 16) : Number(dec);
		return code > 0 && code < 0x110000 ? String.fromCodePoint(code) : "";
	});

// Entities that a file declares itself are not known here, and so cannot grow.
const TOKEN =
	/<!--[\s\S]*?-->|<\?[\s\S]*?\?>|<!\[CDATA\[([\s\S]*?)\]\]>|<![^>]*>|<(\/?)([\w:.-]+)((?:[^"'>]|"[^"]*"|'[^']*')*)>|([^<]+)/g;

export function parseXml(source: string): Xml {
	const top: Xml = { name: "", attrs: {}, children: [], text: "" };
	const open = [top];
	for (const [, raw, close, name, inside, text] of source.matchAll(TOKEN)) {
		const now = open[open.length - 1];
		if (raw !== undefined) now.text += raw;
		else if (text !== undefined) now.text += plain(text);
		else if (close) {
			if (open.length > 1) open.pop();
		} else if (name) {
			const attrs: Xml["attrs"] = {};
			for (const [, key, a, b] of inside.matchAll(
				/([\w:.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g,
			))
				attrs[key] = plain(a ?? b ?? "");
			const node = { name, attrs, children: [], text: "" };
			now.children.push(node);
			if (!inside.endsWith("/")) open.push(node);
		}
	}
	return top;
}

export const child = (node: Xml | undefined, name: string) =>
	node?.children.find((each) => each.name === name);
export const all = (node: Xml | undefined, name: string) =>
	node?.children.filter((each) => each.name === name) ?? [];
/** `w:val` of a child, which is how most things are said. */
export const value = (node: Xml | undefined, name: string) =>
	child(node, name)?.attrs["w:val"];
/** At any depth, in order. */
export function deep(node: Xml, name: string, out: Xml[] = []): Xml[] {
	for (const each of node.children) {
		if (each.name === name) out.push(each);
		deep(each, name, out);
	}
	return out;
}
