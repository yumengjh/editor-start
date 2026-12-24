/** Languages by name: what the menu offers, and what a name after ``` means. */

export interface CodeLanguage {
	/** Written after ``` when it is picked from the menu. */
	id: string;
	label: string;
	aliases: readonly string[];
}

/** `id|label|aliases`, the label only where it is not the id. */
const TABLE = `
bash|Shell|sh shell zsh console terminal shellscript
c||h
cpp|C++|c++ cc cxx hpp
csharp|C#|c# cs
css|CSS|
dart|Dart|
diff|Diff|patch
dockerfile|Dockerfile|docker
elixir|Elixir|ex exs
go|Go|golang
graphql|GraphQL|gql
html|HTML|htm xhtml
ini|INI|conf properties env dotenv
java|Java|
javascript|JavaScript|js mjs cjs node
json|JSON|jsonc json5
jsx|JSX|
kotlin|Kotlin|kt kts
less|Less|
lua|Lua|
makefile|Makefile|make mk
markdown|Markdown|md mdx
objectivec|Objective-C|objective-c objc
php|PHP|
powershell|PowerShell|ps1 pwsh ps
python|Python|py py3
r|R|
ruby|Ruby|rb
rust|Rust|rs
scala|Scala|
scss|SCSS|sass
sql|SQL|mysql postgres postgresql sqlite plsql
svelte|Svelte|
swift|Swift|
toml|TOML|
tsx|TSX|
typescript|TypeScript|ts mts cts
vue|Vue|
xml|XML|svg xsl plist
yaml|YAML|yml
zig|Zig|`;

export const CODE_LANGUAGES: readonly CodeLanguage[] = TABLE.trim()
	.split("\n")
	.map((row) => {
		const [id, label, aliases] = row.split("|");
		return {
			id,
			label: label || id.toUpperCase(),
			aliases: aliases ? aliases.split(" ") : [],
		};
	});

const PLAIN = new Set(["", "plaintext", "plain", "text", "txt", "none"]);

const byName = new Map<string, CodeLanguage>();
for (const language of CODE_LANGUAGES)
	for (const name of [language.id, ...language.aliases])
		byName.set(name, language);

export const isPlainText = (name: string) => PLAIN.has(name.toLowerCase());

/** The language a name stands for, if it is one of ours. */
export const findLanguage = (name: string): CodeLanguage | undefined =>
	byName.get(name.toLowerCase());

/** What to call it: "TypeScript" for `ts`, other names as written, "" for plain text. */
export function languageLabel(name: string): string {
	if (isPlainText(name)) return "";
	return findLanguage(name)?.label ?? name;
}

/** Languages for what is typed into the menu, the closest first. */
export function searchLanguages(query: string): CodeLanguage[] {
	const q = query.trim().toLowerCase();
	if (!q) return [...CODE_LANGUAGES];
	const rank = ({ id, label, aliases }: CodeLanguage) => {
		const names = [id, label.toLowerCase(), ...aliases];
		if (names.includes(q)) return 0;
		if (names.some((name) => name.startsWith(q))) return 1;
		return names.some((name) => name.includes(q)) ? 2 : 3;
	};
	return CODE_LANGUAGES.map((language) => ({ language, at: rank(language) }))
		.filter(({ at }) => at < 3)
		.sort((a, b) => a.at - b.at)
		.map(({ language }) => language);
}
