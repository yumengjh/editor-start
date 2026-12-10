/**
 * React-free version and hashing helpers shared by the editor and the
 * document server (`@yumg/yueditor-server`): block canonicalization and
 * hashing, content-addressed manifests, the version store and its retention
 * rules. Runs anywhere `crypto.subtle` exists (browsers, Node 20+, Bun, Deno,
 * Workers).
 */
export type { Block, BlockProps, Marks, Run } from "./model/types";
export {
	type CanonicalBlock,
	canonicalizeBlock,
	canonicalJson,
	hash128,
	hashBlock,
	hashBlocks,
} from "./versions/canonical";
