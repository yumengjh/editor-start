/**
 * The boards of `@yumg/yueboard`, and what is drawn over the text, for what
 * `script.rs` runs: an agent gets what is on them in words instead of points.
 * It runs after the core, and only for an application whose editor has them.
 */
import { boardReader, pageInkReader } from "../../board/src/reader.ts";

globalThis.yueditor.installPlugin(boardReader());
globalThis.yueditor.installPlugin(pageInkReader);
