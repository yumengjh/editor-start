import { useRef, useState } from "react";
import { Icon } from "../src";
import type { Demo } from "./catalog";
import { recipe } from "./recipes";

// Tokenize the small set of TSX examples as React text, never as HTML.
function highlight(source: string) {
	const tokens =
		/\/\/[^\n]*|"[^"\n]*"|\bUI\.\w+|\b(?:import|from|as|export|default|function|const|return|if|throw|new|async|await|try|finally)\b/g;
	const pieces = [];
	let offset = 0;
	for (const match of source.matchAll(tokens)) {
		const word = match[0];
		const kind = word.startsWith('"')
			? "literal"
			: word.startsWith("//")
				? "comment"
				: word.startsWith("UI.")
					? "component"
					: "keyword";
		pieces.push(
			source.slice(offset, match.index),
			<span key={match.index} className={kind}>
				{word}
			</span>,
		);
		offset = match.index + word.length;
	}
	return [...pieces, source.slice(offset)];
}

export function CodeExample({ name }: { name: Demo }) {
	const [status, setStatus] = useState<"idle" | "copied" | "selected">("idle");
	const code = useRef<HTMLElement>(null);
	const source = recipe(name);
	async function copy() {
		try {
			await navigator.clipboard.writeText(source);
			setStatus("copied");
		} catch {
			if (!code.current) return;
			const range = document.createRange();
			range.selectNodeContents(code.current);
			const selection = window.getSelection();
			selection?.removeAllRanges();
			selection?.addRange(range);
			setStatus("selected");
		}
	}
	return (
		<section className="recipe" aria-label={name + " 接入示例"}>
			<div className="recipe-head">
				<span>{name}.tsx</span>
				<button type="button" onClick={copy} aria-live="polite">
					<Icon name="copy" size={17} />
					{status === "copied"
						? "已复制"
						: status === "selected"
							? "已选中，请复制"
							: "复制代码"}
				</button>
			</div>
			<pre>
				<code ref={code}>{highlight(source)}</code>
			</pre>
		</section>
	);
}
