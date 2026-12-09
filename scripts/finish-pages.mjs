// Finishes the static GitHub Pages build in .output/public: unknown paths get
// the app shell (the router shows its not-found page) and Jekyll is skipped so
// files starting with an underscore are served.
import { copyFileSync, writeFileSync } from "node:fs";

const out = ".output/public";
copyFileSync(`${out}/index.html`, `${out}/404.html`);
writeFileSync(`${out}/.nojekyll`, "");
console.log("GitHub Pages build ready in .output/public");
