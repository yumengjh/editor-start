/** The words above a code block that is copied with its header. No DOM. */
const words = (list: string) => new Set(list.split(" "));
export const LANGUAGES = words(
	"bash sh shell zsh console terminal powershell batch cmd python py javascript js jsx typescript ts tsx json jsonc json5 yaml yml toml ini xml html css scss sass less vue svelte markdown md sql mysql postgresql java kotlin scala groovy swift objective-c objectivec c c++ cpp c# csharp f# fsharp go golang rust ruby php perl lua r matlab julia dart elixir erlang haskell clojure ocaml lisp scheme zig nim solidity graphql protobuf proto dockerfile docker makefile cmake nginx diff patch latex tex mermaid text plaintext txt vim assembly asm wasm hcl terraform http regex csv",
);
const NO_LANGUAGE = words("none text plaintext txt nohighlight undefined auto");
/** Text of the buttons above a code block, when they are not real buttons. */
const CODE_BUTTONS =
	/copy code|copied!?|copy|download|preview|run|edit|wrap|复制代码|复制|下载|运行|预览|编辑|换行|展开|收起|代码/gi;

export function languageName(name: string | null | undefined): string {
	const language = (name ?? "").trim().toLowerCase();
	return NO_LANGUAGE.has(language) ? "" : language;
}

/** A header above code, like "python 复制": its language, or null if it is other text. */
export function codeLabel(text: string): string | null {
	const label = text.replace(CODE_BUTTONS, " ").trim().toLowerCase();
	if (label === "plain text") return "";
	return !label || LANGUAGES.has(label) ? languageName(label) : null;
}
