/**
 * React-free version and hashing helpers shared by the editor and the
 * document server (`@yumg/yueditor-server`): block canonicalization and
 * hashing, content-addressed manifests, the version store and its retention
 * rules. Runs in browsers, Node 20+, Bun, Deno and Workers; without
 * `crypto.subtle` it hashes by itself.
 */
export type { Block, BlockProps, Marks, Run } from "./model/types";
export type { AutoVersionTrigger } from "./versions/autoPolicy";
export {
	type CanonicalBlock,
	canonicalizeBlock,
	canonicalJson,
	hash128,
	hashBlock,
	hashBlocks,
} from "./versions/canonical";
export type {
	ManifestEntry,
	ManifestNode,
	ManifestRef,
} from "./versions/manifest";
export {
	type KVStore,
	type KVTransaction,
	MemoryKV,
} from "./versions/store/kv";
export {
	StoredVersionStore,
	type VersionCreateInfo,
	type VersionInfo,
	type VersionPatch,
} from "./versions/store/versionStore";
